#include "refuse_new.h"

#include <cstdint>
#include <cstdlib>
#include <new>

// ThreadSanitizer brings a `new` of its own that a program can't replace: the linker refuses two
#if defined(__SANITIZE_THREAD__)
#define BM_OWN_NEW 0
#elif defined(__has_feature)
#if __has_feature(thread_sanitizer)
#define BM_OWN_NEW 0
#endif
#endif
#ifndef BM_OWN_NEW
#define BM_OWN_NEW 1
#endif

namespace bineye::bitsmixer {

const bool RefuseNew::works = BM_OWN_NEW != 0;
thread_local size_t RefuseNew::from = SIZE_MAX;
thread_local bool RefuseNew::tight = false;
thread_local unsigned long long RefuseNew::nth = 0;
thread_local unsigned RefuseNew::times = 1;
thread_local unsigned long long RefuseNew::count = 0;

} // namespace bineye::bitsmixer

#if BM_OWN_NEW

using bineye::bitsmixer::RefuseNew;

void* operator new(std::size_t n) {
    ++RefuseNew::count;
    if (RefuseNew::nth && --RefuseNew::nth == 0) {
        if (RefuseNew::times > 1) {
            --RefuseNew::times;
            RefuseNew::nth = 1;
        }
        throw std::bad_alloc();
    }
    for (;;) {
        if (!(RefuseNew::tight && n >= RefuseNew::from)) {
            if (void* p = std::malloc(n ? n : 1)) return p;
        }
        const std::new_handler handler = std::get_new_handler();
        if (!handler) throw std::bad_alloc();
        handler();
    }
}

void operator delete(void* p) noexcept {
    std::free(p);
}

void operator delete(void* p, std::size_t) noexcept {
    std::free(p);
}

// The library's own of these call the ones above, but AddressSanitizer's don't, and memory from its
// `new` freed by the `delete` above is an error to it (std::stable_sort takes its buffer this way)
void* operator new(std::size_t n, const std::nothrow_t&) noexcept {
    try {
        return ::operator new(n);
    } catch (...) {
        return nullptr;
    }
}

void operator delete(void* p, const std::nothrow_t&) noexcept {
    std::free(p);
}

#endif
