#pragma once
// What a WebP's picture says at its start (RFC 9649): the size in a VP8 key frame's first 10 bytes
// (RFC 6386, 9.1) or a VP8L's first 5. For Parse media and for the decoder (image/webp_reader.cpp).
#include "media/internal.h"

#include <string>

namespace bineye::media {

struct WebpFrame {
    uint32_t width = 0, height = 0;
    bool alpha = false;     // VP8L's hint; a VP8 has its alpha in another chunk
    uint32_t firstPart = 0; // the bytes of a VP8's first partition
    static constexpr size_t kLossy = 10, kLossless = 5;
};

// The frame in [data, data + size) of a "VP8 " or a "VP8L" chunk; false: it isn't one, or too short
inline bool webpFrame(Bytes& in, bool lossless, uint64_t data, uint64_t size, WebpFrame& f) {
    if (lossless) {
        uint8_t b[WebpFrame::kLossless];
        if (size < sizeof b || !in.read(data, sizeof b, b) || b[0] != 0x2F) return false;
        const uint32_t bits = le32(b + 1);
        f.width = (bits & 0x3FFF) + 1;
        f.height = ((bits >> 14) & 0x3FFF) + 1;
        f.alpha = (bits >> 28) & 1;
        return true;
    }
    uint8_t b[WebpFrame::kLossy];
    if (size < sizeof b || !in.read(data, sizeof b, b)) return false;
    // A key frame (bit 0 clear), its start code 9D 01 2A, then 14-bit sizes
    if ((b[0] & 1) || b[3] != 0x9D || b[4] != 0x01 || b[5] != 0x2A) return false;
    f.width = le16(b + 6) & 0x3FFF;
    f.height = le16(b + 8) & 0x3FFF;
    f.firstPart = le24(b) >> 5;
    return true;
}

// Some writers put JPEG's "Exif\0\0" before the TIFF header an EXIF chunk begins with
inline bool webpExifPrefix(const std::string& head) {
    return head.starts_with(std::string("Exif\0\0", 6));
}
constexpr size_t kWebpExifPrefix = 6;

} // namespace bineye::media
