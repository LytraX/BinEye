#include "output_file.h"

#include "folders.h"
#include "paths.h"

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <cstring>
#include <filesystem>
#include <system_error>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#include <winternl.h>
#else
#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;

namespace bineye::headless {

namespace {

// A name no other run of the program takes at the same time
fs::path temporaryBeside(const fs::path& target) {
    static std::atomic<unsigned> next{0};
#ifdef _WIN32
    const auto process = static_cast<unsigned long>(GetCurrentProcessId());
#else
    const auto process = static_cast<unsigned long>(getpid());
#endif
    fs::path name = target.filename();
    name += "." + std::to_string(process) + "-" + std::to_string(++next) + ".bineye-part";
    return target.parent_path() / (fs::path(".") += name);
}

// What can be told before a byte is written
OutputFile::Failure checkPlace(const fs::path& target, bool replace) {
    if (reservedName(target)) return OutputFile::Failure::BadName;
    std::error_code error;
    const auto status = fs::status(target, error);
    if (status.type() == fs::file_type::directory) return OutputFile::Failure::IsFolder;
    if (fs::exists(status) && !replace) return OutputFile::Failure::Exists;
    if (!fs::is_directory(target.parent_path(), error)) return OutputFile::Failure::NoFolder;
    return OutputFile::Failure::None;
}

#ifdef _WIN32
OutputFile::Failure failureOf(DWORD error) {
    switch (error) {
    case ERROR_PATH_NOT_FOUND:
    case ERROR_FILE_NOT_FOUND:
    case ERROR_BAD_NETPATH:
        return OutputFile::Failure::NoFolder;
    case ERROR_ALREADY_EXISTS:
    case ERROR_FILE_EXISTS:
        return OutputFile::Failure::Exists;
    case ERROR_SHARING_VIOLATION:
    case ERROR_LOCK_VIOLATION:
    case ERROR_USER_MAPPED_FILE:
        return OutputFile::Failure::Locked;
    case ERROR_DISK_FULL:
    case ERROR_HANDLE_DISK_FULL:
    case ERROR_FILE_TOO_LARGE:
        return OutputFile::Failure::NoSpace;
    case ERROR_ACCESS_DENIED:
    case ERROR_NETWORK_ACCESS_DENIED:
    case ERROR_WRITE_PROTECT:
    case ERROR_PRIVILEGE_NOT_HELD:
        return OutputFile::Failure::Denied;
    default:
        return OutputFile::Failure::Failed;
    }
}

bool setDeleted(HANDLE file, bool deleted) {
    FILE_DISPOSITION_INFO disposition{};
    disposition.DeleteFile = deleted ? TRUE : FALSE;
    return SetFileInformationByHandle(file, FileDispositionInfo, &disposition,
                                      sizeof disposition) != 0;
}

// The native calls, by name: the program links nothing of ntdll's
struct Native {
    using Create = LONG(NTAPI*)(HANDLE*, ACCESS_MASK, OBJECT_ATTRIBUTES*, IO_STATUS_BLOCK*,
                                LARGE_INTEGER*, ULONG, ULONG, ULONG, ULONG, void*, ULONG);
    using SetInformation = LONG(NTAPI*)(HANDLE, IO_STATUS_BLOCK*, void*, ULONG, int);
    using ToError = ULONG(NTAPI*)(LONG);
    Create create = nullptr;
    SetInformation set = nullptr;
    ToError toError = nullptr;
};

const Native& native() {
    static const Native calls = [] {
        const HMODULE ntdll = GetModuleHandleW(L"ntdll.dll");
        Native found;
        found.create = reinterpret_cast<Native::Create>(GetProcAddress(ntdll, "NtCreateFile"));
        found.set =
            reinterpret_cast<Native::SetInformation>(GetProcAddress(ntdll, "NtSetInformationFile"));
        found.toError =
            reinterpret_cast<Native::ToError>(GetProcAddress(ntdll, "RtlNtStatusToDosError"));
        return found;
    }();
    return calls;
}

// A file opened or made by its name in the folder `root` is open on, never by a path: a folder
// swapped for a junction after it was checked doesn't lead it elsewhere. With the access
// CreateFileW adds by itself, without which its attributes can't be read
DWORD openAt(HANDLE root, const std::wstring& name, ACCESS_MASK access, ULONG share,
             ULONG disposition, ULONG options, ULONG attributes, HANDLE* opened) {
    const Native& calls = native();
    if (!calls.create || !calls.toError) return ERROR_PROC_NOT_FOUND;
    UNICODE_STRING named{};
    named.Buffer = const_cast<wchar_t*>(name.c_str());
    named.Length = static_cast<USHORT>(name.size() * sizeof(wchar_t));
    named.MaximumLength = named.Length;
    OBJECT_ATTRIBUTES object{};
    InitializeObjectAttributes(&object, &named, OBJ_CASE_INSENSITIVE, root, nullptr);
    IO_STATUS_BLOCK status{};
    const LONG result = calls.create(opened, access | SYNCHRONIZE | FILE_READ_ATTRIBUTES, &object,
                                     &status, nullptr, attributes, share, disposition,
                                     options | FILE_SYNCHRONOUS_IO_NONALERT, nullptr, 0);
    return result >= 0 ? ERROR_SUCCESS : calls.toError(result);
}

// FILE_RENAME_INFORMATION and its Ex form, whose first field is a BOOLEAN in the one and flags in
// the other
struct RenameInformation {
    ULONG flags;
    HANDLE root;
    ULONG length;
    WCHAR name[1];
};
constexpr int kFileRenameInformation = 10;
constexpr int kFileRenameInformationEx = 65;
constexpr ULONG kReplaceIfExists = 0x1;
constexpr ULONG kPosixSemantics = 0x2;

LONG renameAs(HANDLE file, HANDLE root, const std::wstring& name, ULONG flags, int infoClass) {
    // Never under the structure's own size, which a name of one character is: the call refuses a
    // shorter buffer (STATUS_INFO_LENGTH_MISMATCH)
    std::vector<unsigned char> buffer(
        std::max(sizeof(RenameInformation),
                 offsetof(RenameInformation, name) + name.size() * sizeof(wchar_t)));
    auto* rename = reinterpret_cast<RenameInformation*>(buffer.data());
    rename->flags = flags;
    rename->root = root;
    rename->length = static_cast<ULONG>(name.size() * sizeof(wchar_t));
    std::memcpy(rename->name, name.c_str(), rename->length);
    IO_STATUS_BLOCK status{};
    return native().set(file, &status, rename, static_cast<ULONG>(buffer.size()), infoClass);
}

// The file's new name in the folder `root` is open on. SetFileInformationByHandle refuses a name
// relative to a RootDirectory (ERROR_INVALID_PARAMETER on NTFS, ERROR_INVALID_NAME on exFAT); the
// native call under it takes one. A file replaced with POSIX semantics may be open in another
// program that let it be deleted: Windows 10 1809 and later, on NTFS
DWORD renameTo(HANDLE file, HANDLE root, const std::wstring& name, bool replace) {
    const Native& calls = native();
    if (!calls.set || !calls.toError) return ERROR_PROC_NOT_FOUND;
    if (replace) {
        const LONG result = renameAs(file, root, name, kReplaceIfExists | kPosixSemantics,
                                     kFileRenameInformationEx);
        // Any failure: a system or file system without the class answers with one of several
        // codes, and a target the plain rename can't replace fails it the same way
        if (result >= 0) return ERROR_SUCCESS;
    }
    const LONG result =
        renameAs(file, root, name, replace ? kReplaceIfExists : 0, kFileRenameInformation);
    return result >= 0 ? ERROR_SUCCESS : calls.toError(result);
}

// Why a file to replace wasn't: the system's error says "denied", or on exFAT "exists", for a file
// that is read-only and one another program has open alike
OutputFile::Failure replaceFailure(HANDLE root, const std::wstring& name, DWORD error) {
    HANDLE target = INVALID_HANDLE_VALUE;
    if (openAt(root, name, FILE_READ_ATTRIBUTES,
               FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, FILE_OPEN,
               FILE_OPEN_REPARSE_POINT, 0, &target) == ERROR_SUCCESS) {
        FILE_BASIC_INFO basic{};
        const bool known =
            GetFileInformationByHandleEx(target, FileBasicInfo, &basic, sizeof basic) != 0;
        CloseHandle(target);
        if (known && (basic.FileAttributes & FILE_ATTRIBUTE_DIRECTORY))
            return OutputFile::Failure::IsFolder;
        if (known && (basic.FileAttributes & FILE_ATTRIBUTE_READONLY))
            return OutputFile::Failure::ReadOnlyFile;
    }
    // Sharing nothing conflicts with any handle open on it, whatever that one shares
    const DWORD sharing =
        openAt(root, name, DELETE, 0, FILE_OPEN, FILE_OPEN_REPARSE_POINT, 0, &target);
    if (sharing == ERROR_SUCCESS) CloseHandle(target);
    if (sharing == ERROR_SHARING_VIOLATION) return OutputFile::Failure::Locked;
    // A file that is there was to be replaced: no other came meanwhile
    const OutputFile::Failure failure = failureOf(error);
    return failure == OutputFile::Failure::Exists ? OutputFile::Failure::Failed : failure;
}
#else
OutputFile::Failure failureOf(int error) {
    switch (error) {
    case ENOENT:
    case ENOTDIR:
        return OutputFile::Failure::NoFolder;
    case EEXIST:
        return OutputFile::Failure::Exists;
    case EISDIR:
        return OutputFile::Failure::IsFolder;
    case ETXTBSY:
    case EBUSY:
        return OutputFile::Failure::Locked;
    case ENOSPC:
    case EDQUOT:
    case EFBIG:
        return OutputFile::Failure::NoSpace;
    case EACCES:
    case EPERM:
    case EROFS:
        return OutputFile::Failure::Denied;
    default:
        return OutputFile::Failure::Failed;
    }
}
#endif

} // namespace

const char* failureName(OutputFile::Failure failure) {
    switch (failure) {
    case OutputFile::Failure::None:
        return "none";
    case OutputFile::Failure::Exists:
        return "exists";
    case OutputFile::Failure::NoFolder:
        return "noFolder";
    case OutputFile::Failure::IsFolder:
        return "isFolder";
    case OutputFile::Failure::Locked:
        return "locked";
    case OutputFile::Failure::NoSpace:
        return "noSpace";
    case OutputFile::Failure::Refused:
        return "refused";
    case OutputFile::Failure::BadName:
        return "badName";
    case OutputFile::Failure::Failed:
        return "failed";
    case OutputFile::Failure::ReadOnlyFile:
        return "readOnlyFile";
    case OutputFile::Failure::Denied:
        break;
    }
    return "denied";
}

OutputFile::~OutputFile() {
    drop();
}

OutputFile::Failure OutputFile::failed(long code) {
    code_ = code;
#ifdef _WIN32
    return failureOf(static_cast<DWORD>(code));
#else
    return failureOf(static_cast<int>(code));
#endif
}

#ifdef _WIN32

OutputFile::Failure OutputFile::open(const std::string& path, bool replace, PlaceCheck allowed) {
    const fs::path target = pathOf(path);
    if (const Failure failure = checkPlace(target, replace); failure != Failure::None) {
        return failure;
    }
    path_ = path;
    replace_ = replace;
    allowed_ = std::move(allowed);
    HANDLE folder = CreateFileW(target.parent_path().c_str(),
                                FILE_TRAVERSE | FILE_ADD_FILE | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
                                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                                OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
    if (folder == INVALID_HANDLE_VALUE) return failed(GetLastError());
    folder_ = reinterpret_cast<intptr_t>(folder);
    if (allowed_ && !allowed_(folder_, utf8Path(target.parent_path()))) {
        drop();
        return Failure::Refused;
    }
    const fs::path temporary = temporaryBeside(target);
    const std::wstring name = temporary.filename().wstring();
    HANDLE file = INVALID_HANDLE_VALUE;
    if (const DWORD error = openAt(folder, name, GENERIC_WRITE | DELETE, 0, FILE_CREATE,
                                   FILE_NON_DIRECTORY_FILE, FILE_ATTRIBUTE_HIDDEN, &file)) {
        drop();
        return failed(error);
    }
    handle_ = reinterpret_cast<intptr_t>(file);
    // Deleted when the handle closes, whatever ends the program, until it is whole
    if (!setDeleted(file, true)) {
        const DWORD error = GetLastError();
        CloseHandle(file);
        handle_ = -1;
        HANDLE gone = INVALID_HANDLE_VALUE;
        if (openAt(folder, name, DELETE, 0, FILE_OPEN,
                   FILE_DELETE_ON_CLOSE | FILE_OPEN_REPARSE_POINT | FILE_NON_DIRECTORY_FILE, 0,
                   &gone) == ERROR_SUCCESS)
            CloseHandle(gone);
        drop();
        return failed(error);
    }
    // Made where the folder's path led when the file was made, which the check above may not have
    // seen: the file's own handle tells
    if (allowed_ && !allowed_(handle_, utf8Path(temporary))) {
        drop();
        return Failure::Refused;
    }
    return Failure::None;
}

OutputFile::Failure OutputFile::write(std::string_view bytes) {
    HANDLE file = reinterpret_cast<HANDLE>(handle_);
    for (size_t at = 0; at < bytes.size();) {
        const DWORD count = static_cast<DWORD>(std::min<size_t>(bytes.size() - at, 1u << 30));
        DWORD written = 0;
        if (!WriteFile(file, bytes.data() + at, count, &written, nullptr) || !written) {
            return failed(GetLastError());
        }
        at += written;
        size_ += written;
    }
    return Failure::None;
}

OutputFile::Failure OutputFile::finish() {
    HANDLE file = reinterpret_cast<HANDLE>(handle_);
    HANDLE folder = reinterpret_cast<HANDLE>(folder_);
    const fs::path target = pathOf(path_);
    // The folder may have been moved meanwhile: its handle follows it
    if (allowed_ &&
        (!allowed_(folder_, utf8Path(target.parent_path())) || !allowed_(handle_, path_))) {
        return Failure::Refused;
    }
    if (!setDeleted(file, false)) return failed(GetLastError());
    const std::wstring name = target.filename().wstring();
    if (const DWORD error = renameTo(file, folder, name, replace_)) {
        setDeleted(file, true);
        if (!replace_) return failed(error);
        code_ = static_cast<long>(error);
        return replaceFailure(folder, name, error);
    }
    FILE_BASIC_INFO basic{};
    if (GetFileInformationByHandleEx(file, FileBasicInfo, &basic, sizeof basic)) {
        basic.FileAttributes &= ~static_cast<DWORD>(FILE_ATTRIBUTE_HIDDEN);
        if (!basic.FileAttributes) basic.FileAttributes = FILE_ATTRIBUTE_NORMAL;
        SetFileInformationByHandle(file, FileBasicInfo, &basic, sizeof basic);
    }
    CloseHandle(file);
    handle_ = -1;
    drop();
    return Failure::None;
}

void OutputFile::drop() {
    if (handle_ != -1) CloseHandle(reinterpret_cast<HANDLE>(handle_));
    handle_ = -1;
    if (folder_ != -1) CloseHandle(reinterpret_cast<HANDLE>(folder_));
    folder_ = -1;
}

#else

OutputFile::Failure OutputFile::open(const std::string& path, bool replace, PlaceCheck allowed) {
    const fs::path target = pathOf(path);
    if (const Failure failure = checkPlace(target, replace); failure != Failure::None) {
        return failure;
    }
    path_ = path;
    replace_ = replace;
    allowed_ = std::move(allowed);
    const fs::path folder = target.parent_path();
    const int folderFd = ::open(folder.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    if (folderFd < 0) return failed(errno);
    folder_ = folderFd;
    if (allowed_ && !allowed_(folder_, folder.string())) {
        drop();
        return Failure::Refused;
    }
#ifdef O_TMPFILE
    // It's linked by its /proc name, which a system without /proc doesn't have
    if (::access("/proc/self/fd", X_OK) == 0) {
        const int file = ::openat(folderFd, ".", O_TMPFILE | O_WRONLY | O_CLOEXEC, 0666);
        if (file >= 0) {
            handle_ = file;
            return Failure::None;
        }
        // Not every file system has it
        if (errno != EOPNOTSUPP && errno != EISDIR && errno != EINVAL) {
            const int error = errno;
            drop();
            return failed(error);
        }
    }
#endif
    std::string temporary;
    int file = -1;
    // In a sandbox every run has the same process number, and may find the name that another uses
    // or left
    for (int tries = 0; tries < 100 && file < 0; ++tries) {
        temporary = temporaryBeside(target).filename().string();
        file = ::openat(folderFd, temporary.c_str(),
                        O_CREAT | O_EXCL | O_WRONLY | O_CLOEXEC | O_NOFOLLOW, 0666);
        if (file < 0 && errno != EEXIST) break;
    }
    if (file < 0) {
        const int error = errno;
        drop();
        return failed(error);
    }
    handle_ = file;
    temporary_ = temporary;
    if (allowed_ && !allowed_(handle_, (folder / temporary).string())) {
        drop();
        return Failure::Refused;
    }
    return Failure::None;
}

OutputFile::Failure OutputFile::write(std::string_view bytes) {
    for (size_t at = 0; at < bytes.size();) {
        const ssize_t written =
            ::write(static_cast<int>(handle_), bytes.data() + at, bytes.size() - at);
        if (written < 0 && errno == EINTR) continue;
        if (written <= 0) return failed(written < 0 ? errno : ENOSPC);
        at += static_cast<size_t>(written);
        size_ += static_cast<uint64_t>(written);
    }
    return Failure::None;
}

OutputFile::Failure OutputFile::finish() {
    const int file = static_cast<int>(handle_);
    const int folder = static_cast<int>(folder_);
    const fs::path target = pathOf(path_);
    const std::string name = target.filename().string();
    // The folder may have been moved meanwhile: its descriptor follows it. A file with no name is
    // in the folder it was made in, so only one with a name has its own to check
    if (allowed_ && (!allowed_(folder_, target.parent_path().string()) ||
                     (!temporary_.empty() &&
                      !allowed_(handle_, (target.parent_path() / temporary_).string())))) {
        return Failure::Refused;
    }
    // A link fails where the name is taken, so no file appears in between
    const auto place = [&](const char* from) -> int {
        if (::linkat(folder, from, folder, name.c_str(), 0) == 0) return 0;
        if (errno == EEXIST) return EEXIST;
        // A file system without links: the name is checked, then taken
        struct stat there{};
        if (::fstatat(folder, name.c_str(), &there, AT_SYMLINK_NOFOLLOW) == 0) return EEXIST;
        return ::renameat(folder, from, folder, name.c_str()) == 0 ? 0 : errno;
    };
    // The folder's permission decides a rename here: a file its owner marked read-only (no write
    // permission for anyone) is refused, as on Windows
    struct stat marked{};
    if (replace_ && ::fstatat(folder, name.c_str(), &marked, AT_SYMLINK_NOFOLLOW) == 0 &&
        S_ISREG(marked.st_mode) && !(marked.st_mode & (S_IWUSR | S_IWGRP | S_IWOTH))) {
        return Failure::ReadOnlyFile;
    }
    int error = 0;
    if (temporary_.empty()) {
        const std::string proc = "/proc/self/fd/" + std::to_string(file);
        if (!replace_) {
            error = ::linkat(AT_FDCWD, proc.c_str(), folder, name.c_str(), AT_SYMLINK_FOLLOW) == 0
                        ? 0
                        : errno;
        } else {
            const std::string beside = temporaryBeside(target).filename().string();
            if (::linkat(AT_FDCWD, proc.c_str(), folder, beside.c_str(), AT_SYMLINK_FOLLOW) != 0) {
                error = errno;
            } else if (::renameat(folder, beside.c_str(), folder, name.c_str()) != 0) {
                error = errno;
                ::unlinkat(folder, beside.c_str(), 0);
            }
        }
    } else if (replace_) {
        error = ::renameat(folder, temporary_.c_str(), folder, name.c_str()) == 0 ? 0 : errno;
        if (!error) temporary_.clear();
    } else {
        error = place(temporary_.c_str());
    }
    if (error) return failed(error);
    drop();
    return Failure::None;
}

void OutputFile::drop() {
    if (handle_ != -1) ::close(static_cast<int>(handle_));
    handle_ = -1;
    if (!temporary_.empty() && folder_ != -1)
        ::unlinkat(static_cast<int>(folder_), temporary_.c_str(), 0);
    temporary_.clear();
    if (folder_ != -1) ::close(static_cast<int>(folder_));
    folder_ = -1;
}

#endif

} // namespace bineye::headless
