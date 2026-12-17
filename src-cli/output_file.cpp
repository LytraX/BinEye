#include "output_file.h"

#include <algorithm>
#include <atomic>
#include <cstring>
#include <filesystem>
#include <system_error>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#else
#include <cerrno>
#include <fcntl.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;

namespace bineye::cli {

namespace {

fs::path pathOf(const std::string& utf8) {
    return fs::path(std::u8string(utf8.begin(), utf8.end()));
}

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
    default:
        return OutputFile::Failure::Denied;
    }
}

bool setDeleted(HANDLE file, bool deleted) {
    FILE_DISPOSITION_INFO disposition{};
    disposition.DeleteFile = deleted ? TRUE : FALSE;
    return SetFileInformationByHandle(file, FileDispositionInfo, &disposition,
                                      sizeof disposition) != 0;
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
    default:
        return OutputFile::Failure::Denied;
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
    case OutputFile::Failure::Denied:
        break;
    }
    return "denied";
}

OutputFile::~OutputFile() {
    drop();
}

#ifdef _WIN32

OutputFile::Failure OutputFile::open(const std::string& path, bool replace) {
    const fs::path target = pathOf(path);
    if (const Failure failure = checkPlace(target, replace); failure != Failure::None) {
        return failure;
    }
    path_ = path;
    replace_ = replace;
    const fs::path temporary = temporaryBeside(target);
    HANDLE file = CreateFileW(temporary.c_str(), GENERIC_WRITE | DELETE, 0, nullptr, CREATE_NEW,
                              FILE_ATTRIBUTE_HIDDEN, nullptr);
    if (file == INVALID_HANDLE_VALUE) return failureOf(GetLastError());
    handle_ = reinterpret_cast<intptr_t>(file);
    // Deleted when the handle closes, whatever ends the program, until it is whole
    if (!setDeleted(file, true)) {
        const DWORD error = GetLastError();
        CloseHandle(file);
        DeleteFileW(temporary.c_str());
        handle_ = -1;
        return failureOf(error);
    }
    return Failure::None;
}

OutputFile::Failure OutputFile::write(std::string_view bytes) {
    HANDLE file = reinterpret_cast<HANDLE>(handle_);
    for (size_t at = 0; at < bytes.size();) {
        const DWORD count = static_cast<DWORD>(std::min<size_t>(bytes.size() - at, 1u << 30));
        DWORD written = 0;
        if (!WriteFile(file, bytes.data() + at, count, &written, nullptr) || !written) {
            return failureOf(GetLastError());
        }
        at += written;
        size_ += written;
    }
    return Failure::None;
}

OutputFile::Failure OutputFile::finish() {
    HANDLE file = reinterpret_cast<HANDLE>(handle_);
    const std::wstring target = pathOf(path_).wstring();
    std::vector<unsigned char> buffer(sizeof(FILE_RENAME_INFO) + target.size() * sizeof(wchar_t));
    auto* rename = reinterpret_cast<FILE_RENAME_INFO*>(buffer.data());
    rename->ReplaceIfExists = replace_ ? TRUE : FALSE;
    rename->RootDirectory = nullptr;
    rename->FileNameLength = static_cast<DWORD>(target.size() * sizeof(wchar_t));
    std::memcpy(rename->FileName, target.c_str(), rename->FileNameLength);
    if (!setDeleted(file, false)) return failureOf(GetLastError());
    if (!SetFileInformationByHandle(file, FileRenameInfo, rename,
                                    static_cast<DWORD>(buffer.size()))) {
        const DWORD error = GetLastError();
        setDeleted(file, true);
        return failureOf(error);
    }
    FILE_BASIC_INFO basic{};
    if (GetFileInformationByHandleEx(file, FileBasicInfo, &basic, sizeof basic)) {
        basic.FileAttributes &= ~static_cast<DWORD>(FILE_ATTRIBUTE_HIDDEN);
        if (!basic.FileAttributes) basic.FileAttributes = FILE_ATTRIBUTE_NORMAL;
        SetFileInformationByHandle(file, FileBasicInfo, &basic, sizeof basic);
    }
    CloseHandle(file);
    handle_ = -1;
    return Failure::None;
}

