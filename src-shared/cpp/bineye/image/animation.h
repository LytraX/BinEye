#pragma once
// Pictures written as one animation: an APNG, a GIF or a WebP. Each picture after the first is
// stored as the smallest area in which it differs from the one before. Its rows are read from the
// store as they're needed, so that a list larger than the memory can be written.
//
// An APNG's or a WebP's frame takes the place of what's in its area, alpha and the colours under it
// too, or is laid over it, with clear pixels where nothing changed. Which file is smaller can't be
// told from how much changed: single pixels spread over a picture cost more than what lies between
// them. So both are written, and the smaller one is kept.
#include "core/chunk_sink.h"
#include "core/op_memory.h"
#include "core/rope.h"
#include "image/picture.h"
#include "image/pixels.h"

#include <algorithm>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <vector>

namespace bineye::image {

struct Area {
    uint32_t x = 0, y = 0, width = 0, height = 0;
    bool empty() const { return !width; }
    // As small as it can be with these pixels of row `at` in it as well
    void add(uint32_t at, uint32_t from, uint32_t count);
    void add(const Area& other);
};

// In what a picture differs from the one before
struct Change {
    Area area;
    uint64_t pixels = 0;
    bool opaque = true; // every pixel that changed is
    // Row y of both, RGBA when a pixel has 4 or 8 bytes
    void add(uint32_t y, const uint8_t* before, const uint8_t* now, uint32_t width, size_t pixel);
    // Whether the frame can be laid over the last one, and has a pixel that's then clear. One that
    // changed and isn't opaque would mix with what's there
    bool canLieOver() const { return opaque && pixels < uint64_t{area.width} * area.height; }
};

// Of a row's pixels, 0 for each that is the same as before, and the others as they are now
void clearUnchanged(const uint8_t* before, const uint8_t* now, uint8_t* to, uint32_t width,
                    size_t pixel);

// A frame's data, written both ways into the store
class Tries {
public:
    struct Kept {
        Rope data;
        bool over = false;
    };
    explicit Tries(Store& store) : store_(store) {}
    void begin();
    ChunkSink& sink(bool over) { return *sinks_[over]; }
    // The smaller one, and of two as large the one that replaces. `both`: there are two
    Kept keep(bool both);

private:
    Store& store_;
    std::optional<ChunkSink> sinks_[2];
};

// Every byte, in the pieces it lies in
void eachPiece(const Rope& data, const std::function<void(const uint8_t*, size_t)>& take);

// What all the pictures have in common. add() throws Fault for one of another size
class Survey {
public:
    void add(uint64_t index, const RowReader& picture);
    uint32_t width() const { return width_; }
    uint32_t height() const { return height_; }
    // The kind that holds every picture's pixels: grey or RGBA, with 16 bits when one of them has
    // them
    RowKind kind() const;
    bool oneBit() const { return oneBit_; }
    // Some pixel may be other than opaque
    bool alpha() const { return alpha_; }

private:
    uint32_t width_ = 0, height_ = 0;
    bool grey_ = true, oneBit_ = true, wide_ = false, alpha_ = false;
};

// A picture's rows as another kind that holds them (Survey::kind())
class RowsAs {
public:
    explicit RowsAs(RowKind kind) : kind_(kind) {}
    size_t pixel() const { return kindBytes(kind_); }
    void read(RowReader& from, uint32_t y, uint32_t x, uint32_t n, uint8_t* dst);

private:
    RowKind kind_;
    std::vector<uint8_t> narrow_;
};

// Throws Fault when the row has 16 bits a channel and they aren't those of an 8-bit value
void needEightBits(RowReader& picture, uint32_t y, uint64_t index, const char* format);

// Delays as whole ticks of `ms` milliseconds. What rounding takes from one it gives to the next,
// so that the animation lasts as long as it should
class Ticks {
public:
    explicit Ticks(uint32_t ms) : ms_(ms) {}
    uint32_t next(double delay);
    bool rounded() const { return rounded_; }

private:
    double ms_, sum_ = 0;
    uint64_t given_ = 0;
    bool rounded_ = false;
};

// The fraction of two 16-bit numbers nearest to so many milliseconds, at most 65,535 seconds
struct Fraction {
    uint16_t above = 0, below = 1;
};
Fraction secondsOf(double ms);

struct AnimationSource {
    uint64_t count = 0;
    std::function<Rope(uint64_t)> picture;
    std::function<double(uint64_t)> delay; // in milliseconds, 0 or more
    uint32_t plays = 0;                    // 0: for ever
    // Called in work that takes long and can't be left between two pieces: throws to end it
    std::function<void()> tick;
    std::function<uint64_t()> memory; // what may still be taken
    // The next piece is one long call
    std::function<void()> longPiece;
};

class AnimationWriter {
public:
    virtual ~AnimationWriter() = default;
    // Does the next piece of the work, about a row, and gives its size in bytes. Throws Fault
    virtual uint64_t piece() = 0;
    bool done() const { return done_; }
    // How much is done, in pictures
    virtual uint64_t progress() const { return index_; }
    // Not every delay could be kept as it was
    virtual bool rounded() const { return false; }

protected:
    explicit AnimationWriter(const AnimationSource& source) : source_(source) {}
    std::unique_ptr<RowReader> open(uint64_t index) const {
        return std::make_unique<RowReader>(source_.picture(index));
    }
    const AnimationSource& source_;
    uint64_t index_ = 0; // the picture that's written
    bool done_ = false;
};

enum class AnimationKind : uint8_t { Apng, Gif, Webp };
// The longest delay a format holds, in milliseconds, and the longest side
double mostDelay(AnimationKind kind);
uint32_t mostSide(AnimationKind kind);

std::unique_ptr<AnimationWriter> writeApng(const AnimationSource& source, const Survey& survey,
                                           Store& store, ChunkSink& out);
// `reduce`: a picture with more colours than a frame holds gets the nearest of a few, and a pixel
// shows or not by its alpha; else both are a Fault
std::unique_ptr<AnimationWriter> writeGif(const AnimationSource& source, const Survey& survey,
                                          ChunkSink& out, bool reduce);

std::unique_ptr<AnimationWriter> writeWebp(const AnimationSource& source, const Survey& survey,
                                           Store& store, ChunkSink& out);

} // namespace bineye::image
