#pragma once
// A picture file as Decode image reads it, whatever its kind: PictureFile finds what pictures it
// has and where; PictureRows gives one picture's pixels, some at a time. No pixel is guessed:
// what's damaged is a Fault that says where, and the rows that are whole can still be read.
#include "core/op_memory.h"
#include "core/rope.h"
#include "image/pixels.h"

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace bineye::image {

// Why a file can't be read. `id` names the op's error
struct Fault {
    const char* id = nullptr;
    std::vector<std::pair<std::string, std::string>> values;
};
std::string numberText(uint64_t v);
std::string offsetText(uint64_t v); // "0x1A2F"
// Refused before anything is allocated for it
void checkSize(uint64_t width, uint64_t height);

// A number in the first directory of a TIFF block (an Exif one, MPF's index), one SHORT or LONG
std::optional<uint32_t> tiffValue(const std::string& block, uint16_t tag);
// How the picture is to be turned; 0 when the block doesn't say
int exifOrientation(const std::string& block);
// What an ICC profile is called, as short as a PNG says it; empty when there's none
std::string profileName(const std::string& icc);
// The pictures after the first that MPF's index names (CIPA DC-007): from where to where in the
// file, the index lying at `at`
using Range = std::pair<uint64_t, uint64_t>;
std::vector<Range> mpfPictures(const std::string& index, uint64_t at);

enum Dispose : uint8_t { kDisposeNone, kDisposeBackground, kDisposePrevious, kDisposeUnknown };
enum Blend : uint8_t { kBlendSource, kBlendOver };

// One picture of the file: its rectangle on the canvas and where its data is
struct Picture {
    uint32_t x = 0, y = 0, width = 0, height = 0;
    uint32_t delay = 0, delayOf = 0; // a fraction of a second; 0 parts mean 100
    uint8_t dispose = 0, blend = 0;
    bool interlaced = false;
    int16_t clear = -1;      // the index that's transparent
    bool ownPalette = false; // not the file's, where it has one for all
    uint16_t colours = 0;    // the palette's, and where that lies
    uint64_t palette = 0;
    uint64_t at = 0;           // what says all this
    uint64_t from = 0, to = 0; // from its first byte of data to its end (from == to: none)
};
using Pictures = std::vector<Picture, OpAllocator<Picture>>;

// What's said and not applied
struct Said {
    std::string profile, gamma, hdr;
    int orientation = 0;
    std::string unused;    // a chunk that doesn't belong here
    uint64_t afterEnd = 0; // the bytes after the file's end
    uint64_t skipped = 0;  // the pixels the file has no value for
    uint32_t pictures = 0; // the others in the file
    bool coarse = false;   // scans that would make it finer never came
    bool noEnd = false;    // every row came, and not the mark that ends the file
    bool emptyEnd = false; // the data ends in zeros, read as pixels though they may be none
    uint32_t spare = 0;    // which byte of a pixel nothing uses (from 1), if it isn't always 0
};

// Pixels of one row as the image has them, `step` apart: pixel k is at x + k * step
struct Run {
    uint8_t* pixels;
    uint32_t y, x, step, count;
};
class RunTaker {
public:
    virtual ~RunTaker() = default;
    virtual void take(const Run& run) = 0; // it may change them
};

class PictureRows {
public:
    virtual ~PictureRows() = default;
    // Reads about `bytes`; true at the end, or at a fault
    virtual bool step(uint64_t bytes, RunTaker& taker) = 0;
    virtual const std::optional<Fault>& fault() const = 0;
    // At a fault, the whole rows that are surely right: how many, and the topmost of them
    virtual uint32_t wholeRows() const = 0;
    virtual uint32_t firstRow() const { return 0; }
    // The bytes after the last row that weren't used
    virtual uint64_t extra() const = 0;
    // How far in the file it has read
    virtual uint64_t at() const = 0;
    // What only the pixels show
    virtual void say(Said&) const {}
};

class PictureFile {
public:
    virtual ~PictureFile() = default;

    // Goes over about `parts` of the file's parts; true once done. Throws Fault
    virtual bool walk(size_t parts) = 0;
    virtual uint32_t width() const = 0; // the canvas's, an animation's
    virtual uint32_t height() const = 0;
    // The animation's frames in their order; empty for a still picture
    virtual const Pictures& frames() const = 0;
    // The picture itself, when no frame of the animation is it
    virtual const std::optional<Picture>& still() const = 0;
    // The file isn't whole. Its pictures may be
    virtual const std::optional<Fault>& damage() const = 0;
    // The file ends inside this picture's data or right after it
    virtual bool endsIn(const Picture&) const { return false; }
    virtual const Said& said() const = 0;

    // What a walk that's done found, for a later one over the same bytes to go on from: the
    // frames lie all over the file, and finding them reads some of every part of it. The bytes are
    // this build's own, never written to a file. Empty: it can't be gone on from
    virtual std::vector<uint8_t> found() const { return {}; }
    virtual void restore(const std::vector<uint8_t>&) {}

    // A picture's colours, R, G, B, A each; empty when it isn't indexed
    virtual std::vector<uint8_t> palette(const Picture& p) const = 0;
    // What rows() gives: `drawn` pixels have an alpha of their own, to go over others
    virtual PixelFormat format(const Picture& p, bool drawn) const = 0;
    // None of its pixels can be other than opaque
    virtual bool opaque(const Picture& p) const = 0;
    // Its rows come from the top one down, each whole
    virtual bool inOrder(const Picture& p) const = 0;
    // The memory its rows are read with, without a row that's made
    virtual uint64_t rowMemory(const Picture& p) const = 0;
    // Throws Fault when nothing of the picture can be read
    virtual std::unique_ptr<PictureRows> rows(const Picture& p, bool drawn) const = 0;
};

// The reader of a file by its signature; null when it's none of the kinds there are. `keep`: what's
// damaged ends the walk, and what comes before it is there to read
std::unique_ptr<PictureFile> openPicture(const Rope& file, bool keep);
std::unique_ptr<PictureFile> openPng(const Rope& file, bool keep);
std::unique_ptr<PictureFile> openGif(const Rope& file, bool keep);
std::unique_ptr<PictureFile> openBmp(const Rope& file, bool keep);
std::unique_ptr<PictureFile> openJpeg(const Rope& file, bool keep);
std::unique_ptr<PictureFile> openWebp(const Rope& file);

} // namespace bineye::image
