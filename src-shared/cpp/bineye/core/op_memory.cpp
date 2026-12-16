#include "op_memory.h"

#include "platform.h"
#include "store.h"

#include <algorithm>
#include <atomic>
#include <cstring>

namespace bineye {

namespace {

// What a large allocation leaves free, and what one failed allocation evicts: the engine's own
// small allocations (a reply, a chunk's entry) have nobody to make room for them
constexpr uint64_t kMargin = 16ull << 20;
// Below it an allocation only tries: asking the heap what's free walks all of it
constexpr size_t kLarge = 1u << 20;

thread_local Store* current = nullptr;
thread_local int blocked = 0;
std::atomic<uint64_t> ceiling{0};
std::new_handler previousHandler = nullptr;

bool evict(uint64_t bytes) {
    if (!current || blocked) return false;
    NoEviction guard;
    return current->freeIdle(bytes) > 0;
}

// `new` calls it until an allocation works; with nothing left to evict the host's own handler
// decides (the desktop's engine process ends there)
void onNewFailure() {
    if (evict(kMargin)) return;
    if (previousHandler) return previousHandler();
    throw std::bad_alloc();
}

uint64_t freeNow() {
    const uint64_t most = ceiling.load(std::memory_order_relaxed);
    if (!most || !current) return plat::memoryForOps();
    const uint64_t used = current->used();
    return most > used ? most - used : 0;
}

bool overCeiling(size_t n) {
    return ceiling.load(std::memory_order_relaxed) && current && n > freeNow();
}

template <class Take>
void* take(size_t n, Take get) {
    if (n >= kLarge) {
        const uint64_t have = freeNow(), want = uint64_t{n} + kMargin;
        if (have < want) evict(want - have);
    }
    for (;;) {
        void* p = overCeiling(n) ? nullptr : get();
        if (p || !evict(kMargin)) return p;
    }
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

void* opAlloc(size_t n) {
    n = std::max<size_t>(n, 1);
    return take(n, [n] { return std::malloc(n); });
}

void* opCalloc(size_t count, size_t size) {
    if (size && count > SIZE_MAX / size) return nullptr;
    const size_t n = std::max<size_t>(count * size, 1);
    return take(n, [n] { return std::calloc(1, n); });
}

void* opRealloc(void* p, size_t n) {
    n = std::max<size_t>(n, 1);
    return take(n, [p, n] { return std::realloc(p, n); });
}

void setOpMemoryCeiling(uint64_t bytes) {
    ceiling.store(bytes);
}

} // namespace bineye

// libarchive's malloc, calloc and realloc (libarchive/include/bm_libarchive_config.h)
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
}
