#pragma once
// What the program's malloc and free in WebAssembly know (small_blocks_web.cpp says why they are)
#include <cstddef>
#include <cstdint>

namespace bineye::plat {

// The room left in the small blocks' regions. Emscripten's malloc counts it as in use
uint64_t webSmallFree();
// The bytes a block has room for: malloc_usable_size() knows only Emscripten's own
size_t webBlockSize(void* p);

} // namespace bineye::plat
