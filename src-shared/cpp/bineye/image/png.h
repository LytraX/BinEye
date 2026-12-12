#pragma once
// A bilevel PNG (ISO/IEC 15948): 1-bit greyscale, written row by row. Only IHDR, IDAT and IEND, so
// the same pixels give the same bytes on every machine: no time, gamma, text or physical size.
// The image data is one zlib stream from zlib-ng at a fixed level, fed in blocks of a fixed size
// with a fixed output room, cut into IDAT chunks of 64 KiB (the last one shorter).
#include "core/chunk_sink.h"

#include <cstdint>
#include <functional>

namespace bineye::image {

// The zlib level every bilevel PNG is compressed at
inline constexpr int kPngLevel = 9;

// width × height pixels (each 1 or more). `row(y, bits)` fills row y's (width + 7) / 8 bytes, the
// leftmost pixel in the top bit, 1 white and 0 black (PNG's greyscale); the bits past the width
// are written as given. `tick` is called once per block fed to the compressor (a cancel check).
// Throws std::bad_alloc when zlib-ng can't get its memory.
void writeBilevelPng(uint32_t width, uint32_t height,
                     const std::function<void(uint32_t y, uint8_t* bits)>& row, ChunkSink& out,
                     const std::function<void()>& tick = {});

} // namespace bineye::image
