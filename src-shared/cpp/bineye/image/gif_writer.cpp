#include "image/gif_writer.h"

#include <algorithm>
#include <bit>

namespace bineye::image {
namespace {

// The bits of an index: a palette has 2, 4, 8 ... 256 colours in the file
uint32_t bitsOf(size_t colours) {
    return std::max<uint32_t>(1, static_cast<uint32_t>(std::bit_width(colours - 1)));
}

} // namespace

GifWriter::GifWriter(ChunkSink& out, uint16_t width, uint16_t height, const GifPalette* shared,
                     uint32_t plays)
    : out_(out) {
    constexpr uint8_t kSignature[] = {'G', 'I', 'F', '8', '9', 'a'};
    out_.write(kSignature, sizeof kSignature);
    word(width);
    word(height);
    if (shared) {
        sharedClear_ = shared->clear;
        sharedBits_ = bitsOf(shared->colours());
    }
    byte(static_cast<uint8_t>(shared ? 0xF0 | (sharedBits_ - 1) : 0x70));
    byte(0); // the background's index, which viewers leave out
    byte(0);
    if (shared) colours(*shared);
    if (plays == 1) return;
    // The block says how often it plays again, and 0 is for ever
    constexpr uint8_t kLoop[] = {0x21, 0xFF, 11,  'N', 'E', 'T', 'S', 'C',
                                 'A',  'P',  'E', '2', '.', '0', 3,   1};
    out_.write(kLoop, sizeof kLoop);
    word(plays ? plays - 1 : 0);
    byte(0);
}

void GifWriter::byte(uint8_t v) {
    out_.put(v);
}
void GifWriter::word(uint32_t v) {
    byte(static_cast<uint8_t>(v));
    byte(static_cast<uint8_t>(v >> 8));
}

void GifWriter::colours(const GifPalette& palette) {
    out_.write(palette.rgb.data(), palette.rgb.size());
    for (size_t n = palette.rgb.size(); n < size_t{3} << bitsOf(palette.colours()); ++n) byte(0);
}

void GifWriter::frame(const GifFrame& f, const GifPalette* own) {
    const int clear = own ? own->clear : sharedClear_;
    const uint32_t bits = own ? bitsOf(own->colours()) : sharedBits_;
    constexpr uint8_t kControl[] = {0x21, 0xF9, 4};
    out_.write(kControl, sizeof kControl);
    byte(static_cast<uint8_t>((f.clearsAfter ? 2 : 1) << 2 | (clear >= 0 ? 1 : 0)));
    word(f.delay);
    byte(static_cast<uint8_t>(std::max(clear, 0)));
    byte(0);
    byte(0x2C);
    for (const uint16_t v : {f.x, f.y, f.width, f.height}) word(v);
    byte(static_cast<uint8_t>(own ? 0x80 | (bits - 1) : 0));
    if (own) colours(*own);

    const uint32_t codeSize = std::max<uint32_t>(2, bits);
    byte(static_cast<uint8_t>(codeSize));
    roots_ = 1u << codeSize;
    first_ = codeSize + 1;
    width_ = first_;
    before_ = -1;
    bits_ = held_ = 0;
    fill_ = 0;
    code(roots_);
    restart();
}

void GifWriter::restart() {
    strings_.fill(UINT32_MAX);
    next_ = roots_ + 2;
    width_ = first_;
}

void GifWriter::code(uint32_t v) {
    bits_ |= v << held_;
    held_ += width_;
    for (; held_ >= 8; held_ -= 8, bits_ >>= 8) {
        block_[fill_++] = static_cast<uint8_t>(bits_);
        if (fill_ == block_.size()) block();
    }
}

void GifWriter::block() {
    if (!fill_) return;
    byte(static_cast<uint8_t>(fill_));
    out_.write(block_.data(), fill_);
    fill_ = 0;
}

// A string more. Who reads the codes learns of it one code later, so the codes get longer only
// once it has passed what they hold
void GifWriter::grow() {
    if (next_++ == 1u << width_ && width_ < 12) ++width_;
}

void GifWriter::pixels(const uint8_t* p, size_t n) {
    for (size_t i = 0; i < n; ++i) {
        const uint32_t index = p[i];
        if (before_ < 0) {
            before_ = static_cast<int>(index);
            continue;
        }
        const uint32_t both = static_cast<uint32_t>(before_) << 8 | index;
        uint32_t slot = (both * 2654435761u) >> 19;
        while (strings_[slot] != both && strings_[slot] != UINT32_MAX) slot = (slot + 1) % kSlots;
        if (strings_[slot] == both) {
            before_ = codes_[slot];
            continue;
        }
        code(static_cast<uint32_t>(before_));
        before_ = static_cast<int>(index);
        strings_[slot] = both;
        codes_[slot] = static_cast<uint16_t>(next_);
        grow();
        if (next_ == kCodes) {
            code(roots_);
            restart();
        }
    }
}

void GifWriter::endFrame() {
    code(static_cast<uint32_t>(before_));
    grow();
    code(roots_ + 1);
    if (held_) {
        block_[fill_++] = static_cast<uint8_t>(bits_);
        held_ = 0;
    }
    block();
    byte(0);
}

void GifWriter::finish() {
    byte(0x3B);
    out_.flush();
}

} // namespace bineye::image
