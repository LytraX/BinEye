// The platform seams in WebAssembly (platform.h), for the web worker (docs/en/architecture/
// bitsmixer/WEB.md, "The platform seam").
//
// - Files are handles the worker registers, never paths. The worker's table (Module.bmIO, from
//   src-shared/typescript/tools/bitsmixer/web/engine-worker.ts) holds:
//   - a File or Blob, read in slices with FileReaderSync;
//   - an OPFS file, through its FileSystemSyncAccessHandle: the inputs it opened, and the spill
//     file.
//   Small reads are cached here in WebAssembly, before the JavaScript call.
//   A file comes to the engine as a handle already open (FileSource::adopt); the store's spill
//   folder, its lock and its file are made by the worker before the engine starts, and named to
//   the store (StoreConfig::spillFolder), so openFile() only looks that name up.
// - OPFS has no delete-on-close, and removing an entry is asynchronous: "closing" the spill file
//   truncates it, which frees its space at once; the worker removes the folder when it ends, and
//   the next worker's sweep removes a dead worker's.
// - The lock: a navigator.locks lock named after the folder, which the worker holds for its life.
//   The browser drops it when the worker or its page goes, crashed or not.
// - Without a worker (the test runner under Node, Module.bmIO unset): Emscripten's POSIX layer,
//   as on Linux, and the store has no spill there (store.cpp).
// - Chunk memory comes from a pool: WebAssembly memory never shrinks, and malloc fragments it.
//
// Everything runs on the worker's one thread (no pthreads, bitsmixer.md 14.5.3).
#ifdef __EMSCRIPTEN__

#include "platform.h"
#include "small_blocks_web.h"

#include <emscripten/emscripten.h>
#include <emscripten/heap.h>
#include <malloc.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <cerrno>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <memory>
#include <new>
#include <system_error>

// clang-format off
EM_JS_DEPS(bm_platform_web, "$UTF8ToString");

// The worker's table; 1 when there is one (its read and write get the memory's current view)
EM_JS(int, bm_web_host, (), { return Module['bmIO'] ? 1 : 0; });

// A name the worker registered (the spill file): its handle, -1 if there's none. *size is set.
EM_JS(int, bm_web_open, (const char* path, int create, double* size), {
  const io = Module['bmIO'];
  const h = io.byPath.get(UTF8ToString(path));
  if (h === undefined) return -1;
  const e = io.handles.get(h);
  if (!e) return -1;
  if (create && e.kind === 'sah') { e.sah.truncate(0); e.sah.flush(); }
  HEAPF64[size >> 3] = e.kind === 'blob' ? e.blob.size : e.sah.getSize();
  return h;
});

// The number of bytes read (can be short at EOF), or -1 on an I/O error
EM_JS(int, bm_web_read, (int h, double off, uint8_t* dst, double n), {
  return Module['bmIO'].read(h, off, HEAPU8, dst, n);
});

// 1 when exactly n bytes were written (a full quota throws in Chrome, writes short in Firefox)
EM_JS(int, bm_web_write, (int h, double off, const uint8_t* src, double n), {
  return Module['bmIO'].write(h, off, HEAPU8, src, n);
});

// The handle's length now; truncate; flush (a Blob is read-only: 0)
EM_JS(double, bm_web_length, (int h), { return Module['bmIO'].length(h); });
EM_JS(int, bm_web_truncate, (int h, double size), { return Module['bmIO'].truncate(h, size); });
EM_JS(int, bm_web_flush, (int h), { return Module['bmIO'].flush(h); });

// Closes a handle: the spill file is truncated and stays registered for its folder's removal; an
// input's handle is closed and forgotten
EM_JS(void, bm_web_close, (int h), { Module['bmIO'].close(h); });

// 1 if the worker holds the lock of this folder's "lock" path
EM_JS(int, bm_web_holds_lock, (const char* path), {
  return Module['bmIO'].holdsLock(UTF8ToString(path)) ? 1 : 0;
});
// clang-format on

