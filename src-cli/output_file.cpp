#include "output_file.h"

#include "folders.h"
#include "paths.h"

#include <algorithm>
#include <atomic>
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

namespace bineye::cli {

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

// The file's new name, in the folder `root` is open on: a folder swapped for a junction after it
// was checked doesn't move the file. SetFileInformationByHandle refuses a name relative to a
// RootDirectory (ERROR_INVALID_PARAMETER on NTFS, ERROR_INVALID_NAME on exFAT); the native call
// under it takes one
DWORD renameTo(HANDLE file, HANDLE root, const std::wstring& name, bool replace) {
    using SetInformation = LONG(NTAPI*)(HANDLE, IO_STATUS_BLOCK*, void*, ULONG, int);
    using ToError = ULONG(NTAPI*)(LONG);
    static const HMODULE ntdll = GetModuleHandleW(L"ntdll.dll");
    static const auto set =
        reinterpret_cast<SetInformation>(GetProcAddress(ntdll, "NtSetInformationFile"));
    static const auto toError =
        reinterpret_cast<ToError>(GetProcAddress(ntdll, "RtlNtStatusToDosError"));
    if (!set || !toError) return ERROR_PROC_NOT_FOUND;
    constexpr int kFileRenameInformation = 10;
    std::vector<unsigned char> buffer(sizeof(FILE_RENAME_INFO) + name.size() * sizeof(wchar_t));
    auto* rename = reinterpret_cast<FILE_RENAME_INFO*>(buffer.data());
    rename->ReplaceIfExists = replace ? TRUE : FALSE;
    rename->RootDirectory = root;
    rename->FileNameLength = static_cast<DWORD>(name.size() * sizeof(wchar_t));
    std::memcpy(rename->FileName, name.c_str(), rename->FileNameLength);
    IO_STATUS_BLOCK status{};
    const LONG result =
        set(file, &status, rename, static_cast<ULONG>(buffer.size()), kFileRenameInformation);
    return result >= 0 ? ERROR_SUCCESS : toError(result);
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
    HANDLE file = CreateFileW(temporary.c_str(), GENERIC_WRITE | DELETE, 0, nullptr, CREATE_NEW,
                              FILE_ATTRIBUTE_HIDDEN, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
        const DWORD error = GetLastError();
        drop();
        return failed(error);
    }
    handle_ = reinterpret_cast<intptr_t>(file);
    // Deleted when the handle closes, whatever ends the program, until it is whole
    if (!setDeleted(file, true)) {
        const DWORD error = GetLastError();
        CloseHandle(file);
        DeleteFileW(temporary.c_str());
        handle_ = -1;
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
    if (const DWORD error = renameTo(file, folder, target.filename().wstring(), replace_)) {
        setDeleted(file, true);
        return failed(error);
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
    const std::string temporary = temporaryBeside(target).filename().string();
    const int file = ::openat(folderFd, temporary.c_str(),
                              O_CREAT | O_EXCL | O_WRONLY | O_CLOEXEC | O_NOFOLLOW, 0666);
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

} // namespace bineye::cli
