#pragma once
// A PNG (ISO/IEC 15948) of any kind, a row at a time: greyscale, truecolour, indexed with its
// palette, truecolour with alpha. Only what the pixels need is written (IHDR, PLTE, tRNS, IDAT,
// IEND), so the same picture gives the same bytes on every machine: no time, gamma, text or
// physical size. The image data is one zlib stream from zlib-ng at a fixed level, fed in blocks of
// a fixed size with a fixed output room. An animation has such a stream for each frame.
#include "core/chunk_sink.h"
#include "core/op_memory.h"
#include "image/pixels.h"

#include <zlib-ng.h>

#include <cstdint>
#include <functional>
#include <optional>
#include <vector>

namespace bineye::image {

// IHDR's colour types
enum class PngColour : uint8_t { Grey = 0, Rgb = 2, Palette = 3, Rgba = 6 };

// How a RowReader's rows are written: as which colour type, and as which bytes
class PngLayout {
public:
    PngLayout() = default;
    // `oneBit`: Grey8 rows that hold only 0 and 255. `alpha`: a pixel can be other than opaque
    PngLayout(RowKind kind, bool oneBit, bool alpha);
    PngColour colour() const { return colour_; }
    uint8_t depth() const { return depth_; }
    // `n` bytes of a row, in their place
    void arrange(uint8_t* line, size_t n) const;

private:
    PngColour colour_ = PngColour::Grey;
    uint8_t depth_ = 8;
};

// A frame: its place in the picture, and how long it's shown, as a fraction of a second. It stays.
// It replaces what's there, alpha too, or is laid over it
struct PngFrame {
    uint32_t x = 0, y = 0, width = 0, height = 0;
    uint16_t delay = 0, delayOf = 1;
    bool over = false;
};

// Rows of pixels as PNG's image data: filtered, and one zlib stream
class PngPacker {
public:
    using Out = std::function<void(const uint8_t*, size_t)>;
    // Throws std::bad_alloc when zlib-ng can't get its memory
    PngPacker(PngColour colour, uint8_t depth, Out out);
    ~PngPacker();
    PngPacker(const PngPacker&) = delete;
    PngPacker& operator=(const PngPacker&) = delete;

    // Before the first row of a picture so wide
    void begin(uint32_t width);
    // A row's bytes as PNG lays them: 16-bit values big-endian, 1-bit pixels from the top bit
    void row(const uint8_t* bytes);
    // After the last row
    void end();

private:
    void filtered(const uint8_t* bytes);
    void take(const uint8_t* p, size_t n);
    void feed(bool last);

    Out out_;
    uint32_t bits_;            // a pixel's
    size_t n_ = 0, pixel_ = 1; // a row's bytes; the bytes between a byte and the pixel before's
    bool filter_;
    zng_stream z_;
    // Each filter's row, its type first; and the row above
    OpVector<uint8_t> lines_[5], above_;
    std::vector<uint8_t> block_, room_;
};

// The file around the image data
class PngChunks {
public:
    struct Animation {
        uint32_t frames = 0, plays = 0; // 0 plays: for ever
    };
    // `depth`: bits a channel (1, 8 or 16). `palette`: R, G, B, A for each colour, 1 to 256 of
    // them, for PngColour::Palette; its alphas are written when one isn't 255. With an
    // `animation`, frame() comes before each frame's data
    PngChunks(ChunkSink& out, uint32_t width, uint32_t height, PngColour colour, uint8_t depth,
              const std::vector<uint8_t>& palette = {},
              const std::optional<Animation>& animation = std::nullopt);
    // The first frame is the whole picture: it's also what a reader of still ones shows
    void frame(const PngFrame& f);
    // Some of the image data, in pieces of any size
    void data(const uint8_t* p, size_t n);
    void finish();

private:
    void endData();
    void dataChunk(const uint8_t* p, size_t n);

    ChunkSink& out_;
    uint32_t frames_ = 0;  // begun
    uint32_t counter_ = 0; // of the chunks fcTL and fdAT, which are numbered together
    std::vector<uint8_t> pending_;
};

// A still picture
class PngWriter {
public:
    PngWriter(ChunkSink& out, uint32_t width, uint32_t height, PngColour colour, uint8_t depth,
              const std::vector<uint8_t>& palette = {});
    void row(const uint8_t* bytes) { rows_.row(bytes); }
    // After the last row
    void finish();

private:
    PngChunks file_;
    PngPacker rows_;
};

} // namespace bineye::image
