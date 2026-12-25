#include "FileWrite.h"

#include <cerrno>
#include <fstream>
#include <system_error>
#ifdef _WIN32
#include <stdlib.h>
#include <windows.h>
#endif

namespace FileWrite {

namespace {

namespace fs = std::filesystem;

/** What the system said last. Windows' own code tells a file that is held from one it denies */
struct Said {
    int error = 0;
#ifdef _WIN32
    unsigned long code = 0;
#endif
};

void forget() {
    errno = 0;
#ifdef _WIN32
    _set_doserrno(0);
#endif
}

Said said() {
    Said last;
    last.error = errno;
#ifdef _WIN32
    _get_doserrno(&last.code);
#endif
    return last;
}

Result reasonOf(const fs::path& path, const Said& last) {
    if (last.error == ENOSPC) return Result::diskFull;
    std::error_code ec;
#ifdef _WIN32
    if (last.code == ERROR_SHARING_VIOLATION || last.code == ERROR_LOCK_VIOLATION ||
        last.code == ERROR_USER_MAPPED_FILE)
        return Result::heldOpen;
    if (last.code != ERROR_ACCESS_DENIED && last.code != ERROR_WRITE_PROTECT) return Result::failed;
#else
    if (last.error != EACCES && last.error != EPERM && last.error != EROFS) return Result::failed;
#endif
    switch (fs::status(path, ec).type()) {
    case fs::file_type::not_found:
        return Result::folderReadOnly;
    case fs::file_type::regular: {
#ifdef _WIN32
        // Windows also denies emptying a hidden or a system file, which isn't read-only
        const DWORD attributes = GetFileAttributesW(path.c_str());
        if (last.code == ERROR_ACCESS_DENIED && !(attributes & FILE_ATTRIBUTE_READONLY) &&
            (attributes & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM)))
            return Result::failed;
#endif
        return Result::fileReadOnly;
    }
    default:
        return Result::failed;
    }
}

} // namespace

Result writeWhole(const fs::path& path, const std::string& bytes) {
    std::error_code ec;
    const bool made = !fs::exists(path, ec) && !ec;
    forget();
    std::ofstream file(path, std::ios::out | std::ios::binary | std::ios::trunc);
    if (!file.is_open()) return reasonOf(path, said());

    forget();
    file.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
    file.close();
    if (!file.fail()) return Result::done;
    const Result why = reasonOf(path, said());
    if (made) fs::remove(path, ec);
    // The file is open for writing by now: whatever is denied isn't its being read-only
    return why == Result::diskFull || why == Result::heldOpen ? why : Result::failed;
}

} // namespace FileWrite
