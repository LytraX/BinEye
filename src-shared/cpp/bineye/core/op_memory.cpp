#include "op_memory.h"

#include "small_blocks_web.h"
#include "store.h"

#include <algorithm>
#include <atomic>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <unordered_map>

#ifdef __APPLE__
#include <malloc/malloc.h>
#else
#include <malloc.h>
#endif

namespace bineye {

namespace {

// What a failed allocation evicts: more than its own size, so the small ones after it fit too
constexpr uint64_t kMargin = 16ull << 20;
// Smaller ones aren't counted: a library's few small blocks, which the memory above the budget
// has room for
constexpr size_t kCounted = 64u << 10;

thread_local Store* current = nullptr;
thread_local int blocked = 0;
thread_local bool evicting = false;
std::atomic<uint64_t> ceiling{0}, largestBlock{0};
std::new_handler previousHandler = nullptr;

// Runs `f`, which may evict. A small allocation of the eviction's own that fails ends it, and
// neither the engine (the host's new-handler) nor the C library that asked
template <class F>
bool withEviction(F f) noexcept {
    NoEviction guard;
    evicting = true;
    bool ok = false;
    try {
        ok = f();
    } catch (...) {
    }
    evicting = false;
    return ok;
}

bool evict(uint64_t bytes) noexcept {
    if (!current || blocked) return false;
    return withEviction([&] { return current->freeIdle(bytes) > 0 || current->dropValues(); });
}

// `new` calls it until an allocation works; with nothing left to evict the host's own handler
// decides (the desktop's engine process ends there)
void onNewFailure() {
    if (evicting) throw std::bad_alloc();
    if (evict(kMargin)) return;
    if (previousHandler) return previousHandler();
    throw std::bad_alloc();
}

// The counted blocks. Whoever frees one gives only its address
struct Held {
    Store* store;
    uint64_t bytes;
};
struct Ledger {
    std::mutex mutex;
    std::unordered_map<void*, Held> blocks;
};
Ledger& ledger() {
    static auto* l = new Ledger; // never destroyed: a static object may free a block at exit
    return *l;
}

bool enter(void* p, Held h) noexcept {
    Ledger& l = ledger();
    try {
        std::lock_guard<std::mutex> g(l.mutex);
        l.blocks[p] = h;
        return true;
    } catch (...) {
        return false;
    }
}

size_t blockSize(void* p) {
#if defined(_WIN32)
    return _msize(p);
#elif defined(__APPLE__)
    return malloc_size(p);
#elif defined(__EMSCRIPTEN__)
    return plat::webBlockSize(p);
#else
    return malloc_usable_size(p);
#endif
}

bool overCeiling(size_t n) {
    const uint64_t most = ceiling.load(std::memory_order_relaxed);
    return most && current && current->used() + current->opUsed() + n > most;
}

bool tooLarge(size_t n) {
    const uint64_t most = largestBlock.load(std::memory_order_relaxed);
    return most && n > most;
}

template <class Get>
void* take(size_t n, Get get) noexcept {
    Store* store = n >= kCounted && !blocked ? current : nullptr;
    if (store && !withEviction([&] { return store->takeForOp(n); })) return nullptr;
    void* p = nullptr;
    do {
        p = overCeiling(store ? 0 : n) || tooLarge(n) ? nullptr : get();
    } while (!p && evict(kMargin));
    if (store && p && !enter(p, {store, n})) {
        std::free(p);
        p = nullptr;
    }
    if (store && !p) store->giveBackFromOp(n);
    return p;
}

} // namespace

OpMemoryScope::OpMemoryScope(Store& store) : previous_(current) {
    static const bool installed = [] {
        previousHandler = std::set_new_handler(onNewFailure);
        return true;
    }();
    (void)installed;
    current = &store;
}

OpMemoryScope::~OpMemoryScope() {
    current = previous_;
}

NoEviction::NoEviction() {
    ++blocked;
}

NoEviction::~NoEviction() {
    --blocked;
}

void* opAlloc(size_t n) noexcept {
    n = std::max<size_t>(n, 1);
    return take(n, [n] { return std::malloc(n); });
}

void* opCalloc(size_t count, size_t size) noexcept {
    if (size && count > SIZE_MAX / size) return nullptr;
    const size_t n = std::max<size_t>(count * size, 1);
    return take(n, [n] { return std::calloc(1, n); });
}

void* opRealloc(void* p, size_t n) noexcept {
    void* q = opAlloc(n);
    if (!q || !p) return q;
    std::memcpy(q, p, std::min(blockSize(p), n));
    opFree(p);
    return q;
}

void opFree(void* p) noexcept {
    if (!p) return;
    Held h{nullptr, 0};
    if (blockSize(p) >= kCounted) {
        Ledger& l = ledger();
        std::lock_guard<std::mutex> g(l.mutex);
        // Before free(): another thread may get the same address right after it
        if (auto it = l.blocks.find(p); it != l.blocks.end()) {
            h = it->second;
            l.blocks.erase(it);
        }
    }
    std::free(p);
    if (h.store) h.store->giveBackFromOp(h.bytes);
}

bool opFits(uint64_t bytes) noexcept {
    if (!current || blocked) return true;
    try {
        return bytes <= current->roomForOp();
    } catch (...) {
        return false;
    }
}

void forgetOpMemory(Store& store) noexcept {
    Ledger& l = ledger();
    std::lock_guard<std::mutex> g(l.mutex);
    for (auto& [p, h] : l.blocks)
        if (h.store == &store) h.store = nullptr;
}

void setOpMemoryCeiling(uint64_t bytes, uint64_t largest) {
    ceiling.store(bytes);
    largestBlock.store(largest);
}

} // namespace bineye

// libarchive's malloc, calloc, realloc and free (libarchive/include/bm_libarchive_config.h)
extern "C" {
void* bm_op_malloc(size_t n) {
    return bineye::opAlloc(n);
}
void* bm_op_calloc(size_t count, size_t size) {
    return bineye::opCalloc(count, size);
}
void* bm_op_realloc(void* p, size_t n) {
    return bineye::opRealloc(p, n);
}
void bm_op_free(void* p) {
    bineye::opFree(p);
}
}
