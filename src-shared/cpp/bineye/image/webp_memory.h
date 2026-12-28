#pragma once
// libwebp's allocator is one for the process: the reader and the writer both take it from here.

namespace bineye::image {

// Its blocks come from the op's memory (core/op_memory.h) from now on. Before any call of it
void useOpMemoryForWebp();

} // namespace bineye::image
