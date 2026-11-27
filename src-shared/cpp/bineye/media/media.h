#pragma once
// Parse media (task 145; ENGINE.md, "Parse media"): a file's structure and metadata into a record,
// read through the input's random access, from the formats' public specifications. Images (task
// 145: JPEG, PNG, GIF, WebP, TIFF and the raws built on it, BMP, HEIC and AVIF) and audio (task
// 157: MP3, FLAC, Ogg, WAV and RF64, AIFF and AIFF-C, M4A) and video (task 158: MP4, MOV and 3GP,
// Matroska and WebM, AVI with OpenDML, FLV; task 161: ASF, WMV and WMA) in the same record.
//
// - **Only the structure is read**, at offsets: never a pixel or a sample, never a payload it
//   doesn't need (an IDAT, a strip, a scan, an image item's data, an mdat, a WAV's data, an MP3's
//   frames past their 4-byte headers, a Matroska Cluster, an AVI's movi, FLV's tags after the
//   first ones). touched() counts every byte read.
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

namespace bineye::text {
struct Encoding;
}

namespace bineye::media {

enum class Format : uint8_t {
    Jpeg,
    Png,
    Gif,
    Webp,
    Tiff,
    Bmp,
    Heif,
    Mp3,
    Flac,
    Ogg,
    Wav,
    Aiff,
    M4a,
    // Task 158
    Mp4, // MP4, MOV, 3GP and 3G2: one reader, Detect's word says which
    Matroska,
    Avi,
    Flv,
    // Task 161
    Asf // ASF, WMV and WMA: one reader, the streams say which
};

// What Detect found: a format and its word ("jpeg", "png", "gif", "webp", "tiff", "bmp", "heic",
// "avif", "heif", "mp3", "flac", "ogg", "wav", "aiff", "m4a", "mp4", "mov", "3gp", "3g2", "mkv",
// "webm", "avi", "flv", "asf", "wmv", "wma"), or nothing
struct Detected {
    bool found = false;
    Format format = Format::Jpeg;
    std::string word;
};

// The fixed signatures only (ENGINE.md's table): never an extension, never a guess. Reads at most
// the first 4 KiB (an ftyp's brands), an ID3v2 tag's header and the bytes after it, two MPEG audio
// frame headers, for an ftyp of an MP4 brand the top-level boxes' headers to moov and its tracks'
// handlers (an M4A has audio tracks only), for a QuickTime file without ftyp the top-level boxes'
// headers to moov, and for EBML the header's elements to its DocType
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
    // Task 159: the *Text encoding* chosen for text the specifications define as ISO-8859-1 or
    // ASCII and real files store in a local code page (ID3v1, ID3v2's encoding 0, RIFF INFO,
    // bext, AIFF's text chunks, QuickTime's text with a Mac language code); nullptr: as the
    // specifications say
    const text::Encoding* textEncoding = nullptr;
};

// An embedded picture: a range of the input, or (`decoded`) the bytes decoded from that range (an
// unsynchronised or compressed ID3 frame, a base64 Vorbis comment, an Ogg packet over pages)
struct Picture {
    uint64_t offset = 0, size = 0;
    bool decoded = false;
    std::string bytes;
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
