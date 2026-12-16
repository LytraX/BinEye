#pragma once
// The memory an op takes outside the store: a library's own (liblzma, zstd, bzip2, libarchive), an
// op's arrays. The store keeps results only to be quick, so they give way to it: when an
// allocation fails while an op works (OpMemoryScope), the store's idle chunks go until it fits,
// and it fails only when nothing more can go. A chunk that's pinned and a value that's held stay.
//
// - C++'s `new` needs nothing: the scope installs a new-handler.
// - A C library gets the functions below through its own allocator hook. opFree() is free(): what
//   they give can be freed by either.
//
// While nothing fails they're malloc, so an op is as fast as with it.
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <new>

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

void* opAlloc(size_t n);
void* opCalloc(size_t count, size_t size);
void* opRealloc(void* p, size_t n);
inline void opFree(void* p) {
    std::free(p);
}

// Tests: the memory the store and one allocation through the functions above may take together,
// as a web worker's 512 MB; 0: the system's own
void setOpMemoryCeiling(uint64_t bytes);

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

} // namespace bineye
