#include "AtomicFile.h"

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <charconv>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <random>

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
#endif

namespace AtomicFile {

namespace fs = std::filesystem;

namespace {

// A name nobody else picks: the process id, and 48 random bits from a generator each thread seeds
// from the system's random source. The create is exclusive besides: a name that's taken (a temp
// file a killed process left, by chance with the same name) is another try with another name
//
// `brief`: for a target whose name or path leaves no room for that suffix, the random part alone.
// `sweepAbandoned` can't tell whose such a file is, and leaves it
fs::path tempFor(const fs::path& target, bool brief = false) {
#ifdef _WIN32
    unsigned long pid = GetCurrentProcessId();
#else
    unsigned long pid = static_cast<unsigned long>(getpid());
#endif
    thread_local std::mt19937_64 random{(static_cast<uint64_t>(std::random_device{}()) << 32) ^
                                        std::random_device{}()};
    char part[16];
    std::snprintf(part, sizeof(part), "%012llx",
                  static_cast<unsigned long long>(random() & 0xffffffffffffULL));
    if (brief) return target.parent_path() / (std::string(part) + ".tmp");
    fs::path temp = target;
    temp += "." + std::to_string(pid) + "-" + part + ".tmp";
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

#ifdef BM_SAVE_TARGET_TEST_HOOKS
std::function<bool(uint64_t)> copyHook;
std::function<bool(uint64_t)> fillHook;
std::atomic<bool> denyStaging{false};
#ifdef _WIN32
std::atomic<ReplaceFileHook> replaceFileHook{nullptr};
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

#ifdef _WIN32

DWORD replaceWindowsFile(const fs::path& temp, const fs::path& target) {
#ifdef BM_SAVE_TARGET_TEST_HOOKS
    if (const auto hook = replaceFileHook.load()) return hook(temp, target);
#endif
    return ReplaceFileW(target.c_str(), temp.c_str(), nullptr, 0, nullptr, nullptr)
               ? ERROR_SUCCESS
               : GetLastError();
}

bool missingFile(fs::file_status status, const std::error_code& error) {
    return status.type() == fs::file_type::not_found ||
           error == std::errc::no_such_file_or_directory;
}

ReplaceResult windowsReplaceError(DWORD code) {
    if (code == ERROR_SHARING_VIOLATION || code == ERROR_LOCK_VIOLATION ||
        code == ERROR_UNABLE_TO_REMOVE_REPLACED)
        return ReplaceResult::locked;
    if (code == ERROR_ACCESS_DENIED) return ReplaceResult::accessDenied;
    return ReplaceResult::unsupported;
}
#endif

} // namespace

bool isTemp(std::string_view name) {
    return name.size() > 4 && name.substr(name.size() - 4) == ".tmp";
}

#ifdef BM_SAVE_TARGET_TEST_HOOKS
#ifdef _WIN32
void setReplaceFileHook(ReplaceFileHook hook) {
    replaceFileHook.store(hook);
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
            const bool ok = ::fstat(fd, &made) == 0 && ::fchmod(fd, 0600) == 0;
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
    const auto after = fs::symlink_status(target, ec);
    return missingFile(after, ec) ? ReplaceResult::kept : windowsReplaceError(code);
#else
    const int fd = ::open(temp.path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) {
        fail(error, std::string("open: ") + std::strerror(errno));
        return ReplaceResult::failed;
    }
    const int modeError = ::fchmod(fd, static_cast<mode_t>(temp.mode)) == 0 ? 0 : errno;
    ::close(fd);
    if (modeError) {
        fail(error, std::string("mode: ") + std::strerror(modeError));
        return ReplaceResult::unsupported;
    }
    int code = 0;
    if (replace(temp.path, target, error, &code)) return ReplaceResult::replaced;
    return code == EACCES || code == EPERM ? ReplaceResult::accessDenied
                                           : ReplaceResult::unsupported;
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
        return code != ERROR_DISK_FULL && code != ERROR_HANDLE_DISK_FULL &&
               code != ERROR_DISK_QUOTA_EXCEEDED;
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
        to = ::open(target.c_str(), O_WRONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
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
    bool openStaged(const fs::path& temp) {
        // It may have the target's mode by now, which needn't let its owner read
        ::chmod(temp.c_str(), 0600);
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
        return code != ENOSPC && code != EDQUOT;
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
    if (!fs::is_regular_file(fs::symlink_status(target, ec))) {
        fail(error, "the destination isn't a regular file");
        return ReplaceResult::failed;
    }
    const auto time = fs::last_write_time(target, ec);
    StagedCopy copy;
    const auto open = copy.openTarget(target);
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

void sweepAbandoned(const fs::path& target) {
    std::error_code ec;
#ifdef _WIN32
    // The staged file may be the only copy after an interrupted replacement.
    if (!fs::exists(fs::symlink_status(target, ec))) return;
#endif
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
        unsigned long pid = 0;
        const char* first = name.data() + start;
        const char* last = name.data() + dash;
        const auto parsed = std::from_chars(first, last, pid); // an integer (floats.h)
        if (parsed.ec != std::errc{} || parsed.ptr != last || !processGone(pid)) continue;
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
    const int f = ::open(temp.path.c_str(), O_WRONLY | O_CLOEXEC | O_NOFOLLOW);
    const auto code = f < 0 ? errno : writeFlushed(f, bytes);
    if (f >= 0) ::close(f);
#endif
    error.assign(static_cast<int>(code), std::system_category());
    return code == 0;
}

bool write(const fs::path& target, std::string_view bytes, std::string* error,
           const std::function<void()>& beforeReplace) {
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
        fd = ::open(temp.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0644);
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
