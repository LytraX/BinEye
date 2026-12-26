#include "image/picture.h"

#include "media/jpeg_markers.h"
#include "media/png_chunks.h"

#include <cstdio>
#include <cstring>

namespace bineye::image {

std::string numberText(uint64_t v) {
    return std::to_string(v);
}
std::string offsetText(uint64_t v) {
    char b[24];
    std::snprintf(b, sizeof b, "0x%llX", static_cast<unsigned long long>(v));
    return b;
}

void checkSize(uint64_t width, uint64_t height) {
    if (width && height > kMaxPixels / width)
        throw Fault{"tooLarge",
                    {{"width", numberText(width)},
                     {"height", numberText(height)},
                     {"max", numberText(kMaxPixels / 1'000'000)}}};
}

std::optional<uint32_t> tiffValue(const std::string& block, uint16_t tag) {
    constexpr uint32_t kShort = 3, kLong = 4;
    const auto* p = reinterpret_cast<const uint8_t*>(block.data());
    const size_t n = block.size();
    if (n < 8 || (p[0] != 'I' && p[0] != 'M') || p[1] != p[0]) return std::nullopt;
    const bool le = p[0] == 'I';
    auto u16 = [&](size_t at) { return le ? media::le16(p + at) : media::be16(p + at); };
    auto u32 = [&](size_t at) { return le ? media::le32(p + at) : media::be32(p + at); };
    const uint32_t first = u32(4);
    if (first > n - 2) return std::nullopt;
    const size_t count = u16(first);
    for (size_t i = 0; i < count && first + 2 + (i + 1) * 12 <= n; ++i) {
        const size_t at = first + 2 + i * 12;
        if (u16(at) != tag) continue;
        if (u16(at + 2) == kShort) return u16(at + 8);
        if (u16(at + 2) == kLong) return u32(at + 8);
    }
    return std::nullopt;
}
int exifOrientation(const std::string& block) {
    constexpr uint16_t kOrientation = 0x0112;
    const uint32_t v = tiffValue(block, kOrientation).value_or(0);
    return v <= 0xFFFF ? static_cast<int>(v) : 0;
}

std::unique_ptr<PictureFile> openPicture(const Rope& file, bool keep) {
    uint8_t h[18] = {};
    const size_t n = file.read(0, sizeof h, h);
    if (n >= 8 && !std::memcmp(h, media::kPngSignature, 8)) return openPng(file, keep);
    if (n >= 6 && (!std::memcmp(h, "GIF87a", 6) || !std::memcmp(h, "GIF89a", 6)))
        return openGif(file, keep);
    if (n >= 3 && h[0] == 0xFF && h[1] == media::kSoi && h[2] == 0xFF) return openJpeg(file, keep);
    // "BM" begins many a text: the size of the header after it makes it a BMP
    if (n == sizeof h && h[0] == 'B' && h[1] == 'M' && media::le32(h + 14) < 256)
        return openBmp(file, keep);
    return nullptr;
}

} // namespace bineye::image
