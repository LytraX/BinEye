#include "AtomicFile.h"

#include <algorithm>
#include <cerrno>
#include <charconv>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <random>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <fcntl.h>
#include <signal.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace AtomicFile {

namespace fs = std::filesystem;

namespace {

// A name nobody else picks: the process id, and 48 random bits from a generator each thread seeds
// from the system's random source. The create is exclusive besides: a name that's taken (a temp
// file a killed process left, by chance with the same name) is another try with another name
fs::path tempFor(const fs::path& target) {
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
    fs::path temp = target;
    temp += "." + std::to_string(pid) + "-" + part + ".tmp";
    return temp;
}

constexpr int kNameTries = 4;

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

} // namespace

bool isTemp(std::string_view name) {
    return name.size() > 4 && name.substr(name.size() - 4) == ".tmp";
}

fs::path destination(const fs::path& chosen, std::string* error) {
    auto file = chosen;
    for (int hop = 0; hop < 40; ++hop) {
        std::error_code ec;
        const auto status = fs::symlink_status(file, ec);
        if (ec && ec != std::errc::no_such_file_or_directory) {
            fail(error, ec.message());
            return {};
        }
        if (fs::is_symlink(status)) {
            auto next = fs::read_symlink(file, ec);
            if (!ec) {
                file = file.parent_path() / next;
                continue;
            }
        } else {
            auto dir = fs::weakly_canonical(file.parent_path(), ec);
            if (!ec) return dir / file.filename();
        }
        fail(error, ec.message());
        return {};
    }
    fail(error, "too many symbolic links");
    return {};
}

StagingFile reserve(const fs::path& target, std::string* error) {
#ifndef _WIN32
    struct stat dest{};
    const bool exists = ::stat(target.c_str(), &dest) == 0;
    if (!exists && errno != ENOENT) {
        fail(error, std::string("stat: ") + std::strerror(errno));
        return {};
    }
#endif
    for (int attempt = 0; attempt < kNameTries; ++attempt) {
        const auto temp = tempFor(target);
#ifdef _WIN32
        const auto handle = CreateFileW(temp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                                        FILE_ATTRIBUTE_NORMAL, nullptr);
        if (handle != INVALID_HANDLE_VALUE) {
            CloseHandle(handle);
            return {temp};
        }
        const auto code = GetLastError();
        fail(error, "CreateFile failed (" + std::to_string(code) + ")");
        if (code != ERROR_FILE_EXISTS) break;
#else
        // A new file receives the mode the filesystem gives a normal create. Keep the staging
        // file private and writable until the final mode is applied after streaming.
        const auto fd =
            ::open(temp.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, exists ? 0600 : 0666);
        if (fd >= 0) {
            struct stat made{};
            const bool ok = ::fstat(fd, &made) == 0 && ::fchmod(fd, 0600) == 0;
            if (!ok) fail(error, std::string("mode: ") + std::strerror(errno));
            ::close(fd);
            if (ok) return {temp, static_cast<unsigned>((exists ? dest : made).st_mode & 07777)};
            ::unlink(temp.c_str());
            return {};
        }
        const auto code = errno;
        fail(error, std::string("open: ") + std::strerror(code));
        if (code != EEXIST) break;
#endif
    }
    return {};
}

static bool replace(const fs::path& temp, const fs::path& target, std::string* error) {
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
        fail(error, std::string("rename: ") + std::strerror(errno));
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
    const bool missing = status.type() == fs::file_type::not_found;
    if (missing ? MoveFileExW(temp.path.c_str(), target.c_str(), MOVEFILE_WRITE_THROUGH)
                : ReplaceFileW(target.c_str(), temp.path.c_str(), nullptr, 0, nullptr, nullptr))
        return ReplaceResult::replaced;
    const auto code = GetLastError();
    fail(error, std::string(missing ? "MoveFileEx failed (" : "ReplaceFile failed (") +
                    std::to_string(code) + ")");
    if (code == ERROR_SHARING_VIOLATION || code == ERROR_LOCK_VIOLATION)
        return ReplaceResult::locked;
    return ReplaceResult::failed;
#else
    const int fd = ::open(temp.path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    const bool modeSet = fd >= 0 && ::fchmod(fd, static_cast<mode_t>(temp.mode)) == 0;
    if (!modeSet) fail(error, std::string("mode: ") + std::strerror(errno));
    if (fd >= 0) ::close(fd);
    return modeSet && replace(temp.path, target, error) ? ReplaceResult::replaced
                                                        : ReplaceResult::failed;
#endif
}

void sweepAbandoned(const fs::path& target) {
    const auto targetName = target.filename().u8string();
    const std::string prefix(targetName.begin(), targetName.end());
    std::error_code ec;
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
    size_t offset = 0;
    bool ok = true;
    while (ok && offset < bytes.size()) {
        DWORD chunk = static_cast<DWORD>(std::min<size_t>(bytes.size() - offset, 1 << 20));
        DWORD done = 0;
        ok = WriteFile(f, bytes.data() + offset, chunk, &done, nullptr) && done > 0;
        offset += done;
    }
    ok = ok && FlushFileBuffers(f);
    if (!ok) fail(error, "WriteFile failed (" + std::to_string(GetLastError()) + ")");
    CloseHandle(f);
    if (ok) {
        if (beforeReplace) beforeReplace();
        ok = replace(temp, target, error);
    }
    if (!ok) DeleteFileW(temp.c_str());
    return ok;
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
    size_t offset = 0;
    bool ok = true;
    while (ok && offset < bytes.size()) {
        ssize_t n = ::write(fd, bytes.data() + offset, bytes.size() - offset);
        if (n < 0 && errno == EINTR) continue;
        ok = n > 0;
        if (ok) offset += static_cast<size_t>(n);
    }
    ok = ok && ::fsync(fd) == 0;
    if (!ok) fail(error, std::string("write: ") + std::strerror(errno));
    ::close(fd);
    if (ok) {
        if (beforeReplace) beforeReplace();
        ok = replace(temp, target, error);
    }
    if (!ok) {
        ::unlink(temp.c_str());
        return false;
    }
    return true;
#endif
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
