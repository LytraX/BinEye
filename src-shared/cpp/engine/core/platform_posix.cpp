// The platform seams on macOS, Linux and WebAssembly (platform.h).
//
// WebAssembly: files are Emscripten's POSIX layer (a host gives it real files under Node, and the
// web host will put its handles behind the same calls); the store has no spill there yet (OPFS
// spill comes with the web host), so the folder and lock calls aren't used. Chunk memory comes
// from a pool, because WebAssembly memory never shrinks and malloc fragments it (task 103).
#ifndef _WIN32

#include "platform.h"

#include <fcntl.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cerrno>
#include <cstdlib>
#include <filesystem>
#include <map>
#include <mutex>
#include <system_error>

#ifndef __EMSCRIPTEN__
#include <sys/mman.h>
#endif

namespace bm::plat {

namespace fs = std::filesystem;

static int fd(const File& f) {
    return static_cast<int>(f.handle);
}

File openFile(const std::string& utf8Path, OpenMode mode) {
    int flags = O_RDONLY;
    if (mode != OpenMode::Read) flags = O_RDWR | O_CREAT | O_TRUNC;
#ifdef O_CLOEXEC
    flags |= O_CLOEXEC;
#endif
    File f;
    int d = ::open(utf8Path.c_str(), flags, 0600);
    if (d < 0) return f;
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

bool writeAt(const File& f, uint64_t offset, const void* src, size_t n) {
    auto* p = static_cast<const uint8_t*>(src);
    while (n) {
        ssize_t put = ::pwrite(fd(f), p, n, static_cast<off_t>(offset));
        if (put < 0 && errno == EINTR) continue;
        if (put <= 0) return false;
        p += put;
        offset += static_cast<uint64_t>(put);
        n -= static_cast<size_t>(put);
    }
    return true;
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

#ifdef __EMSCRIPTEN__

static std::mutex g_poolMutex;
static std::map<size_t, std::vector<uint8_t*>> g_pool; // freed chunk buffers, by size

uint8_t* chunkAlloc(size_t n) {
    {
        std::lock_guard<std::mutex> l(g_poolMutex);
        auto& v = g_pool[n];
        if (!v.empty()) {
            uint8_t* p = v.back();
            v.pop_back();
            return p;
        }
    }
    if (void* p = aligned_alloc(4096, n)) return static_cast<uint8_t*>(p);
    // The memory is at its maximum: give back the pooled buffers of other sizes, and try again
    {
        std::lock_guard<std::mutex> l(g_poolMutex);
        for (auto& [size, v] : g_pool) {
            if (size == n) continue;
            for (uint8_t* q : v) free(q);
            v.clear();
        }
    }
    return static_cast<uint8_t*>(aligned_alloc(4096, n));
}

void chunkFree(uint8_t* p, size_t n) {
    if (!p) return;
    std::lock_guard<std::mutex> l(g_poolMutex);
    g_pool[n].push_back(p);
}

#else

uint8_t* chunkAlloc(size_t n) {
    // Straight from the OS, so a freed chunk's memory is back at once (glibc keeps large freed
    // blocks once its mmap threshold has grown)
    void* p = mmap(nullptr, n, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    return p == MAP_FAILED ? nullptr : static_cast<uint8_t*>(p);
}

void chunkFree(uint8_t* p, size_t n) {
    if (p) munmap(p, n);
}

#endif

} // namespace bm::plat

#endif
