#include "AtomicFile.h"

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <charconv>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <optional>
#include <random>
#include <vector>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <fcntl.h>
#include <signal.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>
#ifdef __APPLE__
#include <copyfile.h>
#include <sys/acl.h>
#include <sys/attr.h>
#include <sys/time.h>
#else
#include <sys/xattr.h>
#endif
#endif

namespace AtomicFile {

namespace fs = std::filesystem;

namespace {

// 48 random bits from a generator each thread seeds from the system's random source, as 12 digits
std::string randomDigits() {
    thread_local std::mt19937_64 random{(static_cast<uint64_t>(std::random_device{}()) << 32) ^
                                        std::random_device{}()};
    char part[16];
    std::snprintf(part, sizeof(part), "%012llx",
                  static_cast<unsigned long long>(random() & 0xffffffffffffULL));
    return part;
}

bool isDigits(std::string_view text) {
    return text.size() == 12 && text.find_first_not_of("0123456789abcdef") == text.npos;
}

#ifndef _WIN32
struct Marks {
    fs::path folder;
    std::string own;
};
std::mutex marksMutex;
std::optional<Marks> marks;

std::optional<Marks> marksNow() {
    const std::lock_guard<std::mutex> lock(marksMutex);
    return marks;
}
#endif

// What tells whose a staged file is: the process id, or this run's mark (`markStaged`)
std::string writerName() {
#ifdef _WIN32
    return std::to_string(GetCurrentProcessId());
#else
    if (const auto marked = marksNow()) return marked->own;
    return std::to_string(getpid());
#endif
}

// A name nobody else picks: the writer's, and random digits. The create is exclusive besides: a
// name that's taken (a temp file a killed process left, by chance with the same name) is another
// try with another name
//
// `brief`: for a target whose name or path leaves no room for that suffix, the random part alone.
// `sweepAbandoned` can't tell whose such a file is, and leaves it
fs::path tempFor(const fs::path& target, bool brief = false) {
    const std::string part = randomDigits();
    if (brief) return target.parent_path() / (part + ".tmp");
    fs::path temp = target;
    temp += "." + writerName() + "-" + part + ".tmp";
    return temp;
}

constexpr int kNameTries = 4;

bool nameTooLong(const std::error_code& error) {
#ifdef _WIN32
    // Which one depends on whether the name or the whole path is over the limit
    for (const auto code : {ERROR_FILENAME_EXCED_RANGE, ERROR_INVALID_NAME, ERROR_PATH_NOT_FOUND})
        if (error == std::error_code(static_cast<int>(code), std::system_category())) return true;
    return false;
#else
    return error == std::errc::filename_too_long;
#endif
}

void fail(std::string* error, const std::string& what) {
    if (error) *error = what;
}

bool processGone(unsigned long pid) {
    if (pid == 0) return false;
#ifdef _WIN32
    if (pid > MAXDWORD) return false;
    const auto process = OpenProcess(SYNCHRONIZE, FALSE, static_cast<DWORD>(pid));
    if (!process) return GetLastError() == ERROR_INVALID_PARAMETER;
    const bool ended = WaitForSingleObject(process, 0) == WAIT_OBJECT_0;
    CloseHandle(process);
    return ended;
#else
    const auto value = static_cast<pid_t>(pid);
    return value > 0 && static_cast<unsigned long>(value) == pid && kill(value, 0) != 0 &&
           errno == ESRCH;
#endif
}

#ifndef _WIN32
// Whether the run that locked this file has ended. False when it can't be told
bool isUnlocked(const fs::path& file) {
    const int fd = ::open(file.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) return false;
    const bool unlocked = ::flock(fd, LOCK_EX | LOCK_NB) == 0;
    ::close(fd);
    return unlocked;
}
#endif

// Whether the writer a staged file names has ended
bool writerGone(std::string_view writer) {
#ifndef _WIN32
    if (const auto marked = marksNow()) {
        return !writer.empty() && writer.front() == 'r' && isDigits(writer.substr(1)) &&
               isUnlocked(marked->folder / std::string(writer));
    }
#endif
    unsigned long pid = 0;
    const char* last = writer.data() + writer.size();
    const auto parsed = std::from_chars(writer.data(), last, pid); // an integer (floats.h)
    return parsed.ec == std::errc{} && parsed.ptr == last && processGone(pid);
}

#ifdef BM_SAVE_TARGET_TEST_HOOKS
std::function<bool(uint64_t)> copyHook;
std::function<bool(uint64_t)> fillHook;
std::atomic<bool> denyStaging{false};
#ifdef _WIN32
std::atomic<ReplaceFileHook> replaceFileHook{nullptr};
#else
std::atomic<bool> plainPlace{false};
std::atomic<bool> refuseOwners{false};
#endif
#endif

bool copyMayGoOn([[maybe_unused]] uint64_t written) {
#ifdef BM_SAVE_TARGET_TEST_HOOKS
    if (copyHook) return copyHook(written);
#endif
    return true;
}

bool fillMayGoOn([[maybe_unused]] uint64_t written) {
#ifdef BM_SAVE_TARGET_TEST_HOOKS
    if (fillHook) return fillHook(written);
#endif
    return true;
}

// The bytes into an open file, and onto the disk: 0, or the system's error
#ifdef _WIN32
DWORD writeFlushed(HANDLE f, std::string_view bytes) {
    for (size_t offset = 0; offset < bytes.size();) {
        if (!fillMayGoOn(offset)) return ERROR_DISK_FULL;
        const auto piece = static_cast<DWORD>(std::min<size_t>(bytes.size() - offset, 1 << 20));
        DWORD done = 0;
        if (!WriteFile(f, bytes.data() + offset, piece, &done, nullptr)) return GetLastError();
        if (done == 0) return ERROR_WRITE_FAULT;
        offset += done;
    }
    return FlushFileBuffers(f) ? ERROR_SUCCESS : GetLastError();
}
#else
int writeFlushed(int f, std::string_view bytes) {
    for (size_t offset = 0; offset < bytes.size();) {
        if (!fillMayGoOn(offset)) return ENOSPC;
        const auto n =
            ::write(f, bytes.data() + offset, std::min<size_t>(bytes.size() - offset, 1 << 20));
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return n < 0 ? errno : EIO;
        offset += static_cast<size_t>(n);
    }
    return ::fsync(f) == 0 ? 0 : errno;
}
#endif

bool missingFile(fs::file_status status, const std::error_code& error) {
    return status.type() == fs::file_type::not_found ||
           error == std::errc::no_such_file_or_directory;
}

#ifdef _WIN32

DWORD replaceWindowsFile(const fs::path& temp, const fs::path& target) {
#ifdef BM_SAVE_TARGET_TEST_HOOKS
    if (const auto hook = replaceFileHook.load()) return hook(temp, target);
#endif
    return ReplaceFileW(target.c_str(), temp.c_str(), nullptr, 0, nullptr, nullptr)
               ? ERROR_SUCCESS
               : GetLastError();
}

ReplaceResult windowsReplaceError(DWORD code) {
    if (code == ERROR_SHARING_VIOLATION || code == ERROR_LOCK_VIOLATION ||
        code == ERROR_UNABLE_TO_REMOVE_REPLACED)
        return ReplaceResult::locked;
    if (code == ERROR_ACCESS_DENIED) return ReplaceResult::accessDenied;
    return ReplaceResult::unsupported;
}

// Another name of the same file would go on naming the old bytes. A file system that can't say
// counts as one with a single name
bool hasOtherNames(const fs::path& target) {
    const auto file = CreateFileW(target.c_str(), FILE_READ_ATTRIBUTES,
                                  FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                                  OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    BY_HANDLE_FILE_INFORMATION info{};
    const bool more = GetFileInformationByHandle(file, &info) && info.nNumberOfLinks > 1;
    CloseHandle(file);
    return more;
}

class Handle {
public:
    explicit Handle(HANDLE h) : h_(h) {}
    ~Handle() {
        if (h_ != INVALID_HANDLE_VALUE) CloseHandle(h_);
    }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
    operator HANDLE() const { return h_; }
    explicit operator bool() const { return h_ != INVALID_HANDLE_VALUE; }

private:
    HANDLE h_;
};

HANDLE openShared(const fs::path& file, DWORD access, DWORD how = OPEN_EXISTING) {
    return CreateFileW(file.c_str(), access, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                       nullptr, how, FILE_ATTRIBUTE_NORMAL, nullptr);
}

// A file's owner, group and access list; empty when the system doesn't tell
std::vector<char> securityOf(HANDLE file) {
    constexpr SECURITY_INFORMATION all =
        OWNER_SECURITY_INFORMATION | GROUP_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION;
    DWORD size = 0;
    GetKernelObjectSecurity(file, all, nullptr, 0, &size);
    std::vector<char> made(size);
    if (!size || !GetKernelObjectSecurity(file, all, made.data(), size, &size)) made.clear();
    return made;
}

bool sameOwner(std::vector<char>& a, std::vector<char>& b) {
    for (const auto get : {GetSecurityDescriptorOwner, GetSecurityDescriptorGroup}) {
        PSID one = nullptr, other = nullptr;
        BOOL given = FALSE;
        if (!get(a.data(), &one, &given) || !get(b.data(), &other, &given)) return false;
        if (one != other && (!one || !other || !EqualSid(one, other))) return false;
    }
    return true;
}

bool sameAccess(std::vector<char>& a, std::vector<char>& b) {
    std::string lists[2];
    int at = 0;
    for (auto* it : {&a, &b}) {
        SECURITY_DESCRIPTOR_CONTROL control = 0;
        DWORD revision = 0;
        BOOL present = FALSE, given = FALSE;
        PACL list = nullptr;
        if (!GetSecurityDescriptorControl(it->data(), &control, &revision) ||
            !GetSecurityDescriptorDacl(it->data(), &present, &list, &given))
            return false;
        auto& text = lists[at++];
        text = (control & SE_DACL_PROTECTED) ? "p" : "-";
        if (!present || !list) continue; // allows everyone everything
        text += "l";
        for (DWORD k = 0; k < list->AceCount; ++k) {
            void* entry = nullptr;
            if (!GetAce(list, k, &entry)) return false;
            text.append(static_cast<const char*>(entry), static_cast<ACE_HEADER*>(entry)->AceSize);
        }
    }
    return lists[0] == lists[1];
}

bool keepSecurity(HANDLE from, HANDLE to, const fs::path& toPath) {
    auto old = securityOf(from), made = securityOf(to);
    if (old.empty() || made.empty()) return false;
    if (!sameOwner(old, made)) {
        const Handle owned(openShared(toPath, WRITE_OWNER));
        if (!owned ||
            !SetKernelObjectSecurity(owned, OWNER_SECURITY_INFORMATION | GROUP_SECURITY_INFORMATION,
                                     old.data()))
            return false;
    }
    if (sameAccess(old, made)) return true;
    // As it is: SetSecurityInfo would work the inherited entries out anew from the folder
    SECURITY_DESCRIPTOR_CONTROL control = 0;
    DWORD revision = 0;
    if (!GetSecurityDescriptorControl(old.data(), &control, &revision)) return false;
    if (control & SE_DACL_AUTO_INHERITED)
        SetSecurityDescriptorControl(old.data(), SE_DACL_AUTO_INHERIT_REQ,
                                     SE_DACL_AUTO_INHERIT_REQ);
    if (!SetKernelObjectSecurity(to, DACL_SECURITY_INFORMATION, old.data())) return false;
    made = securityOf(to);
    return !made.empty() && sameAccess(old, made);
}

// The streams beside a file's bytes, the mark of a download among them
bool keepStreams(const fs::path& from, const fs::path& to) {
    constexpr long long most = 1 << 20;
    WIN32_FIND_STREAM_DATA found{};
    const auto search = FindFirstStreamW(from.c_str(), FindStreamInfoStandard, &found, 0);
    // A file system without streams says so
    if (search == INVALID_HANDLE_VALUE)
        return GetLastError() == ERROR_HANDLE_EOF || GetLastError() == ERROR_INVALID_PARAMETER;
    bool ok = true;
    do {
        const std::wstring name = found.cStreamName;
        if (name == L"::$DATA") continue;
        ok = found.StreamSize.QuadPart <= most;
        if (!ok) break;
        std::vector<char> bytes(static_cast<size_t>(found.StreamSize.QuadPart));
        const auto size = static_cast<DWORD>(bytes.size());
        DWORD done = 0;
        const Handle in(openShared(fs::path(from.native() + name), GENERIC_READ));
        // Not CREATE_ALWAYS, which a hidden file refuses
        const Handle out(openShared(fs::path(to.native() + name), GENERIC_WRITE, OPEN_ALWAYS));
        ok = in && out && ReadFile(in, bytes.data(), size, &done, nullptr) && done == size &&
             WriteFile(out, bytes.data(), size, &done, nullptr) && done == size &&
             SetEndOfFile(out);
    } while (ok && FindNextStreamW(search, &found));
    ok = ok && GetLastError() == ERROR_HANDLE_EOF;
    FindClose(search);
    return ok;
}

// What belongs to the file `from` and not to its bytes, given to `to`, which takes its place. False
// when some of it can't be
bool keepWhatBelongs(HANDLE from, HANDLE to, const fs::path& fromPath, const fs::path& toPath) {
    BY_HANDLE_FILE_INFORMATION names{};
    FILE_BASIC_INFO old{}, now{};
    if (!GetFileInformationByHandle(from, &names) || names.nNumberOfLinks > 1 ||
        !GetFileInformationByHandleEx(from, FileBasicInfo, &old, sizeof old) ||
        !GetFileInformationByHandleEx(to, FileBasicInfo, &now, sizeof now))
        return false;
    constexpr DWORD made = FILE_ATTRIBUTE_ENCRYPTED | FILE_ATTRIBUTE_COMPRESSED;
    if ((old.FileAttributes ^ now.FileAttributes) & made) return false;
    if (!keepStreams(fromPath, toPath) || !keepSecurity(from, to, toPath)) return false;
    constexpr DWORD settable = FILE_ATTRIBUTE_READONLY | FILE_ATTRIBUTE_HIDDEN |
                               FILE_ATTRIBUTE_SYSTEM | FILE_ATTRIBUTE_NOT_CONTENT_INDEXED |
                               FILE_ATTRIBUTE_PINNED | FILE_ATTRIBUTE_UNPINNED;
    FILE_BASIC_INFO kept{}; // a time of 0 stays as it is
    kept.CreationTime = old.CreationTime;
    kept.FileAttributes = (old.FileAttributes & settable) | FILE_ATTRIBUTE_ARCHIVE;
    return SetFileInformationByHandle(to, FileBasicInfo, &kept, sizeof kept) != 0;
}

ReplaceResult swapRefused(DWORD code, const char* what, std::string* error) {
    fail(error, std::string(what) + " failed (" + std::to_string(code) + ")");
    return windowsReplaceError(code);
}

// The name goes from one file to the other in one step, also while the old one is open
DWORD renameOver(HANDLE file, const fs::path& target) {
    const auto& name = target.native();
    const auto bytes = name.size() * sizeof(wchar_t);
    std::vector<char> room(sizeof(FILE_RENAME_INFO) + bytes);
    auto* to = reinterpret_cast<FILE_RENAME_INFO*>(room.data());
    to->Flags = FILE_RENAME_FLAG_REPLACE_IF_EXISTS | FILE_RENAME_FLAG_POSIX_SEMANTICS;
    to->FileNameLength = static_cast<DWORD>(bytes);
    std::memcpy(to->FileName, name.c_str(), bytes + sizeof(wchar_t));
    return SetFileInformationByHandle(file, FileRenameInfoEx, to, static_cast<DWORD>(room.size()))
               ? ERROR_SUCCESS
               : GetLastError();
}

ReplaceResult swapWindows(const fs::path& temp, const fs::path& target, bool isTry,
                          std::string* error) {
    // Refused while another program has it open without letting it be deleted
    const Handle old(openShared(target, DELETE | READ_CONTROL | FILE_READ_ATTRIBUTES));
    if (!old) return swapRefused(GetLastError(), "opening the destination", error);
    DWORD can = 0;
    if (!GetVolumeInformationByHandleW(old, nullptr, 0, nullptr, nullptr, &can, nullptr, 0) ||
        !(can & FILE_SUPPORTS_POSIX_UNLINK_RENAME)) {
        fail(error, "the file system can't replace a file that is open");
        return ReplaceResult::unsupported;
    }
    const Handle made(
        openShared(temp, GENERIC_READ | GENERIC_WRITE | DELETE | READ_CONTROL | WRITE_DAC));
    if (!made) return swapRefused(GetLastError(), "opening the staged file", error);
    if (!keepWhatBelongs(old, made, target, temp)) {
        fail(error, "a new file can't have all that belongs to the destination");
        return ReplaceResult::unsupported;
    }
    if (isTry) return ReplaceResult::replaced;
    if (!FlushFileBuffers(made)) return swapRefused(GetLastError(), "FlushFileBuffers", error);
    if (const auto code = renameOver(made, target)) return swapRefused(code, "renaming", error);
    // What is removed next may be on another disk
    FlushFileBuffers(made);
    return ReplaceResult::replaced;
}

// ReplaceFile moves the old file away first: ended in that moment, no file has the name. So it's
// only for what the one step can't do
bool swapFirst(const fs::path& temp, const fs::path& target) {
#ifdef BM_SAVE_TARGET_TEST_HOOKS
    if (replaceFileHook.load()) return false;
#endif
    return swapWindows(temp, target, false, nullptr) == ReplaceResult::replaced;
}
#else

// Network folders mounted by another program (gvfs, WebDAV) and FAT have no modes to set. False
// only for a failure that is none of that
bool setMode(int fd, mode_t mode) {
#ifdef BM_SAVE_TARGET_TEST_HOOKS
    if (plainPlace) {
        errno = ENOTSUP;
        return true;
    }
#endif
    return ::fchmod(fd, mode) == 0 || errno == ENOTSUP || errno == EOPNOTSUPP || errno == ENOSYS ||
           errno == EPERM;
}

bool setOwner(int fd, uid_t owner, gid_t group) {
#ifdef BM_SAVE_TARGET_TEST_HOOKS
    if (refuseOwners) return false;
#endif
    return ::fchown(fd, owner, group) == 0;
}

#ifdef __APPLE__

// The access list and the attributes, tags and comments among them, of `from`. The old file's own
// times and flags aren't copied with them: its modification time would come along
bool keepAttributes(int from, int to, const struct stat& old) {
    if (::fcopyfile(from, to, nullptr, COPYFILE_XATTR) != 0) return false;
    acl_t list = ::acl_get_fd_np(from, ACL_TYPE_EXTENDED);
    acl_t made = ::acl_get_fd_np(to, ACL_TYPE_EXTENDED);
    bool ok = true;
    // One that the folder gives its new files goes too, if the old file has none
    if (list || made) {
        if (!list) list = ::acl_init(0);
        ok = list && ::acl_set_fd_np(to, list, ACL_TYPE_EXTENDED) == 0;
    }
    if (list) ::acl_free(list);
    if (made) ::acl_free(made);
    attrlist birth{};
    birth.bitmapcount = ATTR_BIT_MAP_COUNT;
    birth.commonattr = ATTR_CMN_CRTIME;
    auto born = old.st_birthtimespec;
    ::fsetattrlist(to, &birth, &born, sizeof born, 0);
    struct stat now{};
    if (!ok || ::fstat(to, &now) != 0) return false;
    // The system sets this one itself, for a file whose bytes are in an attribute
    const auto settable =
        static_cast<unsigned>(UF_SETTABLE) & ~static_cast<unsigned>(UF_COMPRESSED);
    const auto flags = (now.st_flags & ~settable) | (old.st_flags & settable);
    return flags == now.st_flags || ::fchflags(to, flags) == 0;
}

// Gives the staged file up again to whoever copies it or removes it, which an access list may deny
void dropAttributes(int fd) {
    if (acl_t none = ::acl_init(0)) {
        ::acl_set_fd_np(fd, none, ACL_TYPE_EXTENDED);
        ::acl_free(none);
    }
    ::fchflags(fd, 0);
}

#else

// The names, each with its value: false when the file system has some and doesn't tell them
bool attributesOf(int fd, std::vector<std::pair<std::string, std::string> >& all) {
    const auto none = [] { return errno == ENOTSUP || errno == ENOSYS; };
    const auto size = ::flistxattr(fd, nullptr, 0);
    if (size <= 0) return size == 0 || none();
    std::string names(static_cast<size_t>(size), '\0');
    const auto got = ::flistxattr(fd, names.data(), names.size());
    if (got < 0) return false;
    names.resize(static_cast<size_t>(got));
    for (size_t at = 0; at < names.size(); at += std::strlen(names.c_str() + at) + 1) {
        const std::string name = names.c_str() + at;
        const auto length = ::fgetxattr(fd, name.c_str(), nullptr, 0);
        if (length < 0) return false;
        std::string value(static_cast<size_t>(length), '\0');
        if (length > 0 && ::fgetxattr(fd, name.c_str(), value.data(), value.size()) != length)
            return false;
        all.emplace_back(name, std::move(value));
    }
    return true;
}

// The extended attributes of `from`, the POSIX access list among them
bool keepAttributes(int from, int to, const struct stat&) {
    std::vector<std::pair<std::string, std::string> > old, made;
    if (!attributesOf(from, old) || !attributesOf(to, made)) return false;
    for (const auto& it : old)
        if (std::find(made.begin(), made.end(), it) == made.end() &&
            ::fsetxattr(to, it.first.c_str(), it.second.data(), it.second.size(), 0) != 0)
            return false;
    // The folder may give its new files an access list that the old file doesn't have
    for (const auto& it : made)
        if (std::none_of(old.begin(), old.end(),
                         [&](const auto& o) { return o.first == it.first; }) &&
            ::fremovexattr(to, it.first.c_str()) != 0)
            return false;
    return true;
}

void dropAttributes(int) {}
#endif

// What belongs to the file `from` and not to its bytes, given to `to`, which takes its place. False
// when some of it can't be: the bytes then go into the old file itself, which keeps it all
bool keepWhatBelongs(int from, int to) {
    struct stat old{}, now{};
    if (::fstat(from, &old) != 0 || ::fstat(to, &now) != 0) return false;
    // Another name of the same file would go on naming the old bytes
    if (old.st_nlink > 1) return false;
    if ((old.st_uid != now.st_uid || old.st_gid != now.st_gid) &&
        !setOwner(to, old.st_uid, old.st_gid))
        return false;
    // Before the mode, which may deny the owner to write them
    if (!keepAttributes(from, to, old)) return false;
    return setMode(to, old.st_mode & 07777) && ::fstat(to, &now) == 0 &&
           (now.st_mode & 07777) == (old.st_mode & 07777);
}
#endif

} // namespace

bool isDiskFull(long code) {
#ifdef _WIN32
    return code == ERROR_DISK_FULL || code == ERROR_HANDLE_DISK_FULL ||
           code == ERROR_DISK_QUOTA_EXCEEDED;
#else
    return code == ENOSPC || code == EDQUOT;
#endif
}

#ifndef _WIN32
int openToWrite(const fs::path& file, int flags) {
#ifdef BM_SAVE_TARGET_TEST_HOOKS
    if (plainPlace && !(flags & O_TRUNC)) {
        errno = ENOTSUP;
        return -1;
    }
#endif
    return ::open(file.c_str(), O_WRONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK | flags);
}
#endif

bool isTemp(std::string_view name) {
    return name.size() > 4 && name.substr(name.size() - 4) == ".tmp";
}

#ifdef BM_SAVE_TARGET_TEST_HOOKS
#ifdef _WIN32
void setReplaceFileHook(ReplaceFileHook hook) {
    replaceFileHook.store(hook);
}
#else
void setPlainPlace(bool plain) {
    plainPlace = plain;
}
void setOwnersRefused(bool refused) {
    refuseOwners = refused;
}
#endif
void setCopyHook(std::function<bool(uint64_t)> hook) {
    copyHook = std::move(hook);
}
void setFillHook(std::function<bool(uint64_t)> hook) {
    fillHook = std::move(hook);
}
void setStagingDenied(bool denied) {
    denyStaging = denied;
}
#endif

fs::path destination(const fs::path& chosen, std::error_code& error) {
    error.clear();
    auto file = chosen.is_absolute() ? chosen : fs::absolute(chosen, error);
    if (error) return {};
    for (int hop = 0; hop < 40; ++hop) {
        const auto status = fs::symlink_status(file, error);
        if (error && error != std::errc::no_such_file_or_directory) return {};
        if (fs::is_symlink(status)) {
            auto next = fs::read_symlink(file, error);
            if (error) return {};
            file = file.parent_path() / next;
            continue;
        }
        error.clear();
        if (hop == 0) return file;
        std::error_code canonicalError;
        const auto dir = fs::weakly_canonical(file.parent_path(), canonicalError);
        return canonicalError ? file : dir / file.filename();
    }
    error = std::make_error_code(std::errc::too_many_symbolic_link_levels);
    return {};
}

bool stagingDenied(const std::error_code& error) {
#ifdef _WIN32
    return error == std::error_code(ERROR_ACCESS_DENIED, std::system_category());
#else
    return error == std::errc::permission_denied || error == std::errc::operation_not_permitted ||
           error == std::errc::read_only_file_system;
#endif
}

static StagingFile reserveNamed(const fs::path& target, bool brief, std::error_code& error) {
    error.clear();
#ifndef _WIN32
    struct stat dest{};
    const bool exists = ::stat(target.c_str(), &dest) == 0;
    if (!exists && errno != ENOENT) {
        error.assign(errno, std::generic_category());
        return {};
    }
#endif
    for (int attempt = 0; attempt < kNameTries; ++attempt) {
        const auto temp = tempFor(target, brief);
#ifdef _WIN32
        const auto handle = CreateFileW(temp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                                        FILE_ATTRIBUTE_NORMAL, nullptr);
        if (handle != INVALID_HANDLE_VALUE) {
            CloseHandle(handle);
            error.clear();
            return {temp};
        }
        const auto code = GetLastError();
        error.assign(static_cast<int>(code), std::system_category());
        if (code != ERROR_FILE_EXISTS) break;
#else
        // A new file receives the mode the filesystem gives a normal create. Keep the staging
        // file private and writable until the final mode is applied after streaming.
        const auto fd =
            ::open(temp.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, exists ? 0600 : 0666);
        if (fd >= 0) {
            struct stat made{};
            const bool ok = ::fstat(fd, &made) == 0 && setMode(fd, 0600);
            if (!ok) error.assign(errno, std::generic_category());
            ::close(fd);
            if (ok) {
                error.clear();
                return {temp, static_cast<unsigned>((exists ? dest : made).st_mode & 07777)};
            }
            ::unlink(temp.c_str());
            return {};
        }
        const auto code = errno;
        error.assign(code, std::generic_category());
        if (code != EEXIST) break;
#endif
    }
    return {};
}

StagingFile reserve(const fs::path& target, std::error_code& error) {
#ifdef BM_SAVE_TARGET_TEST_HOOKS
    if (denyStaging) {
#ifdef _WIN32
        error.assign(ERROR_ACCESS_DENIED, std::system_category());
#else
        error = std::make_error_code(std::errc::operation_not_permitted);
#endif
        return {};
    }
#endif
    auto temp = reserveNamed(target, false, error);
    return temp.path.empty() && nameTooLong(error) ? reserveNamed(target, true, error) : temp;
}

static bool replace(const fs::path& temp, const fs::path& target, std::string* error,
                    [[maybe_unused]] int* posixError = nullptr) {
#ifdef _WIN32
    // A reader may hold the destination without sharing deletion for a moment.
    for (int attempt = 0; attempt < 10; ++attempt) {
        if (MoveFileExW(temp.c_str(), target.c_str(),
                        MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
            return true;
        const auto code = GetLastError();
        fail(error, "MoveFileEx failed (" + std::to_string(code) + ")");
        if (code != ERROR_ACCESS_DENIED && code != ERROR_SHARING_VIOLATION) break;
        Sleep(20);
    }
    return false;
#else
    if (::rename(temp.c_str(), target.c_str()) != 0) {
        const int code = errno;
        if (posixError) *posixError = code;
        fail(error, std::string("rename: ") + std::strerror(code));
        return false;
    }
    const int dfd = ::open(target.parent_path().c_str(), O_RDONLY | O_CLOEXEC);
    if (dfd >= 0) {
        ::fsync(dfd);
        ::close(dfd);
    }
    return true;
#endif
}

ReplaceResult replaceStaged(const StagingFile& temp, const fs::path& target, std::string* error) {
    std::error_code ec;
    const auto status = fs::symlink_status(target, ec);
    if (fs::is_symlink(status)) {
        fail(error, "the destination became a symbolic link");
        return ReplaceResult::failed;
    }
#ifdef _WIN32
    if (!missingFile(status, ec)) {
        if (hasOtherNames(target)) {
            fail(error, "the destination has other names");
            return ReplaceResult::unsupported;
        }
        if (swapFirst(temp.path, target)) return ReplaceResult::replaced;
        const auto code = replaceWindowsFile(temp.path, target);
        if (code == ERROR_SUCCESS) return ReplaceResult::replaced;
        const auto after = fs::symlink_status(target, ec);
        fail(error, "ReplaceFile failed (" + std::to_string(code) + ")");
        if (!missingFile(after, ec)) {
            if ((code == ERROR_UNABLE_TO_MOVE_REPLACEMENT ||
                 code == ERROR_UNABLE_TO_MOVE_REPLACEMENT_2) &&
                !fs::exists(after))
                return ReplaceResult::kept;
            return windowsReplaceError(code);
        }
        // A failed replace can leave the destination missing. Publish the complete staging file
        // if the name is still free, and leave the staging file available if the move fails.
        if (MoveFileExW(temp.path.c_str(), target.c_str(), MOVEFILE_WRITE_THROUGH))
            return ReplaceResult::replaced;
        const auto moveCode = GetLastError();
        fail(error, "ReplaceFile failed (" + std::to_string(code) + "), then MoveFileEx failed (" +
                        std::to_string(moveCode) + ")");
        return ReplaceResult::kept;
    }
    if (MoveFileExW(temp.path.c_str(), target.c_str(), MOVEFILE_WRITE_THROUGH))
        return ReplaceResult::replaced;
    const auto code = GetLastError();
    fail(error, "MoveFileEx failed (" + std::to_string(code) + ")");
    // A folder can allow new files and no rename of one
    if (code == ERROR_ACCESS_DENIED) return ReplaceResult::accessDenied;
    const auto after = fs::symlink_status(target, ec);
    return missingFile(after, ec) ? ReplaceResult::kept : windowsReplaceError(code);
#else
    const int fd = ::open(temp.path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) {
        fail(error, std::string("open: ") + std::strerror(errno));
        return ReplaceResult::failed;
    }
    const int old = ::open(target.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
    const bool missing = old < 0 && errno == ENOENT;
    const bool kept = missing ? setMode(fd, static_cast<mode_t>(temp.mode))
                              : old >= 0 && keepWhatBelongs(old, fd);
    if (!kept) fail(error, "a new file can't have all that belongs to the destination");
    int code = 0;
    const bool replaced = kept && replace(temp.path, target, error, &code);
    if (!replaced) {
        dropAttributes(fd);
        setMode(fd, 0600);
    }
    if (old >= 0) ::close(old);
    ::close(fd);
    if (replaced) return ReplaceResult::replaced;
    return code == EACCES || code == EPERM ? ReplaceResult::accessDenied
                                           : ReplaceResult::unsupported;
#endif
}

ReplaceResult swapStaged(const StagingFile& temp, const fs::path& target, std::string* error) {
#ifdef _WIN32
    return swapWindows(temp.path, target, false, error);
#else
    std::error_code ec;
    if (fs::is_regular_file(fs::symlink_status(target, ec)))
        return replaceStaged(temp, target, error);
    fail(error, "the destination isn't there");
    return ReplaceResult::unsupported;
#endif
}

ReplaceResult canSwap(const StagingFile& temp, const fs::path& target, std::string* error) {
#ifdef _WIN32
    return swapWindows(temp.path, target, true, error);
#else
    const int fd = ::open(temp.path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    const int old = ::open(target.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
    const bool kept = fd >= 0 && old >= 0 && keepWhatBelongs(old, fd);
    if (!kept) fail(error, "a new file can't have all that belongs to the destination");
    if (fd >= 0) {
        dropAttributes(fd);
        setMode(fd, 0600);
        ::close(fd);
    }
    if (old >= 0) ::close(old);
    return kept ? ReplaceResult::replaced : ReplaceResult::unsupported;
#endif
}

namespace {

// The staged file and the target it's copied into, whose bytes change only in write() and end()
class StagedCopy {
public:
    StagedCopy() = default;
    StagedCopy(const StagedCopy&) = delete;
    StagedCopy& operator=(const StagedCopy&) = delete;
    ~StagedCopy() { close(); }

#ifdef _WIN32
    // Nobody else may have it open, in any way: not even a reader, who would read half of each
    ReplaceResult openTarget(const fs::path& target) {
        to = CreateFileW(target.c_str(), GENERIC_WRITE, 0, nullptr, OPEN_EXISTING,
                         FILE_ATTRIBUTE_NORMAL, nullptr);
        if (to != INVALID_HANDLE_VALUE) return ReplaceResult::replaced;
        code = GetLastError();
        return code == ERROR_SHARING_VIOLATION || code == ERROR_LOCK_VIOLATION
                   ? ReplaceResult::locked
                   : ReplaceResult::failed;
    }
    // Only where no file has the name
    bool makeTarget(const fs::path& target, unsigned) {
        to = CreateFileW(target.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                         FILE_ATTRIBUTE_NORMAL, nullptr);
        return to != INVALID_HANDLE_VALUE || failed();
    }
    bool openStaged(const fs::path& temp) {
        from = CreateFileW(temp.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
                           FILE_FLAG_SEQUENTIAL_SCAN, nullptr);
        return from != INVALID_HANDLE_VALUE || failed();
    }
    bool sizes(uint64_t& staged, uint64_t& old) {
        LARGE_INTEGER a{}, b{};
        if (!GetFileSizeEx(from, &a) || !GetFileSizeEx(to, &b)) return failed();
        staged = static_cast<uint64_t>(a.QuadPart);
        old = static_cast<uint64_t>(b.QuadPart);
        return true;
    }
    // False only when the disk has no room: a file system may not know how to say
    bool hasRoom(uint64_t size) {
        FILE_ALLOCATION_INFO room{};
        room.AllocationSize.QuadPart = static_cast<LONGLONG>(size);
        if (SetFileInformationByHandle(to, FileAllocationInfo, &room, sizeof room)) return true;
        failed();
        return !isDiskFull(static_cast<long>(code));
    }
    // The bytes read, 0 at the end, -1 when it failed
    long long read(char* data, size_t size) {
        DWORD n = 0;
        if (ReadFile(from, data, static_cast<DWORD>(size), &n, nullptr)) return n;
        failed();
        return -1;
    }
    long long write(const char* data, size_t size) {
        DWORD n = 0;
        if (WriteFile(to, data, static_cast<DWORD>(size), &n, nullptr) || n > 0) return n;
        failed();
        return -1;
    }
    bool cut(uint64_t size) {
        LARGE_INTEGER at{};
        at.QuadPart = static_cast<LONGLONG>(size);
        return (SetFilePointerEx(to, at, nullptr, FILE_BEGIN) && SetEndOfFile(to)) || failed();
    }
    bool flush() { return FlushFileBuffers(to) || failed(); }
    void close() {
        for (auto* h : {&from, &to}) {
            if (*h != INVALID_HANDLE_VALUE) CloseHandle(*h);
            *h = INVALID_HANDLE_VALUE;
        }
    }
    std::string why() const { return "error " + std::to_string(code); }

private:
    bool failed() {
        code = GetLastError();
        return false;
    }
    HANDLE from = INVALID_HANDLE_VALUE;
    HANDLE to = INVALID_HANDLE_VALUE;
    DWORD code = 0;
#else
    // The lock another BinEye takes to write; any other program's can't be seen here
    ReplaceResult openTarget(const fs::path& target) {
        to = openToWrite(target);
        if (to < 0) {
            failed();
            return ReplaceResult::failed;
        }
        if (::flock(to, LOCK_EX | LOCK_NB) == 0 || errno != EWOULDBLOCK)
            return ReplaceResult::replaced;
        failed();
        close();
        return ReplaceResult::locked;
    }
    // Only where no file has the name
    bool makeTarget(const fs::path& target, unsigned mode) {
        to = ::open(target.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
        if (to < 0) return failed();
        ::flock(to, LOCK_EX | LOCK_NB);
        setMode(to, static_cast<mode_t>(mode));
        return true;
    }
    bool openStaged(const fs::path& temp) {
        from = ::open(temp.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
        return from >= 0 || failed();
    }
    bool sizes(uint64_t& staged, uint64_t& old) {
        struct stat a{}, b{};
        if (::fstat(from, &a) != 0 || ::fstat(to, &b) != 0) return failed();
        staged = static_cast<uint64_t>(a.st_size);
        old = static_cast<uint64_t>(b.st_size);
        return true;
    }
    // False only when the disk has no room: a file system may not know how to say
    bool hasRoom([[maybe_unused]] uint64_t size) {
#ifdef __linux__
        if (::fallocate(to, FALLOC_FL_KEEP_SIZE, 0, static_cast<off_t>(size)) == 0) return true;
        failed();
        return !isDiskFull(code);
#else
        return true;
#endif
    }
    long long read(char* data, size_t size) {
        ssize_t n;
        do n = ::read(from, data, size);
        while (n < 0 && errno == EINTR);
        if (n < 0) failed();
        return n;
    }
    long long write(const char* data, size_t size) {
        ssize_t n;
        do n = ::write(to, data, size);
        while (n < 0 && errno == EINTR);
        if (n < 0) failed();
        return n;
    }
    bool cut(uint64_t size) { return ::ftruncate(to, static_cast<off_t>(size)) == 0 || failed(); }
    bool flush() { return ::fsync(to) == 0 || failed(); }
    void close() {
        for (auto* fd : {&from, &to}) {
            if (*fd >= 0) ::close(*fd);
            *fd = -1;
        }
    }
    std::string why() const { return std::strerror(code); }

private:
    bool failed() {
        code = errno;
        return false;
    }
    int from = -1;
    int to = -1;
    int code = 0;
#endif
};

// `<target>.<pid>-<random>.tmp` without the process, which is what `sweepAbandoned` goes by
void keepFromSweep(StagingFile& temp, const fs::path& target) {
    const auto u8name = temp.path.filename().u8string();
    const std::string name(u8name.begin(), u8name.end());
    const auto dash = name.rfind('-');
    const auto u8target = target.filename().u8string();
    const std::string start = std::string(u8target.begin(), u8target.end()) + ".";
    if (dash == std::string::npos || name.compare(0, start.size(), start) != 0) return;
    auto kept = target;
    kept += "." + name.substr(dash + 1);
    std::error_code ec;
    if (fs::exists(kept, ec) || ec) return;
    fs::rename(temp.path, kept, ec);
    if (!ec) temp.path = kept;
}

} // namespace

ReplaceResult copyStaged(StagingFile& temp, const fs::path& target, std::string* error,
                         const std::function<void()>& opened) {
    std::error_code ec;
    const auto status = fs::symlink_status(target, ec);
    const bool isNew = missingFile(status, ec);
    if (!isNew && !fs::is_regular_file(status)) {
        fail(error, "the destination isn't a regular file");
        return ReplaceResult::failed;
    }
    const auto time = fs::last_write_time(target, ec);
    StagedCopy copy;
    const auto open = !isNew                               ? copy.openTarget(target)
                      : copy.makeTarget(target, temp.mode) ? ReplaceResult::replaced
                                                           : ReplaceResult::kept;
    if (open != ReplaceResult::replaced) {
        fail(error, "opening the destination: " + copy.why());
        return open;
    }
    if (opened) opened();
    keepFromSweep(temp, target);
    uint64_t size = 0, old = 0, written = 0;
    bool ok = copy.openStaged(temp.path) && copy.sizes(size, old);
    // Before the first byte, while the old ones are still there
    ok = ok && (size <= old || copy.hasRoom(size));
    const size_t piece = 1 << 20;
    const std::unique_ptr<char[]> buffer(new char[piece]);
    while (ok && written < size) {
        const auto got = copy.read(buffer.get(), piece);
        ok = got > 0;
        for (long long from = 0; ok && from < got;) {
            const auto n = copyMayGoOn(written)
                               ? copy.write(buffer.get() + from, static_cast<size_t>(got - from))
                               : -1;
            ok = n > 0;
            if (ok) {
                from += n;
                written += static_cast<uint64_t>(n);
            }
        }
    }
    const bool whole = ok;
    ok = ok && copy.cut(size);
    // An empty file changes the old one only by the cut
    const bool changed = written > 0 || (whole && ok);
    ok = ok && copy.flush();
    if (!ok) fail(error, "copying into the destination: " + copy.why());
    if (!ok && isNew) {
        copy.close();
        fs::remove(target, ec);
        return ReplaceResult::kept;
    }
    if (!ok && !changed) {
        // Making room makes the file longer on some file systems
        uint64_t now = old;
        if (copy.sizes(size, now) && now != old) copy.cut(old);
        copy.close();
        fs::last_write_time(target, time, ec);
        return ReplaceResult::failed;
    }
    return ok ? ReplaceResult::replaced : ReplaceResult::kept;
}

#ifndef _WIN32
void markStaged(const fs::path& folder) {
    // A run that was killed leaves its mark, for what it left beside a document to be told by
    constexpr std::chrono::hours kept{24 * 90};
    std::error_code ec;
    fs::create_directories(folder, ec);
    const auto now = fs::file_time_type::clock::now();
    for (fs::directory_iterator each(folder, ec), end; !ec && each != end; each.increment(ec)) {
        std::error_code e;
        const auto made = each->last_write_time(e);
        if (!e && now - made > kept && isUnlocked(each->path())) fs::remove(each->path(), e);
    }
    const std::string own = "r" + randomDigits();
    const int fd =
        ::open((folder / own).c_str(), O_CREAT | O_EXCL | O_RDONLY | O_CLOEXEC | O_NOFOLLOW, 0600);
    // Open, and so locked, until the process ends. Without the lock the file can't stay: it would
    // tell the other windows that this run has ended
    if (fd >= 0 && ::flock(fd, LOCK_EX | LOCK_NB) != 0) {
        ::close(fd);
        fs::remove(folder / own, ec);
    }
    {
        const std::lock_guard<std::mutex> lock(marksMutex);
        marks = Marks{folder, own};
    }
    std::atexit([] {
        std::error_code e;
        if (const auto marked = marksNow()) fs::remove(marked->folder / marked->own, e);
    });
}
#endif

void sweepAbandoned(const fs::path& target) {
#ifdef _WIN32
    // The staged file may be the only copy after an interrupted replacement.
    std::error_code ec;
    if (!fs::exists(fs::symlink_status(target, ec))) return;
#endif
    sweepUnpublished(target);
}

void sweepUnpublished(const fs::path& target) {
    std::error_code ec;
    const auto targetName = target.filename().u8string();
    const std::string prefix(targetName.begin(), targetName.end());
    for (fs::directory_iterator it(target.parent_path(), ec), end; !ec && it != end;
         it.increment(ec)) {
        const auto u8name = it->path().filename().u8string();
        const std::string name(u8name.begin(), u8name.end());
        if (!isTemp(name) || name.compare(0, prefix.size(), prefix) != 0 ||
            name.size() <= prefix.size() || name[prefix.size()] != '.')
            continue;
        const auto start = prefix.size() + 1;
        const auto dash = name.find('-', start);
        if (dash == std::string::npos || name.size() != dash + 17 ||
            name.find_first_not_of("0123456789abcdef", dash + 1) != dash + 13)
            continue;
        if (!writerGone(std::string_view(name).substr(start, dash - start))) continue;
        std::error_code removeError;
        if (fs::is_regular_file(it->symlink_status(removeError)))
            fs::remove(it->path(), removeError);
    }
}

bool fillStaged(const StagingFile& temp, std::string_view bytes, std::error_code& error) {
#ifdef _WIN32
    const auto f = CreateFileW(temp.path.c_str(), GENERIC_WRITE, 0, nullptr, OPEN_EXISTING,
                               FILE_ATTRIBUTE_NORMAL, nullptr);
    const auto code = f == INVALID_HANDLE_VALUE ? GetLastError() : writeFlushed(f, bytes);
    if (f != INVALID_HANDLE_VALUE) CloseHandle(f);
#else
    const int f = openToWrite(temp.path, O_TRUNC);
    const auto code = f < 0 ? errno : writeFlushed(f, bytes);
    if (f >= 0) ::close(f);
#endif
    error.assign(static_cast<int>(code), std::system_category());
    return code == 0;
}

static bool writeAs([[maybe_unused]] unsigned mode, const fs::path& target, std::string_view bytes,
                    std::string* error, const std::function<void()>& beforeReplace) {
#ifdef _WIN32
    fs::path temp;
    HANDLE f = INVALID_HANDLE_VALUE;
    for (int attempt = 0; attempt < kNameTries && f == INVALID_HANDLE_VALUE; ++attempt) {
        temp = tempFor(target);
        f = CreateFileW(temp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL,
                        nullptr);
        if (f == INVALID_HANDLE_VALUE && GetLastError() != ERROR_FILE_EXISTS) break;
    }
    if (f == INVALID_HANDLE_VALUE) {
        fail(error, "CreateFile failed (" + std::to_string(GetLastError()) + ")");
        return false;
    }
    const auto code = writeFlushed(f, bytes);
    if (code) fail(error, "WriteFile failed (" + std::to_string(code) + ")");
    CloseHandle(f);
#else
    fs::path temp;
    int fd = -1;
    for (int attempt = 0; attempt < kNameTries && fd < 0; ++attempt) {
        temp = tempFor(target);
        fd = ::open(temp.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, mode);
        if (fd < 0 && errno != EEXIST) break;
    }
    if (fd < 0) {
        fail(error, std::string("open: ") + std::strerror(errno));
        return false;
    }
    const auto code = writeFlushed(fd, bytes);
    if (code) fail(error, std::string("write: ") + std::strerror(code));
    ::close(fd);
#endif
    bool ok = code == 0;
    if (ok) {
        if (beforeReplace) beforeReplace();
        ok = replace(temp, target, error);
    }
#ifdef _WIN32
    if (!ok) DeleteFileW(temp.c_str());
#else
    if (!ok) ::unlink(temp.c_str());
#endif
    return ok;
}

bool write(const fs::path& target, std::string_view bytes, std::string* error,
           const std::function<void()>& beforeReplace) {
    return writeAs(0644, target, bytes, error, beforeReplace);
}

bool writePrivate(const fs::path& target, std::string_view bytes) {
    return writeAs(0600, target, bytes, nullptr, {});
}

size_t sweep(const fs::path& dir, std::string_view prefix, std::chrono::seconds minAge) {
    size_t removed = 0;
    std::error_code ec;
    const auto now = fs::file_time_type::clock::now();
    for (fs::directory_iterator it(dir, ec), end; !ec && it != end; it.increment(ec)) {
        const auto u8name = it->path().filename().u8string();
        const std::string name(u8name.begin(), u8name.end());
        if (!isTemp(name) || name.compare(0, prefix.size(), prefix) != 0) continue;
        std::error_code e;
        if (!it->is_regular_file(e) || e) continue;
        const auto written = it->last_write_time(e);
        if (e || now - written < minAge) continue;
        if (fs::remove(it->path(), e)) ++removed;
    }
    return removed;
}

} // namespace AtomicFile
