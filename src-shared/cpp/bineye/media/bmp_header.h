#pragma once
// A BMP's headers (Microsoft's BITMAPCOREHEADER, BITMAPINFOHEADER, BITMAPV4HEADER and
// BITMAPV5HEADER, the 52- and 56-byte ones between them, and OS/2 2.x's), read once: what Parse
// media lists and what the BMP decoder (image/bmp_reader.cpp) reads its pixels from.
#include "media/internal.h"

#include <algorithm>

namespace bineye::media {

struct BmpHeader {
    static constexpr uint64_t kFile = 14; // the BITMAPFILEHEADER's bytes
    static constexpr uint32_t kMost = 124;
    enum Compression : uint32_t {
        kRgb = 0,
        kRle8 = 1,
        kRle4 = 2,
        kBitFields = 3,
        kJpeg = 4,
        kPng = 5,
        kAlphaBitFields = 6,
    };
    static constexpr uint32_t kEmbedded = 0x4D424544, kLinked = 0x4C494E4B; // a colour profile

    uint64_t fileSize = 0, pixels = 0; // as the file says them
    uint32_t size = 0;                 // the DIB header's own
    uint8_t dib[kMost] = {};           // its bytes; one that's shorter ends in zeros

    bool core() const { return size == 12; }
    // OS/2 2.x's, which may stop after any of its fields
    bool os2() const { return size >= 16 && size <= 64 && size != 40 && size != 52 && size != 56; }
    // V2 to V5: with masks of its own
    bool hasMasks() const { return size == 52 || hasAlphaMask(); }
    bool hasAlphaMask() const { return size == 56 || hasSpace(); }
    bool hasSpace() const { return size == 108 || size == 124; }

    uint32_t word(size_t at) const { return le32(dib + at); }
    // A negative height says that the top row comes first
    int64_t width() const { return core() ? le16(dib + 4) : static_cast<int32_t>(word(4)); }
    int64_t height() const { return core() ? le16(dib + 6) : static_cast<int32_t>(word(8)); }
    uint16_t planes() const { return le16(dib + (core() ? 8 : 12)); }
    uint16_t bits() const { return le16(dib + (core() ? 10 : 14)); }
    uint32_t compression() const { return core() ? 0u + kRgb : word(16); }
    uint32_t coloursUsed() const { return core() ? 0 : word(32); }
    uint32_t space() const { return hasSpace() ? word(56) : 0; }

    // The masks that lie behind a BITMAPINFOHEADER, in bytes
    uint32_t masksAfter() const {
        if (size != 40) return 0;
        return compression() == kBitFields ? 12 : compression() == kAlphaBitFields ? 16 : 0;
    }
    // The colour table: its entries (3 bytes each in a core header, 4 in the others) as the
    // header says them, and as many of them as lie before the pixels
    uint32_t entry() const { return core() ? 3 : 4; }
    uint64_t coloursSaid() const {
        if (coloursUsed()) return coloursUsed();
        return bits() && bits() <= 8 ? uint64_t{1} << bits() : 0;
    }
    uint64_t tableBytes(uint64_t from) const {
        return from < pixels ? std::min(coloursSaid() * entry(), pixels - from) : 0;
    }
    // A V5 header's colour profile: where it lies, from the DIB header's start in the file's words
    uint64_t profileAt() const { return kFile + uint64_t{word(112)}; }
    uint32_t profileSize() const {
        return size == 124 && (space() == kEmbedded || space() == kLinked) ? word(116) : 0;
    }
};

enum class BmpStep : uint8_t {
    Header,
    Short, // the file ends before the DIB header says its size
    Cut,   // the file ends inside the DIB header
};

inline BmpStep bmpHeader(Bytes& in, BmpHeader& h) {
    uint8_t f[18];
    if (!in.read(0, sizeof f, f)) return BmpStep::Short;
    h.fileSize = le32(f + 2);
    h.pixels = le32(f + 10);
    h.size = le32(f + 14);
    if (!in.has(BmpHeader::kFile, h.size)) return BmpStep::Cut;
    in.read(BmpHeader::kFile, std::min(h.size, BmpHeader::kMost), h.dib);
    return BmpStep::Header;
}

} // namespace bineye::media