void OutputFile::drop() {
    if (handle_ == -1) return;
    CloseHandle(reinterpret_cast<HANDLE>(handle_));
    handle_ = -1;
}

#else

OutputFile::Failure OutputFile::open(const std::string& path, bool replace) {
    const fs::path target = pathOf(path);
    if (const Failure failure = checkPlace(target, replace); failure != Failure::None) {
        return failure;
    }
    path_ = path;
    replace_ = replace;
    const fs::path folder = target.parent_path();
#ifdef O_TMPFILE
    // It's linked by its /proc name, which a system without /proc doesn't have
    if (::access("/proc/self/fd", X_OK) == 0) {
        const int file = ::open(folder.c_str(), O_TMPFILE | O_WRONLY | O_CLOEXEC, 0666);
        if (file >= 0) {
            handle_ = file;
            return Failure::None;
        }
        // Not every file system has it
        if (errno != EOPNOTSUPP && errno != EISDIR && errno != EINVAL) return failureOf(errno);
    }
#endif
    const fs::path temporary = temporaryBeside(target);
    const int file = ::open(temporary.c_str(), O_CREAT | O_EXCL | O_WRONLY | O_CLOEXEC, 0666);
    if (file < 0) return failureOf(errno);
    handle_ = file;
    temporary_ = temporary.string();
    return Failure::None;
}

OutputFile::Failure OutputFile::write(std::string_view bytes) {
    for (size_t at = 0; at < bytes.size();) {
        const ssize_t written =
            ::write(static_cast<int>(handle_), bytes.data() + at, bytes.size() - at);
        if (written < 0 && errno == EINTR) continue;
        if (written <= 0) return failureOf(written < 0 ? errno : ENOSPC);
        at += static_cast<size_t>(written);
        size_ += static_cast<uint64_t>(written);
    }
    return Failure::None;
}

OutputFile::Failure OutputFile::finish() {
    const int file = static_cast<int>(handle_);
    // A link fails where the name is taken, so no file appears in between
    const auto place = [&](const char* from) -> int {
        if (::link(from, path_.c_str()) == 0) return 0;
        if (errno == EEXIST) return EEXIST;
        // A file system without links: the name is checked, then taken
        std::error_code error;
        if (fs::exists(pathOf(path_), error)) return EEXIST;
        return ::rename(from, path_.c_str()) == 0 ? 0 : errno;
    };
    int error = 0;
    if (temporary_.empty()) {
        const std::string proc = "/proc/self/fd/" + std::to_string(file);
        if (!replace_) {
            error =
                ::linkat(AT_FDCWD, proc.c_str(), AT_FDCWD, path_.c_str(), AT_SYMLINK_FOLLOW) == 0
                    ? 0
                    : errno;
        } else {
            const std::string beside = temporaryBeside(pathOf(path_)).string();
            if (::linkat(AT_FDCWD, proc.c_str(), AT_FDCWD, beside.c_str(), AT_SYMLINK_FOLLOW) !=
                0) {
                error = errno;
            } else if (::rename(beside.c_str(), path_.c_str()) != 0) {
                error = errno;
                ::unlink(beside.c_str());
            }
        }
    } else if (replace_) {
        error = ::rename(temporary_.c_str(), path_.c_str()) == 0 ? 0 : errno;
        if (!error) temporary_.clear();
    } else {
        error = place(temporary_.c_str());
    }
    if (error) return failureOf(error);
    drop();
    return Failure::None;
}

void OutputFile::drop() {
    if (handle_ != -1) ::close(static_cast<int>(handle_));
    handle_ = -1;
    if (!temporary_.empty()) ::unlink(temporary_.c_str());
    temporary_.clear();
}

#endif

} // namespace bineye::cli
