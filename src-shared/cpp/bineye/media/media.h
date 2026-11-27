#pragma once
// Parse media (task 145; ENGINE.md, "Parse media"): a file's structure and metadata into a record,
// read through the input's random access, from the formats' public specifications. Images now
// (JPEG, PNG, GIF, WebP, TIFF and the raws built on it, BMP, HEIC and AVIF); audio and video
// extend the same record (tasks to come).
//
// - **Only the structure is read**, at offsets: never a pixel, never a payload it doesn't need
//   (an IDAT, a strip, a scan, an image item's data). touched() counts every byte read.
// - **Nothing is guessed:** a value the file doesn't state is absent; a damaged part is a warning
//   in the record, with its offset, and what was read before it stays. Only a header that can't be
//   read fails (MediaError).
// - **Bounded:** every offset is checked against the input before it's read, every count against
//   maxEntries (LimitReached), the nesting of IFDs and boxes against fixed depths, and text against
//   fixed lengths (cut, with a warning): a hostile file can't make it read past its own size, loop,
//   or allocate past a fixed bound.
#include "core/rope.h"
#include "record/tree_record.h"

#include <cstdint>
#include <exception>
#include <functional>
#include <string>
#include <utility>
#include <vector>

namespace bineye::media {

enum class Format : uint8_t { Jpeg, Png, Gif, Webp, Tiff, Bmp, Heif };

// What Detect found: a format and its word ("jpeg", "png", "gif", "webp", "tiff", "bmp", "heic",
// "avif", "heif"), or nothing
struct Detected {
    bool found = false;
    Format format = Format::Jpeg;
    std::string word;
};

// The fixed signatures only (ENGINE.md's table): never an extension, never a guess. Reads at most
// the first 4 KiB (an ftyp's brands)
Detected detect(const Rope& in);
// The format a Format parameter names, as its word for errors ("JPEG", "PNG", "HEIC or AVIF")
const char* formatTitle(Format f);
// Up to the first 8 bytes as hex, "FF D8 FF E0"
std::string headHex(const Rope& in);

// A header that can't be read: the op's error `why`, with its values
struct MediaError : std::exception {
    MediaError(std::string why, std::vector<std::pair<std::string, std::string>> values = {})
        : why(std::move(why)), values(std::move(values)) {}
    const char* what() const noexcept override { return "media"; }
    std::string why;
    std::vector<std::pair<std::string, std::string>> values;
};

// More entries (IFD entries, segments, chunks, blocks, boxes) than Most entries
struct LimitReached : std::exception {
    explicit LimitReached(uint64_t limit) : limit(limit) {}
    const char* what() const noexcept override { return "media limit"; }
    uint64_t limit;
};

struct Options {
    uint64_t maxEntries = 1000000;
    // Called every few hundred entries: the op's cancel check (it throws)
    std::function<void()> checkCancel;
};

// An embedded picture: a range of the input
struct Picture {
    uint64_t offset = 0, size = 0;
};

struct Result {
    std::string format; // the word, as detect() gives it
    std::vector<Picture> pictures;
    uint64_t touched = 0; // bytes read from the input
};

// Reads `in` as `format` into a record whose root object is the whole input. Throws MediaError
// when the header can't be read, LimitReached past maxEntries; the record is finished into `out`
Result parse(Format format, const Rope& in, Store& store, uint64_t budget, ChunkSink& out,
             const Options& o);

} // namespace bineye::media
