#pragma once
// The memory an op takes outside the store: a library's own (liblzma, zstd, bzip2, libarchive), an
// op's arrays. The store keeps results only to be quick, so they give way to it while an op works
// (OpMemoryScope). A chunk that's pinned and a value that's held stay.
//
// - The functions below count what they give in the store's budget for as long as it's held
//   (Store::takeForOp), and make the room first. A C library gets them through its own allocator
//   hook, an op's large arrays through OpAllocator. They never throw: the callers are C.
// - What they give goes back through opFree() only: free() would leave it counted.
// - C++'s `new` isn't counted. The scope installs a new-handler: when one fails, idle chunks go
//   until it fits.
#include <cstddef>
#include <cstdint>
#include <new>
#include <vector>

namespace bineye {

class Store;

// This thread runs an op on this store's values, while it lives
class OpMemoryScope {
public:
    explicit OpMemoryScope(Store& store);
    ~OpMemoryScope();
    OpMemoryScope(const OpMemoryScope&) = delete;
    OpMemoryScope& operator=(const OpMemoryScope&) = delete;

private:
    Store* previous_;
};

// While it lives on this thread, a failed allocation evicts nothing: for code that holds a lock
// eviction takes, or is evicting already
class NoEviction {
public:
    NoEviction();
    ~NoEviction();
    NoEviction(const NoEviction&) = delete;
    NoEviction& operator=(const NoEviction&) = delete;
};

void* opAlloc(size_t n) noexcept;
void* opCalloc(size_t count, size_t size) noexcept;
void* opRealloc(void* p, size_t n) noexcept;
// Takes malloc's memory too, as a library mixes them
void opFree(void* p) noexcept;
// For a std::unique_ptr to what opAlloc gave
struct OpFree {
    void operator()(void* p) const noexcept { opFree(p); }
};
// Whether this much fits once everything idle is gone. For a library that takes its memory in
// pieces: without asking, the first ones evict values for a run the last one refuses
bool opFits(uint64_t bytes) noexcept;

// A store that ends: what's still held of it counts nowhere
void forgetOpMemory(Store& store) noexcept;

// Tests: malloc refuses what would take the store's chunks and the op memory past this; 0: the
// system's own. And a block larger than `largest`, as memory in small gaps does
void setOpMemoryCeiling(uint64_t bytes, uint64_t largest = 0);

// A container's allocator through opAlloc
template <class T>
struct OpAllocator {
    using value_type = T;
    OpAllocator() = default;
    template <class U>
    OpAllocator(const OpAllocator<U>&) {}
    T* allocate(size_t n) {
        if (n > SIZE_MAX / sizeof(T)) throw std::bad_alloc();
        void* p = opAlloc(n * sizeof(T));
        if (!p) throw std::bad_alloc();
        return static_cast<T*>(p);
    }
    void deallocate(T* p, size_t) { opFree(p); }
    template <class U>
    bool operator==(const OpAllocator<U>&) const {
        return true;
    }
};

template <class T>
using OpVector = std::vector<T, OpAllocator<T>>;

} // namespace bineye
