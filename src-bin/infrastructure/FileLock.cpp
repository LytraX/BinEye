#include "FileLock.h"

#include <chrono>
#include <cstring>
#include <thread>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <cerrno>
#include <fcntl.h>
#include <sys/file.h>
#include <unistd.h>
#endif

FileLock::FileLock(const std::filesystem::path& path, int waitMs, const std::atomic<bool>* cancel) {
    const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(waitMs);
    auto giveUp = [&]() {
        if (cancel && cancel->load()) {
            cancelled_ = true;
            error_ = "the app is closing";
            return true;
        }
        if (std::chrono::steady_clock::now() >= until) {
            error_ = "another window holds it";
            return true;
        }
        return false;
    };
#ifdef _WIN32
    for (;;) {
        // No sharing: a second open of it, in any process, fails until this handle is closed
        HANDLE h = CreateFileW(path.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_ALWAYS,
                               FILE_ATTRIBUTE_NORMAL, nullptr);
        if (h != INVALID_HANDLE_VALUE) {
            handle_ = reinterpret_cast<intptr_t>(h);
            return;
        }
        DWORD e = GetLastError();
        if (e != ERROR_SHARING_VIOLATION && e != ERROR_ACCESS_DENIED) {
            error_ = "the lock file: CreateFile failed (" + std::to_string(e) + ")";
            return;
        }
        if (giveUp()) return;
        Sleep(20);
    }
#else
    int fd = ::open(path.c_str(), O_RDWR | O_CREAT | O_CLOEXEC, 0644);
    if (fd < 0) {
        error_ = std::string("the lock file: open: ") + std::strerror(errno);
        return;
    }
    for (;;) {
        // The open file description's lock: a second open of the file (another window, or this
        // process again) is refused until this one is closed
        if (flock(fd, LOCK_EX | LOCK_NB) == 0) {
            handle_ = fd;
            return;
        }
        if (errno != EWOULDBLOCK && errno != EINTR) {
            error_ = std::string("the lock file: flock: ") + std::strerror(errno);
            ::close(fd);
            return;
        }
        if (giveUp()) {
            ::close(fd);
            return;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
#endif
}

FileLock::~FileLock() {
    if (handle_ == -1) return;
#ifdef _WIN32
    CloseHandle(reinterpret_cast<HANDLE>(handle_));
#else
    flock(static_cast<int>(handle_), LOCK_UN);
    ::close(static_cast<int>(handle_));
#endif
}
