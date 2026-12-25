#pragma once
// The `image` value (ENGINE.md, "The image value"): pixels as they lie in memory, and 64 bytes at
// the end that say how. Laid out as a list and a record are, so any part of it is read through an
// ordinary window:
//
//   [ the pixels, row after row ][ the palette, when there is one ][ the trailer: 64 bytes ]
//
// The trailer (little-endian):
//   0..3   "BMI1"                    4..5   the layout's version (1)
//   6      the pixel format          7      flags
//   8..11  width                     12..15 height
//   16..23 bytes a row               24..31 the first stored row's offset
//   32..39 the palette's offset      40..43 the palette's colours, 4 bytes each: R, G, B, A
//   44..47 0                         48..55 bytes after the last row that were left out
//   56..63 0
//
// A reader refuses a version, a format or a flag it doesn't know, and sizes that don't fit the
// bytes (imageInvalid): every offset below is checked once, here. RowReader is the one place that
// knows what a pixel format's bytes mean; everything else asks it for rows.
#include "core/rope.h"

#include <cstdint>
#include <optional>
#include <vector>

namespace bineye::image {

inline constexpr size_t kTrailer = 64;
inline constexpr uint16_t kVersion = 1;
// The most pixels a picture has: 100 megapixels
inline constexpr uint64_t kMaxPixels = 100'000'000;
inline constexpr uint32_t kMaxColours = 256;

// How a pixel lies. The numbers are the trailer's: one is never used again for something else.
// A name gives the order of the bytes; the 16-bit words are little-endian unless they say Be.
enum class PixelFormat : uint8_t {
    Grey8 = 1,
    Grey16 = 2,
    Grey16Be = 3,
    Rgba8 = 4,
    Rgba16 = 5, // four words
    Index8 = 6, // into the palette
    Bgra8 = 7,
    Rgb8 = 8,
    Bgr8 = 9,
    Rgb565 = 10, // a word: red in the top 5 bits, blue in the low 5
    Rgb555 = 11, // a word: the top bit unused, then red, green, blue
    Grey1 = 12,  // the leftmost pixel in the top bit; 0 black, 1 white
};

enum Flag : uint8_t {
    kBottomUp = 1, // the first stored row is the picture's last
    kOpaque = 2,   // the fourth channel isn't alpha: every pixel is opaque
    kClear = 4,    // no pixel shows: Fit says it of the picture it was made from
};

struct Info {
    uint32_t width = 0, height = 0;
    PixelFormat format = PixelFormat::Rgba8;
    uint8_t flags = 0;
    uint64_t rowBytes = 0;
    uint64_t pixels = 0; // the first stored row's offset
    uint64_t palette = 0;
    uint32_t colours = 0;
    uint64_t leftOut = 0;
};

// What RowReader gives for a format: Grey and RGBA at 8 or 16 bits a channel (16-bit values
// little-endian), or indexes with a palette
enum class RowKind : uint8_t { Grey8, Grey16, Rgba8, Rgba16, Index8 };

RowKind rowKind(PixelFormat f);
size_t kindBytes(RowKind k); // a pixel's bytes in a row of this kind
// Whether a pixel can be anything but opaque (an Index picture's palette aside)
bool hasAlpha(const Info& i);
// The bytes a row's pixels take, without padding after them
uint64_t packedRow(PixelFormat f, uint32_t width);

// A value's facts from its trailer; nullopt when it isn't an image this build reads
std::optional<Info> readInfo(const Rope& v);
// The trailer's 64 bytes for these facts
void writeTrailer(uint8_t* t, const Info& info);
// The bytes the rows take in the value from `pixels` on: every row at its full length, the last one
// without the padding when the value ends before it
uint64_t rowsLength(const Info& info, uint64_t valueSize);

// Reads a picture's rows, the top one first whatever way they lie
class RowReader {
public:
    // Throws InputError(imageInvalid) on a value that isn't an image
    explicit RowReader(const Rope& v);
    const Info& info() const { return info_; }
    RowKind kind() const { return kind_; }
    // Four bytes a colour: R, G, B, A
    const std::vector<uint8_t>& palette() const { return palette_; }

    // Pixels [x, x + n) of row y, as kind() says: n * kindBytes(kind()) bytes into dst. An index
    // the palette doesn't have is InputError(imageIndex)
    void row(uint32_t y, uint32_t x, uint32_t n, uint8_t* dst);
    // The same pixels as RGBA, 8 bits a channel, whatever the format: 16 bits as the nearest of 8,
    // an index as its colour
    void rgba8(uint32_t y, uint32_t x, uint32_t n, uint8_t* dst);
    // Whether a channel has 16 bits
    bool wide() const { return kind_ == RowKind::Grey16 || kind_ == RowKind::Rgba16; }
    // The same pixels as RGBA that loses nothing: 16 bits a channel when the picture is wide(),
    // else 8
    void rgba(uint32_t y, uint32_t x, uint32_t n, uint8_t* dst);
    // Whether row y has a pixel whose alpha isn't 0, asked of the stored values: 16 bits of it, or
    // a mean of several, can round to 0
    bool shows(uint32_t y);

private:
    const uint8_t* stored(uint64_t offset, size_t n);
    Rope v_;
    Info info_;
    RowKind kind_ = RowKind::Rgba8;
    std::vector<uint8_t> palette_, scratch_, wide_;
    // The run read last, pinned: neighbouring rows cost no lookup each
    SpanPin span_;
};

} // namespace bineye::image
