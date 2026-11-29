#include "AtomicFile.h"

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <cstring>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace AtomicFile {

namespace fs = std::filesystem;

namespace {

std::atomic<unsigned> counter{0};

// A name of this process's own: two threads, or two processes, never share a temp file
fs::path tempFor(const fs::path& target) {
#ifdef _WIN32
    unsigned long pid = GetCurrentProcessId();
#else
    unsigned long pid = static_cast<unsigned long>(getpid());
#endif
    fs::path temp = target;
    temp += "." + std::to_string(pid) + "-" + std::to_string(++counter) + ".tmp";
    return temp;
}

void fail(std::string* error, const std::string& what) {
    if (error) *error = what;
}

} // namespace

bool write(const fs::path& target, std::string_view bytes, std::string* error,
           const std::function<void()>& beforeReplace) {
    const fs::path temp = tempFor(target);
#ifdef _WIN32
    HANDLE f = CreateFileW(temp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                           FILE_ATTRIBUTE_NORMAL, nullptr);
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
        // A reader that doesn't share deleting (an editor, a virus scanner) makes the replace fail
        // for a moment: tried again
        ok = false;
        for (int attempt = 0; attempt < 10; ++attempt) {
            if (MoveFileExW(temp.c_str(), target.c_str(),
                            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
                ok = true;
                break;
            }
            DWORD e = GetLastError();
            fail(error, "MoveFileEx failed (" + std::to_string(e) + ")");
            if (e != ERROR_ACCESS_DENIED && e != ERROR_SHARING_VIOLATION) break;
            Sleep(20);
        }
    }
    if (!ok) DeleteFileW(temp.c_str());
    return ok;
#else
    int fd = ::open(temp.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0644);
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
        // rename() replaces the target at once: a reader has the old file or the new one
        ok = ::rename(temp.c_str(), target.c_str()) == 0;
        if (!ok) fail(error, std::string("rename: ") + std::strerror(errno));
    }
    if (!ok) {
        ::unlink(temp.c_str());
        return false;
    }
    // The rename itself on the disk: the folder flushed
    int dfd = ::open(target.parent_path().c_str(), O_RDONLY | O_CLOEXEC);
    if (dfd >= 0) {
        ::fsync(dfd);
        ::close(dfd);
    }
    return true;
#endif
}

} // namespace AtomicFile
