#pragma once
// The compression formats (ENGINE.md, "Compression"): a streaming decoder and encoder
// for each, on zlib-ng (gzip, zlib, raw deflate), bzip2, liblzma (xz, the old .lzma) and zstd.
//
// Decoding, the same rules for every format:
// - No guessing: the format asked for is the one read. A stream that isn't it fails, and says
//   what the bytes are when their header proves it (identify()).
// - Concatenated streams are read whole where the format defines them (gzip members, bzip2
//   streams, xz streams with their padding, zstd frames with skippable frames skipped); zlib, raw
//   deflate and .lzma are one stream.
// - Bytes after the last stream fail, naming their offset and how many (counted to the end).
// - A truncated or damaged stream fails at the offset where the decoder found it.
// Encoding: the same bytes for the same input and parameters on every platform. The input goes to
// the library in blocks of kFeed bytes whatever pieces it arrives in, with room for all the
// output a block can make, so neither the pieces nor the output's room can change a block's
// boundaries; nothing depends on the machine or the time (gzip's MTIME 0 and OS 255, one thread).
#include "core/chunk_sink.h"

#include <cstdint>
#include <exception>
#include <memory>
#include <string>
#include <vector>

namespace bineye::compress {

enum class Format : uint8_t { Gzip, Zlib, RawDeflate, Bzip2, Xz, Lzma, Zstd };

// The format's name as an error names it ("gzip", "raw deflate", "xz", ".lzma", "zstd")
const char* formatName(Format f);

// What a decoder found wrong
struct Failure {
    enum class Why : uint8_t {
        Empty,     // no byte at all
        NotFormat, // the start isn't the format's header (`head`, and `other` when it's known)
        Truncated, // the input ended inside a stream, at `offset`
        Damaged,   // the decoder failed at `offset`
        BadCheck,  // a stream's `check` doesn't match its data (found at `offset`)
        Trailing,  // `count` bytes from `offset` after the last stream
        Window,    // a zstd frame asks for a `need`-byte window, past `max`
        Memory,    // an xz or .lzma stream needs `need` bytes of memory, past `max`
    };
    Why why = Why::Damaged;
    uint64_t offset = 0, count = 0, need = 0, max = 0;
    std::string head;  // the first bytes as hex, "1F 8B 08 00"
    std::string other; // the format the header proves, "zlib"
    std::string check; // "CRC-32", "ADLER-32", "ISIZE", "XXH64"
};

struct DecodeError : std::exception {
    explicit DecodeError(Failure f) : failure(std::move(f)) {}
    const char* what() const noexcept override { return "compressed data"; }
    Failure failure;
};

// Out of memory inside a library, with no kept result left to drop for it (core/op_memory.h): the
// op's LimitError
struct MemoryError : std::exception {
    MemoryError() = default;
    // What the settings need, when the library can say (xz's preset)
    explicit MemoryError(uint64_t need) : need(need) {}
    const char* what() const noexcept override { return "out of memory"; }
    uint64_t need = 0;
};

// The format whose header starts `p` (n bytes, up to 8), when the header proves one: "gzip",
// "zlib", "bzip2", "xz", "zstd", "ZIP", "7z"; "" when none does
std::string identify(const uint8_t* p, size_t n);
// Up to the first 8 bytes as hex, "1F 8B 08 00"
std::string headHex(const uint8_t* p, size_t n);

struct DecodeOptions {
    uint64_t zstdWindowMax = uint64_t{1} << 27; // 128 MiB: zstd's default without --long
    uint64_t lzmaMemoryMax = uint64_t{256} << 20;
};

class Decoder {
public:
    virtual ~Decoder() = default;
    struct Step {
        size_t in = 0;  // input taken
        size_t out = 0; // output written
    };
    // Takes input from [in, in + n) and writes output into [out, out + room). It returns when it
    // has taken all the input, or when the room is full; n may be 0, to give output it owes for
    // input already taken (pending()). Throws DecodeError.
    virtual Step decode(const uint8_t* in, size_t n, uint8_t* out, size_t room) = 0;
    // Whether the last decode filled its room: there may be output for input already taken
    virtual bool pending() const = 0;
    // The input has ended: throws DecodeError when a stream is unfinished, nothing was read, or
    // bytes came after the last stream
    virtual void finish() = 0;
};

std::unique_ptr<Decoder> makeDecoder(Format f, const DecodeOptions& o = {});

struct EncodeOptions {
    int level = 6;            // Deflate 0..9, zstd 1..19, xz and .lzma's preset 0..9
    bool extreme = false;     // xz and .lzma
    int check = 0;            // xz: 0 CRC64, 1 CRC32, 2 SHA-256, 3 none
    int blockSize = 9;        // bzip2: 1..9 (100k each)
    bool zstdChecksum = true; // zstd's XXH64 of the content
};

class Encoder {
public:
    virtual ~Encoder() = default;
    // Bytes in any pieces; the output goes to `out` (its budget applies)
    virtual void write(const uint8_t* in, size_t n, ChunkSink& out) = 0;
    virtual void finish(ChunkSink& out) = 0;
};

std::unique_ptr<Encoder> makeEncoder(Format f, const EncodeOptions& o);

// Each library's own (an op calls its own, so a build links only the libraries its ops use: the
// web worker's size per library)
std::unique_ptr<Decoder> makeDeflateDecoder(Format f);
std::unique_ptr<Encoder> makeDeflateEncoder(Format f, const EncodeOptions& o);
std::unique_ptr<Decoder> makeBzip2Decoder();
std::unique_ptr<Encoder> makeBzip2Encoder(const EncodeOptions& o);
std::unique_ptr<Decoder> makeXzDecoder(Format f, const DecodeOptions& o);
std::unique_ptr<Encoder> makeXzEncoder(Format f, const EncodeOptions& o);
std::unique_ptr<Decoder> makeZstdDecoder(const DecodeOptions& o);
std::unique_ptr<Encoder> makeZstdEncoder(const EncodeOptions& o);

// The size of the blocks an encoder feeds its library
inline constexpr size_t kFeed = 64 * 1024;

} // namespace bineye::compress
