#include "refuse_new.h"

#include <cstdint>
#include <cstdlib>
#include <new>

namespace bineye::bitsmixer {

thread_local size_t RefuseNew::from = SIZE_MAX;
thread_local bool RefuseNew::tight = false;
thread_local unsigned long long RefuseNew::nth = 0;
thread_local unsigned RefuseNew::times = 1;
thread_local unsigned long long RefuseNew::count = 0;

} // namespace bineye::bitsmixer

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
