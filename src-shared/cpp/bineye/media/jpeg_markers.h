#pragma once
// A JPEG's markers and their segments, one at a time (ITU-T T.81, B.1): what Parse media lists and
// what the decoder (image/jpeg_reader.cpp) reads its tables and scans by. Most are followed by a
// length, which counts itself, and that many bytes.
#include "media/internal.h"

#include <string>

namespace bineye::media {

enum JpegCode : uint8_t {
    kTem = 0x01,
    kSof0 = 0xC0, // Baseline; SOF1 is extended, SOF2 progressive
    kSof1 = 0xC1,
    kSof2 = 0xC2,
    kDht = 0xC4,
    kJpg = 0xC8,
    kDac = 0xCC,
    kRst0 = 0xD0,
    kRst7 = 0xD7,
    kSoi = 0xD8,
    kEoi = 0xD9,
    kSos = 0xDA,
    kDqt = 0xDB,
    kDnl = 0xDC,
    kDri = 0xDD,
    kDhp = 0xDE,
    kExp = 0xDF,
    kApp0 = 0xE0,
    kSof55 = 0xF7, // JPEG-LS (T.87)
};

struct JpegMarker {
    uint64_t at = 0; // its FF, the last one where there are more
    uint8_t code = 0;
    uint16_t length = 0; // 0: it's one that has none
    uint64_t data() const { return at + 4; }
    uint64_t dataLength() const { return length ? length - 2u : 0; }
    uint64_t end() const { return at + 2 + length; }
    bool restart() const { return code >= kRst0 && code <= kRst7; }
    bool frame() const {
        return code >= 0xC0 && code <= 0xCF && code != kDht && code != kJpg && code != kDac;
    }
};

enum class JpegStep : uint8_t {
    Marker,
    End,       // nothing is left
    CutMarker, // one byte is left
    NotMarker, // another byte than FF
    CutLength,
    BadLength, // one that doesn't count itself
    Cut,       // the segment runs past the end
};

// The marker at `at` or after the fill bytes there. `size`: where the picture ends
inline JpegStep jpegMarker(Bytes& in, uint64_t at, uint64_t size, JpegMarker& m) {
    uint8_t b[2];
    for (;; ++at) {
        m = {at, 0, 0};
        if (at >= size) return JpegStep::End;
        if (at + 2 > size || !in.read(at, 2, b)) return JpegStep::CutMarker;
        if (b[0] != 0xFF) return JpegStep::NotMarker;
        if (b[1] != 0xFF) break;
    }
    m.code = b[1];
    if (m.restart() || m.code == kTem || m.code == kSoi || m.code == kEoi) return JpegStep::Marker;
    if (at + 4 > size || !in.read(at + 2, 2, b)) return JpegStep::CutLength;
    m.length = be16(b);
    if (m.length < 2) return JpegStep::BadLength;
    return m.end() > size ? JpegStep::Cut : JpegStep::Marker;
}

// "SOF0", "APP14", "marker FF02"
std::string jpegMarkerName(uint8_t code);

} // namespace bineye::media
