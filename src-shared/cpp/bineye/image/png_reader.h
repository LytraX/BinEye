#pragma once
// Reads a PNG (ISO/IEC 15948, W3C's third edition, with its animations): PngFile goes over the
// chunks, PngRows inflates one picture's data and undoes its filters.
#include "core/op_memory.h"
#include "core/rope.h"
#include "image/picture.h"
#include "media/png_chunks.h"

#include <zlib-ng.h>

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace bineye::image {

struct PngHeader {
    uint32_t width = 0, height = 0;
    uint8_t depth = 0, colour = 0;
    bool interlaced = false;
    // Samples a pixel, bits a pixel
    uint32_t channels() const { return colour == 2 ? 3 : colour == 4 ? 2 : colour == 6 ? 4 : 1; }
    uint32_t bits() const { return channels() * depth; }
    size_t rowBytes(uint32_t w) const {
        return static_cast<size_t>((uint64_t{w} * bits() + 7) / 8);
    }
};

class PngFile final : public PictureFile {
public:
    // `keep`: what's damaged ends the walk, and what comes before it is there to read
    PngFile(const Rope& file, bool keep) : file_(file), in_(file), keep_(keep) {}

    bool walk(size_t chunks) override;
    uint32_t width() const override { return header_.width; }
    uint32_t height() const override { return header_.height; }
    const PngHeader& header() const { return header_; }
    // An indexed picture's colours, R, G, B, A each
    const std::vector<uint8_t>& colours() const { return palette_; }
    // The colour that's transparent, in a picture without alpha
    const std::optional<std::vector<uint16_t>>& clear() const { return clear_; }
    const Pictures& frames() const override { return frames_; }
    const std::optional<Picture>& still() const override { return still_; }
    uint32_t plays() const { return plays_; } // 0: without end

    const std::optional<Fault>& damage() const override { return damage_; }
    bool endsIn(const Picture& p) const override { return cut_ && p.from != p.to && p.to >= at_; }
    const Said& said() const override { return said_; }
    std::vector<uint8_t> found() const override;
    void restore(const std::vector<uint8_t>& found) override;

    std::vector<uint8_t> palette(const Picture&) const override { return palette_; }
    PixelFormat format(const Picture&, bool drawn) const override;
    bool opaque(const Picture&) const override;
    bool inOrder(const Picture&) const override { return !header_.interlaced; }
    uint64_t rowMemory(const Picture&) const override;
    std::unique_ptr<PictureRows> rows(const Picture& p, bool drawn) const override;

private:
    template <class A>
    void fields(A&& a);
    void chunk(const media::PngChunk& c);
    void ihdr(const media::PngChunk& c, const std::string& body);
    void frame(const media::PngChunk& c, const std::string& body);
    void sequence(const media::PngChunk& c, uint32_t number);
    void data(const media::PngChunk& c, bool still);
    void stop(Fault f);
    void finish();

    const Rope& file_;
    media::Bytes in_;
    bool keep_;
    uint64_t at_ = 8;
    bool done_ = false, cut_ = false;
    bool sawHeader_ = false, sawPalette_ = false, sawData_ = false, dataOver_ = false,
         sawClear_ = false, srgb_ = false;
    bool animated_ = false, stillIsFrame_ = false;
    uint32_t saidFrames_ = 0, plays_ = 0, sequence_ = 0;
    PngHeader header_;
    std::vector<uint8_t> palette_;
    std::optional<std::vector<uint16_t>> clear_;
    Pictures frames_;
    std::optional<Picture> still_;
    std::optional<Fault> damage_;
    Said said_;
};

// Some pixels of a row, unfiltered, as the file has them: every pixel of it, or those of one pass
struct PngLine {
    const uint8_t* bytes;
    uint32_t y, x, step, count; // pixel k is at x + k * step
};

// A file's pixels as an image has them
class PngPixels {
public:
    PngPixels(const PngFile& file, bool drawn);
    size_t bytes() const { return bytes_; } // a pixel's
    // The run's pixels one after another into `out`: -1, or an index the palette doesn't have
    int64_t convert(const PngLine& run, uint8_t* out) const;

private:
    const PngFile& file_;
    size_t bytes_;
    bool drawn_;
};

class PngRows final : public PictureRows {
public:
    PngRows(const Rope& file, const PngFile& png, const Picture& picture, bool drawn);
    ~PngRows() override;
    PngRows(const PngRows&) = delete;
    PngRows& operator=(const PngRows&) = delete;

    bool step(uint64_t bytes, RunTaker& taker) override;
    const std::optional<Fault>& fault() const override { return fault_; }
    uint32_t wholeRows() const override;
    uint64_t extra() const override { return extra_; }
    uint64_t at() const override { return at_; }

private:
    struct Place {
        uint8_t pass;
        uint32_t row;
    };
    uint8_t passes() const { return header_.interlaced ? 7 : 1; }
    uint32_t passWidth(uint8_t pass) const;
    uint32_t passHeight(uint8_t pass) const;
    void skipEmpty();
    PngLine row(const uint8_t* line) const;
    bool complete() const { return pass_ >= passes(); }
    uint32_t pictureRow() const;

    uint64_t inflate();
    bool nextInput();
    void took(const uint8_t* p, size_t n);
    const uint8_t* nextLine();
    void unfilter(uint8_t type, uint8_t* line);
    void badIndex(uint32_t index);
    void rowFault(const char* id);
    void settle();
    bool checkChunk();
    void endOfData();
    bool isStill();

    media::Bytes in_;
    const Rope& file_;
    PngHeader header_;
    PngPixels pixels_;
    Picture picture_;
    OpVector<uint8_t> out_; // a run as the image has it
    zng_stream z_;
    bool over_ = false, ended_ = false, damaged_ = false, wrongSum_ = false;
    std::optional<Fault> fault_;

    // The chunk being read
    media::PngChunk chunk_;
    bool inChunk_ = false, cut_ = false;
    uint64_t next_, at_ = 0, stop_ = 0; // the next chunk, the next byte, the end of its data
    uint32_t crc_ = 0;
    // Where the rows were when it began, and where they're whole to once there's a fault
    Place sound_{0, 0}, whole_{0, 0};
    SpanPin span_;
    OpVector<uint8_t> across_; // a call's bytes that lie in two pieces

    // The rows under way: whole lines from start_ on, each its filter's byte first
    uint8_t pass_ = 0;
    uint32_t row_ = 0;
    size_t line_ = 0; // a line's bytes, without its filter's
    OpVector<uint8_t> room_, above_;
    const uint8_t* up_ = nullptr; // the line before, unfiltered
    size_t start_ = 0, fill_ = 0;
    uint64_t extra_ = 0;
};

} // namespace bineye::image