namespace bineye::plat {

namespace fs = std::filesystem;

// The worker's handles and the POSIX layer's descriptors share File::handle: a worker's handle is
// marked by this bit (descriptors stay small)
static constexpr intptr_t kWebBit = intptr_t(1) << 30;

static bool host() {
    static const bool has = bm_web_host() != 0;
    return has;
}

static bool isWeb(const File& f) {
    return f.handle != -1 && (f.handle & kWebBit) != 0;
}

static int webHandle(const File& f) {
    return static_cast<int>(f.handle & ~kWebBit);
}

namespace {

constexpr size_t kReadBlock = 64u << 10;
using BlockBytes = std::array<uint8_t, kReadBlock>;

struct ReadBlock {
    int handle = 0;
    uint64_t offset = 0;
    size_t length = 0;
    uint64_t used = 0;
    std::unique_ptr<BlockBytes> bytes;
};

// One worker, 512 KiB shared across all its file handles. LRU keeps distant hot blocks (e.g. a
// file's header and footer) across nearby reads without reserving space per open file.
std::array<ReadBlock, 8> readBlocks;
uint64_t readClock = 0;

void invalidateReads(int handle) {
    for (auto& block : readBlocks) {
        if (block.handle == handle) block.length = 0;
    }
}

bool readWebDirect(int handle, uint64_t offset, uint8_t* dst, size_t n) {
    return bm_web_read(handle, static_cast<double>(offset), dst, static_cast<double>(n)) ==
           static_cast<int>(n);
}

ReadBlock* readBlock(int handle, uint64_t offset) {
    ReadBlock* slot = &readBlocks.front();
    for (auto& block : readBlocks) {
        if (block.length && block.handle == handle && block.offset == offset) {
            block.used = ++readClock;
            return &block;
        }
        if (!block.length || (slot->length && block.used < slot->used)) slot = &block;
    }

    slot->length = 0;
    // Allocate only on a small read. Under memory pressure the caller can still read directly.
    if (!slot->bytes) slot->bytes.reset(new (std::nothrow) BlockBytes);
    if (!slot->bytes) return nullptr;
    const int got =
        bm_web_read(handle, static_cast<double>(offset), slot->bytes->data(), kReadBlock);
    if (got <= 0) return nullptr;
    slot->handle = handle;
    slot->offset = offset;
    slot->length = static_cast<size_t>(got);
    slot->used = ++readClock;
    return slot;
}

bool readWeb(int handle, uint64_t offset, uint8_t* dst, size_t n) {
    if (n > kReadBlock) return readWebDirect(handle, offset, dst, n);
    while (n) {
        const size_t within = static_cast<size_t>(offset % kReadBlock);
        const size_t take = std::min(n, kReadBlock - within);
        const ReadBlock* block = readBlock(handle, offset - within);
        // A failed read-ahead is speculative: the exact remaining range is read instead.
        if (!block) return readWebDirect(handle, offset, dst, n);
        if (within + take > block->length) return false;
        std::memcpy(dst, block->bytes->data() + within, take);
        offset += take;
        dst += take;
        n -= take;
    }
    return true;
}

} // namespace

File openFile(const std::string& utf8Path, OpenMode mode) {
    File f;
    if (host()) {
        // Only what the worker registered: the engine opens no path of its own on the web
        double size = 0;
        int h = bm_web_open(utf8Path.c_str(), mode != OpenMode::Read, &size);
        if (h < 0) return f;
        if (mode != OpenMode::Read) invalidateReads(h);
        f.handle = kWebBit | h;
        f.size = static_cast<uint64_t>(size);
        return f;
    }
    int flags = O_RDONLY;
    if (mode == OpenMode::ReadWrite)
        flags = O_RDWR;
    else if (mode != OpenMode::Read)
        flags = O_RDWR | O_CREAT | O_TRUNC;
    int d = ::open(utf8Path.c_str(), flags, 0600);
    if (d < 0) {
        f.error = errno;
        return f;
    }
    if (mode == OpenMode::CreateTempDeleteOnClose) ::unlink(utf8Path.c_str());
    struct stat st{};
    fstat(d, &st);
    f.handle = d;
    f.size = static_cast<uint64_t>(st.st_size);
    return f;
}

void closeFile(File& f) {
    if (isWeb(f)) {
        int h = webHandle(f);
        invalidateReads(h);
        bm_web_close(h);
    } else if (f.ok()) {
        ::close(static_cast<int>(f.handle));
    }
    f.handle = -1;
}

bool readAt(const File& f, uint64_t offset, void* dst, size_t n) {
    if (isWeb(f)) return readWeb(webHandle(f), offset, static_cast<uint8_t*>(dst), n);
    auto* p = static_cast<uint8_t*>(dst);
    while (n) {
        ssize_t got = ::pread(static_cast<int>(f.handle), p, n, static_cast<off_t>(offset));
        if (got < 0 && errno == EINTR) continue;
        if (got <= 0) return false;
        p += got;
        offset += static_cast<uint64_t>(got);
        n -= static_cast<size_t>(got);
    }
    return true;
}

bool inputFileReadable(const File& f) {
    if (!isWeb(f)) return fileLength(f) == f.size;
    if (f.size == 0) return true;
    // A disk File's snapshot can fail even when the last bytes asked for are in the cache.
    uint8_t byte = 0;
    const int h = webHandle(f);
    if (readWebDirect(h, f.size - 1, &byte, 1)) return true;
    invalidateReads(h);
    return false;
}

std::optional<uint64_t> inputFileModified(const File&) {
    return std::nullopt; // the worker's File enforces its own snapshot on a read
}

// A worker's file doesn't say why a write of it failed
bool lastWriteFull() {
    return false;
}

bool writeAt(const File& f, uint64_t offset, const void* src, size_t n) {
    if (isWeb(f)) {
        int h = webHandle(f);
        // Even a failed or short write can have changed bytes or extended the file.
        invalidateReads(h);
        return bm_web_write(h, static_cast<double>(offset), static_cast<const uint8_t*>(src),
                            static_cast<double>(n)) == 1;
    }
    auto* p = static_cast<const uint8_t*>(src);
    while (n) {
        ssize_t put = ::pwrite(static_cast<int>(f.handle), p, n, static_cast<off_t>(offset));
        if (put < 0 && errno == EINTR) continue;
        if (put <= 0) return false;
        p += put;
        offset += static_cast<uint64_t>(put);
        n -= static_cast<size_t>(put);
    }
    return true;
}

uint64_t fileLength(const File& f) {
    if (isWeb(f)) return static_cast<uint64_t>(bm_web_length(webHandle(f)));
    struct stat st{};
    if (!f.ok() || fstat(static_cast<int>(f.handle), &st) != 0) return 0;
    return static_cast<uint64_t>(st.st_size);
}

bool truncateFile(const File& f, uint64_t size) {
    if (isWeb(f)) {
        int h = webHandle(f);
        invalidateReads(h);
        return bm_web_truncate(h, static_cast<double>(size)) == 1;
    }
    return f.ok() && ::ftruncate(static_cast<int>(f.handle), static_cast<off_t>(size)) == 0;
}

bool flushFile(const File& f) {
    if (isWeb(f)) return bm_web_flush(webHandle(f)) == 1;
    return f.ok() && ::fsync(static_cast<int>(f.handle)) == 0;
}

std::string tempDir() {
    if (host()) return "/opfs";
    std::error_code ec;
    auto p = fs::temp_directory_path(ec);
    return ec ? std::string("/tmp") : p.string();
}

bool makeDir(const std::string& path) {
    if (host()) return true; // the worker made the store's folder before the store opened
    std::error_code ec;
    fs::create_directories(path, ec);
    return !ec;
}

std::vector<std::string> listDir(const std::string& path) {
    std::vector<std::string> names;
    if (host()) return names; // the worker sweeps OPFS itself, asynchronously, before it starts
    std::error_code ec;
    for (fs::directory_iterator it(path, ec), end; !ec && it != end; it.increment(ec)) {
        names.push_back(it->path().filename().string());
    }
    return names;
}

bool removeTree(const std::string& path) {
    if (host()) return true; // the worker removes its folder as it ends (asynchronous in OPFS)
    std::error_code ec;
    fs::remove_all(path, ec);
    return !ec;
}

bool exists(const std::string& path) {
    if (host()) return false;
    std::error_code ec;
    return fs::exists(path, ec);
}

// The worker's navigator.locks lock, held for its life; a token only
static int g_lockToken;

void* holdLock(const std::string& path) {
    if (host()) return bm_web_holds_lock(path.c_str()) ? &g_lockToken : nullptr;
    return nullptr; // no spill without a worker
}

void releaseLock(void* lock) {
    (void)lock; // the worker's, released when it ends
}

bool lockIsFree(const std::string& path) {
    (void)path;
    return false; // never swept from here: the worker sweeps
}

uint32_t processId() {
    return 1;
}

// ---- the chunk pool
// ------------------------------------------------------------------------------

// One thread: no lock. Only buffers of the largest size asked for are pooled: that's the store's
// chunk size, which nearly every chunk has. A short chunk's buffer (a value's last chunk, a
// preview's flush, one read back from the spill at its own size) goes back to malloc, or buffers
// of every size would pile up in the pool until the memory reached its maximum.
static size_t g_poolSize = 0;
static std::vector<uint8_t*> g_pool;
static uint64_t g_chunkBytes = 0; // handed out, not freed yet (the worker's heap numbers)

uint64_t chunkTrim(uint64_t keep) {
    uint64_t bytes = 0;
    while (!g_pool.empty() && g_pool.size() * uint64_t{g_poolSize} > keep) {
        free(g_pool.back());
        g_pool.pop_back();
        bytes += g_poolSize;
    }
    return bytes;
}

uint8_t* chunkAlloc(size_t n) {
    if (n > g_poolSize) {
        chunkTrim();
        g_poolSize = n;
    }
    if (n == g_poolSize && !g_pool.empty()) {
        uint8_t* p = g_pool.back();
        g_pool.pop_back();
        g_chunkBytes += n;
        return p;
    }
    if (n != g_poolSize && !g_pool.empty()) {
        // A short buffer: one pooled buffer goes back to malloc first, which carves this one
        // from it. Otherwise the pool and the short chunks together pass what the store ever
        // had: its budget (113 MB pooled beside 401 MB of chunks, at the 512 MB maximum)
        free(g_pool.back());
        g_pool.pop_back();
    }
    void* p = aligned_alloc(4096, n);
    if (!p) {
        // The memory is at its maximum (memory.grow failed): give the pooled buffers back to
        // malloc, and try again; null is the store's LimitError, never a trap
        chunkTrim();
        p = aligned_alloc(4096, n);
    }
    if (p) g_chunkBytes += n;
    return static_cast<uint8_t*>(p);
}

void chunkFree(uint8_t* p, size_t n) {
    if (!p) return;
    g_chunkBytes -= n;
    if (n == g_poolSize) {
        try {
            g_pool.push_back(p);
            return;
        } catch (const std::bad_alloc&) {
            // Freeing never fails: it goes back to malloc instead
        }
    }
    free(p);
}

// The worker's heap numbers (worker_main.cpp's bm_heap): chunk buffers out, and pooled
uint64_t webChunkBytes() {
    return g_chunkBytes;
}
uint64_t webPoolBytes() {
    return static_cast<uint64_t>(g_pool.size()) * g_poolSize;
}

// What malloc can still give: the heap's maximum less what's allocated. The chunk pool's buffers
// are allocated (malloc counts them as used), but an op's allocation that fails gets them back
// (chunkTrim), so they count as free. So does what the small blocks' regions have left
uint64_t memoryForOps() {
    struct mallinfo mi = mallinfo();
    const uint64_t max = emscripten_get_heap_max();
    const uint64_t used = static_cast<uint64_t>(mi.uordblks) - webPoolBytes() - webSmallFree();
    return max > used ? max - used : 0;
}

} // namespace bineye::plat

#endif
