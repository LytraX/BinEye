#pragma once
// A JPEG's markers and their segments, one at a time (ITU-T T.81, B.1): what Parse media lists and
// what the decoder (image/jpeg_reader.cpp) reads its tables and scans by. Most are followed by a
// length, which counts itself, and that many bytes.
#include "media/internal.h"

#include <algorithm>
#include <cstring>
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
    kApp1 = 0xE1,
    kApp2 = 0xE2,
    kApp13 = 0xED,
    kApp14 = 0xEE,
    kApp15 = 0xEF,
    kSof55 = 0xF7, // JPEG-LS (T.87)
    kCom = 0xFE,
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

enum class JpegSeek : uint8_t {
    Marker, // `at` is there
    More,   // a window was gone over: the next call goes on
    End,    // none is left, but for a last byte that could begin one
};
constexpr size_t kJpegWindow = 4096;

// On from `at` to the next marker's last FF, a window at most, whatever lies between, as libjpeg
// does. `passed` counts the bytes that are no marker's: fill bytes, FFs before one, are.
// `size`: where the picture ends
inline JpegSeek toJpegMarker(Bytes& in, uint64_t size, uint64_t& at, uint64_t& passed) {
    uint8_t b[kJpegWindow];
    if (at + 2 > size || !in.read(at, 2, b)) return JpegSeek::End;
    if (b[0] == 0xFF && b[1] && b[1] != 0xFF) return JpegSeek::Marker;
    const auto n = static_cast<size_t>(std::min<uint64_t>(sizeof b, size - at));
    if (!in.read(at, n, b)) return JpegSeek::End;
    size_t i = 0;
    while (i + 1 < n) {
        if (b[i] != 0xFF) {
            const void* ff = std::memchr(b + i, 0xFF, n - i);
            const size_t to = ff ? static_cast<size_t>(static_cast<const uint8_t*>(ff) - b) : n;
            passed += to - i;
            i = to;
        } else if (b[i + 1] == 0xFF) {
            ++i;
        } else if (b[i + 1]) {
            at += i;
            return JpegSeek::Marker;
        } else {
            passed += 2;
            i += 2;
        }
    }
    at += i;
    return at + 2 > size ? JpegSeek::End : JpegSeek::More;
}

enum class JpegStep : uint8_t {
    Marker,
    CutLength,
    BadLength, // one that doesn't count itself
    Cut,       // the segment runs past the end
};

// The marker at `at`, where toJpegMarker found one
inline JpegStep jpegMarker(Bytes& in, uint64_t at, uint64_t size, JpegMarker& m) {
    uint8_t b[2] = {};
    in.read(at, 2, b);
    m = {at, b[1], 0};
    if (m.restart() || m.code == kTem || m.code == kSoi || m.code == kEoi) return JpegStep::Marker;
    if (at + 4 > size || !in.read(at + 2, 2, b)) return JpegStep::CutLength;
    m.length = be16(b);
    if (m.length < 2) return JpegStep::BadLength;
    return m.end() > size ? JpegStep::Cut : JpegStep::Marker;
}

// "SOF0", "APP14", "marker FF02"
std::string jpegMarkerName(uint8_t code);

} // namespace bineye::media
