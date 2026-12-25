#pragma once
// Reads a PNG (ISO/IEC 15948, W3C's third edition, with its animations): PngFile goes over the
// chunks and says what pictures the file has; PngRows gives one picture's rows from its image
// data, some at a time. No pixel is guessed: what's damaged is a PngFault that says where, and how
// many whole rows come before it.
#include "core/op_memory.h"
#include "core/rope.h"
#include "image/pixels.h"
#include "media/png_chunks.h"

#include <zlib-ng.h>

#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace bineye::image {

// Why a PNG can't be read. `id` names the op's error
struct PngFault {
    const char* id = nullptr;
    std::vector<std::pair<std::string, std::string>> values;
};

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

// One picture of the file: its rectangle on the canvas and where its data chunks are
struct PngPicture {
    uint32_t x = 0, y = 0, width = 0, height = 0;
    uint16_t delay = 0, delayOf = 0; // a fraction of a second, as the file has it
    uint8_t dispose = 0, blend = 0;
    uint64_t from = 0, to = 0; // from its first data chunk to where they end (from == to: none)
};
enum PngDispose : uint8_t { kDisposeNone, kDisposeBackground, kDisposePrevious };
enum PngBlend : uint8_t { kBlendSource, kBlendOver };

class PngFile {
public:
    // `keep`: what's damaged ends the walk, and what comes before it is there to read
    PngFile(const Rope& file, bool keep) : in_(file), keep_(keep) {}

    // Goes over about `chunks` chunks; true once done. Throws PngFault
    bool walk(size_t chunks);
    uint64_t at() const { return at_; }

    const PngHeader& header() const { return header_; }
    // An indexed picture's colours, R, G, B, A each
    const std::vector<uint8_t>& palette() const { return palette_; }
    // The colour that's transparent, in a picture without alpha
    const std::optional<std::vector<uint16_t>>& clear() const { return clear_; }
    // The animation's frames in their order; empty for a still picture
    const std::vector<PngPicture, OpAllocator<PngPicture>>& frames() const { return frames_; }
    // The picture itself, when no frame of the animation is it
    const std::optional<PngPicture>& still() const { return still_; }
    uint32_t plays() const { return plays_; } // 0: without end

    // The file isn't whole. Its pictures may be
    const std::optional<PngFault>& damage() const { return damage_; }
    // Where the data ends, when it ends inside a picture's data or right after it
    bool endsIn(const PngPicture& p) const { return cut_ && p.from != p.to && p.to >= at_; }
    // What's said and not applied
    struct Said {
        std::string profile, gamma, hdr;
        int orientation = 0;
        std::string unused;    // a chunk that doesn't belong here
        uint64_t afterEnd = 0; // the bytes after the file's end
    };
    const Said& said() const { return said_; }

    // What a walk that's done found, for a later one over the same bytes to go on from: the
    // chunks lie all over the file, and finding them reads some of every part of it. The bytes are
    // this build's own, never written to a file. Empty: it can't be gone on from
    std::vector<uint8_t> found() const;
    void restore(const std::vector<uint8_t>& found);

private:
    template <class A>
    void fields(A&& a);
    void chunk(const media::PngChunk& c);
    void ihdr(const media::PngChunk& c, const std::string& body);
    void frame(const media::PngChunk& c, const std::string& body);
    void sequence(const media::PngChunk& c, uint32_t number);
    void data(const media::PngChunk& c, bool still);
    void stop(PngFault f);
    void finish();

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
    std::vector<PngPicture, OpAllocator<PngPicture>> frames_;
    std::optional<PngPicture> still_;
    std::optional<PngFault> damage_;
    Said said_;
};

// Some pixels of a row, unfiltered, as the file has them: every pixel of it, or those of one pass
struct PngRun {
    const uint8_t* bytes;
    uint32_t y, x, step, count; // pixel k is at x + k * step
};

class PngRows {
public:
    PngRows(const Rope& file, const PngHeader& header, const PngPicture& picture);
    ~PngRows();
    PngRows(const PngRows&) = delete;
    PngRows& operator=(const PngRows&) = delete;

    // Inflates about `bytes` and gives `take` each run it completes: take(run) returns -1, or the
    // index the palette doesn't have. True at the end, or at a fault
    template <class Take>
    bool step(uint64_t bytes, Take&& take) {
        for (uint64_t done = 0; !over_ && done < bytes;) {
            done += inflate();
            if (over_) break;
            while (const uint8_t* line = nextLine()) {
                if (fault_) break;
                const int64_t wrong = take(run(line));
                if (wrong >= 0) badIndex(static_cast<uint32_t>(wrong));
                if (fault_) break;
                ++row_;
                skipEmpty();
            }
            if (fault_) settle();
        }
        return over_;
    }

    const std::optional<PngFault>& fault() const { return fault_; }
    // The rows from the top that are whole, and that nothing damaged comes before
    uint32_t wholeRows() const;
    bool complete() const { return pass_ >= passes(); }
    // What follows the last row: inflated bytes, and bytes after the stream
    uint64_t extra() const { return extra_; }
    // How far in the file it has read
    uint64_t at() const { return at_; }

private:
    struct Place {
        uint8_t pass;
        uint32_t row;
    };
    uint8_t passes() const { return header_.interlaced ? 7 : 1; }
    uint32_t passWidth(uint8_t pass) const;
    uint32_t passHeight(uint8_t pass) const;
    void skipEmpty();
    PngRun run(const uint8_t* line) const;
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
    PngPicture picture_;
    zng_stream z_;
    bool over_ = false, ended_ = false, damaged_ = false, wrongSum_ = false;
    std::optional<PngFault> fault_;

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

// A file's pixels as an image has them
class PngPixels {
public:
    PngPixels(const PngFile& file, bool drawn);
    PixelFormat format() const { return format_; }
    size_t bytes() const { return bytes_; } // a pixel's
    // The run's pixels one after another into `out`: -1, or an index the palette doesn't have
    int64_t convert(const PngRun& run, uint8_t* out) const;

private:
    const PngFile& file_;
    PixelFormat format_;
    size_t bytes_;
    bool drawn_;
};

} // namespace bineye::image
