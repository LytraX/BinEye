#include "FileWrite.h"
#include "AtomicFile.h"
#include "FileMark.h"

#include <cerrno>
#include <chrono>
#include <fstream>
#include <system_error>
#include <thread>
#ifdef _WIN32
#include <stdlib.h>
#include <windows.h>
#else
#include <fcntl.h>
#include <sys/file.h>
#include <unistd.h>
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

Said saidBy(const std::error_code& error) {
    Said last;
#ifdef _WIN32
    last.code = static_cast<unsigned long>(error.value());
#else
    last.error = error.value();
#endif
    return last;
}

bool isFull(const Said& last) {
#ifdef _WIN32
    // The runtime says it with no code of Windows' when a write took fewer bytes
    return AtomicFile::isDiskFull(static_cast<long>(last.code)) || last.error == ENOSPC;
#else
    return AtomicFile::isDiskFull(last.error);
#endif
}

Result reasonOf(const fs::path& path, const Said& last) {
    if (isFull(last)) return Result::diskFull;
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

/** Into the file itself, which is emptied first. A file made for a write that fails is removed */
Result writeInto(const fs::path& path, const std::string& bytes) {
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

/**
 * Whether the file may be written now. Its replacement alone would find a held one only at the end,
 * and on POSIX it would replace a read-only one
 */
Result writable(const fs::path& target) {
#ifdef _WIN32
    const auto file = CreateFileW(target.c_str(), GENERIC_WRITE,
                                  FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                                  OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE)
        return reasonOf(target, saidBy({static_cast<int>(GetLastError()), std::system_category()}));
    CloseHandle(file);
#else
    const int file = AtomicFile::openToWrite(target);
    if (file < 0) {
        // Where it can't be asked, the replacement says it
        return errno == ENOTSUP || errno == EOPNOTSUPP ? Result::done : reasonOf(target, said());
    }
    // The lock of another BinEye that has it open
    const bool held = ::flock(file, LOCK_EX | LOCK_NB) != 0 && errno == EWOULDBLOCK;
    ::close(file);
    if (held) return Result::heldOpen;
#endif
    return Result::done;
}

/** Another program may hold the file for a moment, as a virus scanner does */
template <typename Try>
AtomicFile::ReplaceResult patiently(const Try& once, bool alsoDenied) {
    for (int attempt = 0;; ++attempt) {
        const auto result = once();
        if (attempt == 9 || (result != AtomicFile::ReplaceResult::locked &&
                             !(alsoDenied && result == AtomicFile::ReplaceResult::accessDenied)))
            return result;
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
}

} // namespace

Result writeWhole(const fs::path& path, const std::string& bytes, fs::path* beside,
                  const std::string& was) {
    using AtomicFile::ReplaceResult;
    std::error_code error;
    const auto target = AtomicFile::destination(path, error);
    if (target.empty()) return Result::failed;
    const auto isChanged = [&] {
        return FileMark::isChanged(was, FileMark::now(target, FileMark::Read::whole, was));
    };
    if (isChanged()) return Result::changed;
    const auto there = fs::status(target, error);
    if (fs::exists(there)) {
        // A device or a pipe has no bytes to keep, and a file in its place would end it
        if (!fs::is_regular_file(there)) return writeInto(target, bytes);
        const auto why = writable(target);
        if (why != Result::done) return why;
    }
    AtomicFile::sweepAbandoned(target);
    auto staged = AtomicFile::reserve(target, error);
    if (staged.path.empty())
        return AtomicFile::stagingDenied(error) ? writeInto(target, bytes)
                                                : reasonOf(target, saidBy(error));
    if (!AtomicFile::fillStaged(staged, bytes, error)) {
        const bool full = isFull(saidBy(error));
        fs::remove(staged.path, error);
        return full ? Result::diskFull : Result::failed;
    }
    bool changed = false;
    const auto unlessChanged = [&](const auto& put) {
        return [&] {
            changed = isChanged();
            return changed ? ReplaceResult::failed : put();
        };
    };
    auto result = patiently(
        unlessChanged([&] { return AtomicFile::replaceStaged(staged, target, nullptr); }), true);
    if (result == ReplaceResult::accessDenied || result == ReplaceResult::unsupported)
        result = patiently(
            unlessChanged([&] { return AtomicFile::copyStaged(staged, target, nullptr, {}); }),
            false);
    if (result == ReplaceResult::kept) {
        if (beside) *beside = staged.path;
        return Result::stageKept;
    }
    fs::remove(staged.path, error);
    if (error && beside) *beside = staged.path;
    if (changed) return Result::changed;
    return result == ReplaceResult::replaced ? Result::done
           : result == ReplaceResult::locked ? Result::heldOpen
                                             : Result::failed;
}

} // namespace FileWrite
