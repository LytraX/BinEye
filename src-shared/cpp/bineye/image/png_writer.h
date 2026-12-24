#pragma once
// A PNG (ISO/IEC 15948) of any kind, a row at a time: greyscale, truecolour, indexed with its
// palette, truecolour with alpha. Only what the pixels need is written (IHDR, PLTE, tRNS, IDAT,
// IEND), so the same picture gives the same bytes on every machine: no time, gamma, text or
// physical size. The image data is one zlib stream from zlib-ng at a fixed level, fed in blocks of
// a fixed size with a fixed output room.
#include "core/chunk_sink.h"
#include "core/op_memory.h"

#include <zlib-ng.h>

#include <cstdint>
#include <vector>

namespace bineye::image {

// IHDR's colour types
enum class PngColour : uint8_t { Grey = 0, Rgb = 2, Palette = 3, Rgba = 6 };

class PngWriter {
public:
    // `depth`: bits a channel (1, 8 or 16). `palette`: R, G, B, A for each colour, 1 to 256 of
    // them, for PngColour::Palette; its alphas are written when one isn't 255. Throws
    // std::bad_alloc when zlib-ng can't get its memory
    PngWriter(ChunkSink& out, uint32_t width, uint32_t height, PngColour colour, uint8_t depth,
              const std::vector<uint8_t>& palette = {});
    ~PngWriter();
    PngWriter(const PngWriter&) = delete;
    PngWriter& operator=(const PngWriter&) = delete;

    // A row's bytes as PNG lays them: 16-bit values big-endian, 1-bit pixels from the top bit
    size_t rowBytes() const { return n_; }
    void row(const uint8_t* bytes);
    // After the last row
    void finish();

private:
    void filtered(const uint8_t* bytes);
    void take(const uint8_t* p, size_t n);
    void feed(bool last);

    ChunkSink& out_;
    size_t n_, pixel_; // a row's bytes; the bytes between a byte and the pixel before's
    bool filter_;
    zng_stream z_;
    // Each filter's row, its type first; and the row above
    OpVector<uint8_t> lines_[5], above_;
    std::vector<uint8_t> block_, room_, pending_;
};

} // namespace bineye::image
