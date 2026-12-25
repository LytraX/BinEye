#pragma once
// A PNG's chunks, one header at a time: what Parse media lists and what the PNG decoder
// (image/png_reader.h) reads its pixels from. A chunk is its length, its type, its data and a
// CRC-32 of the type and the data.
#include "core/crc32.h"
#include "media/internal.h"

#include <algorithm>
#include <cstring>

namespace bineye::media {

inline constexpr uint8_t kPngSignature[8] = {0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
// The longest a chunk's data may be
inline constexpr uint32_t kPngMaxChunk = 0x7FFFFFFF;

struct PngChunk {
    uint64_t at = 0; // its first byte, the length's
    uint8_t head[8] = {};
    uint32_t length() const { return be32(head); }
    bool is(const char (&type)[5]) const { return std::memcmp(head + 4, type, 4) == 0; }
    std::string type() const { return fourcc(head + 4); }
    uint64_t data() const { return at + 8; }
    uint64_t end() const { return data() + length() + 4; }
};

enum class PngStep : uint8_t {
    Chunk,
    End,     // nothing is left at this offset
    CutHead, // fewer bytes than a length and a type take
    TooLong, // a length no chunk has
    Cut,     // the file ends inside the chunk
};

inline PngStep pngChunk(Bytes& in, uint64_t at, PngChunk& c) {
    if (at >= in.size()) return PngStep::End;
    c.at = at;
    if (!in.read(at, 8, c.head)) return PngStep::CutHead;
    if (c.length() > kPngMaxChunk) return PngStep::TooLong;
    return c.end() > in.size() ? PngStep::Cut : PngStep::Chunk;
}

// The CRC a chunk says, and the one its bytes give (a chunk that's all there)
inline uint32_t pngSaidCrc(Bytes& in, const PngChunk& c) {
    uint8_t b[4] = {};
    in.read(c.data() + c.length(), 4, b);
    return be32(b);
}
inline uint32_t pngTypeCrc(const PngChunk& c) {
    return crc32Update(0, c.head + 4, 4);
}

} // namespace bineye::media
