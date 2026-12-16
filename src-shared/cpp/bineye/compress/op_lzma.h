#pragma once
// liblzma's memory through the engine's (core/op_memory.h)
#include "core/op_memory.h"

#include <lzma.h>

namespace bineye::compress {

inline const lzma_allocator* opLzmaAllocator() {
    static const lzma_allocator a = {
        [](void*, size_t count, size_t size) -> void* {
            return size && count > SIZE_MAX / size ? nullptr : opAlloc(count * size);
        },
        [](void*, void* p) { opFree(p); }, nullptr};
    return &a;
}

inline lzma_stream newLzmaStream() {
    lzma_stream z = LZMA_STREAM_INIT;
    z.allocator = opLzmaAllocator();
    return z;
}

} // namespace bineye::compress
