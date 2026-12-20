#pragma once
// A lock between BinEye's windows, each a process: a file one of them holds while it reads, checks
// and writes others. Windows opens it sharing nothing, so a second open fails until the first handle
// closes; POSIX takes an exclusive flock on it. Both go with the process, so a window killed holding
// it leaves nothing locked. C++17.
#include <atomic>
#include <cstdint>
#include <filesystem>
#include <string>

// Held from a successful construction to the destructor. The folder must exist; the file is made
// and stays. The wait ends early when `cancel` is set (the app is closing)
class FileLock {
public:
    explicit FileLock(const std::filesystem::path& path, int waitMs,
                      const std::atomic<bool>* cancel = nullptr);
    ~FileLock();
    FileLock(const FileLock&) = delete;
    FileLock& operator=(const FileLock&) = delete;
    bool held() const { return handle_ != -1; }
    bool cancelled() const { return cancelled_; }
    const std::string& error() const { return error_; }

private:
    intptr_t handle_ = -1;
    bool cancelled_ = false;
    std::string error_;
};
