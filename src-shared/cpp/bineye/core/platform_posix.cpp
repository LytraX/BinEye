// The platform seams on macOS and Linux (platform.h). WebAssembly has its own: platform_web.cpp.
#if !defined(_WIN32) && !defined(__EMSCRIPTEN__)

#include "platform.h"

#include <fcntl.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

#include <sys/mman.h>

#include <cerrno>
#include <cstdlib>
#include <filesystem>
#include <system_error>

namespace bineye::plat {

namespace fs = std::filesystem;

static int fd(const File& f) {
    return static_cast<int>(f.handle);
}

File openFile(const std::string& utf8Path, OpenMode mode) {
    int flags = O_RDONLY;
    if (mode == OpenMode::ReadWrite)
        flags = O_RDWR;
    else if (mode != OpenMode::Read)
        flags = O_RDWR | O_CREAT | O_TRUNC;
#ifdef O_CLOEXEC
    flags |= O_CLOEXEC;
#endif
    File f;
    int d = ::open(utf8Path.c_str(), flags, 0600);
    if (d < 0) {
        f.error = errno;
        return f;
    }
    // Gone when the descriptor closes, crashed or not
    if (mode == OpenMode::CreateTempDeleteOnClose) ::unlink(utf8Path.c_str());
#if defined(__linux__)
    if (mode == OpenMode::Read) posix_fadvise(d, 0, 0, POSIX_FADV_SEQUENTIAL);
#endif
    struct stat st{};
    fstat(d, &st);
    f.handle = d;
    f.size = static_cast<uint64_t>(st.st_size);
    return f;
}

void closeFile(File& f) {
    if (f.ok()) ::close(fd(f));
    f.handle = -1;
}

bool readAt(const File& f, uint64_t offset, void* dst, size_t n) {
    auto* p = static_cast<uint8_t*>(dst);
    while (n) {
        ssize_t got = ::pread(fd(f), p, n, static_cast<off_t>(offset));
        if (got < 0 && errno == EINTR) continue;
        if (got <= 0) return false;
        p += got;
        offset += static_cast<uint64_t>(got);
        n -= static_cast<size_t>(got);
    }
    return true;
}

static thread_local bool noRoom = false;

static bool writeResult(bool ok) {
    if (!ok) noRoom = errno == ENOSPC || errno == EDQUOT;
    return ok;
}

bool lastWriteFull() {
    return noRoom;
}

bool writeAt(const File& f, uint64_t offset, const void* src, size_t n) {
    auto* p = static_cast<const uint8_t*>(src);
    while (n) {
        ssize_t put = ::pwrite(fd(f), p, n, static_cast<off_t>(offset));
        if (put < 0 && errno == EINTR) continue;
        if (put <= 0) return writeResult(false);
        p += put;
        offset += static_cast<uint64_t>(put);
        n -= static_cast<size_t>(put);
    }
    return true;
}

uint64_t fileLength(const File& f) {
    struct stat st{};
    if (!f.ok() || fstat(fd(f), &st) != 0) return 0;
    return static_cast<uint64_t>(st.st_size);
}

bool inputFileReadable(const File& f) {
    return fileLength(f) == f.size;
}

std::optional<uint64_t> inputFileModified(const File& f) {
    struct stat st{};
    if (fstat(fd(f), &st) != 0) return std::nullopt;
#ifdef __APPLE__
    const auto& modified = st.st_mtimespec;
#else
    const auto& modified = st.st_mtim;
#endif
    return static_cast<uint64_t>(modified.tv_sec) * 1'000'000'000 + modified.tv_nsec;
}

bool truncateFile(const File& f, uint64_t size) {
    return f.ok() && writeResult(::ftruncate(fd(f), static_cast<off_t>(size)) == 0);
}

bool flushFile(const File& f) {
    if (!f.ok()) return false;
#ifdef __APPLE__
    // fsync on macOS only reaches the drive's cache; F_FULLFSYNC flushes it
    if (fcntl(fd(f), F_FULLFSYNC) == 0) return true;
#endif
    return writeResult(::fsync(fd(f)) == 0);
}

std::string tempDir() {
    std::error_code ec;
    auto p = fs::temp_directory_path(ec);
    return ec ? std::string("/tmp") : p.string();
}

bool makeDir(const std::string& path) {
    std::error_code ec;
    fs::create_directories(path, ec);
    return !ec;
}

std::vector<std::string> listDir(const std::string& path) {
    std::vector<std::string> names;
    std::error_code ec;
    for (fs::directory_iterator it(path, ec), end; !ec && it != end; it.increment(ec)) {
        names.push_back(it->path().filename().string());
    }
    return names;
}

bool removeTree(const std::string& path) {
    std::error_code ec;
    fs::remove_all(path, ec);
    return !ec;
}

bool exists(const std::string& path) {
    std::error_code ec;
    return fs::exists(path, ec);
}

struct Lock {
    int fd;
};

void* holdLock(const std::string& path) {
    int d = ::open(path.c_str(), O_RDWR | O_CREAT, 0600);
    if (d < 0) return nullptr;
    if (flock(d, LOCK_EX | LOCK_NB) != 0) {
        ::close(d);
        return nullptr;
    }
    return new Lock{d};
}

void releaseLock(void* lock) {
    if (!lock) return;
    auto* l = static_cast<Lock*>(lock);
    flock(l->fd, LOCK_UN);
    ::close(l->fd);
    delete l;
}

bool lockIsFree(const std::string& path) {
    int d = ::open(path.c_str(), O_RDWR);
    if (d < 0) return errno == ENOENT;
    bool free = flock(d, LOCK_EX | LOCK_NB) == 0;
    if (free) flock(d, LOCK_UN);
    ::close(d);
    return free;
}

uint32_t processId() {
    return static_cast<uint32_t>(::getpid());
}

uint64_t memoryForOps() {
    return UINT64_MAX;
}

uint64_t chunkTrim(uint64_t) {
    return 0;
}

uint8_t* chunkAlloc(size_t n) {
    // A short chunk (an item's value in a chain run per item) from the heap: a mapping of its own
    // each, its system calls and its first touch, cost more than the work on it
    if (n < kHeapChunk) return static_cast<uint8_t*>(std::malloc(n));
    // Straight from the OS, so a freed chunk's memory is back at once (glibc keeps large freed
    // blocks once its mmap threshold has grown)
    void* p = mmap(nullptr, n, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    return p == MAP_FAILED ? nullptr : static_cast<uint8_t*>(p);
}

void chunkFree(uint8_t* p, size_t n) {
    if (!p) return;
    if (n < kHeapChunk)
        std::free(p);
    else
        munmap(p, n);
}

} // namespace bineye::plat

#endif
