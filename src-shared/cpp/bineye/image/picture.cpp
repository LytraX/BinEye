#include "image/picture.h"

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

std::unique_ptr<PictureFile> openPicture(const Rope& file, bool keep) {
    uint8_t h[18] = {};
    const size_t n = file.read(0, sizeof h, h);
    if (n >= 8 && !std::memcmp(h, media::kPngSignature, 8)) return openPng(file, keep);
    if (n >= 6 && (!std::memcmp(h, "GIF87a", 6) || !std::memcmp(h, "GIF89a", 6)))
        return openGif(file, keep);
    // "BM" begins many a text: the size of the header after it makes it a BMP
    if (n == sizeof h && h[0] == 'B' && h[1] == 'M' && media::le32(h + 14) < 256)
        return openBmp(file, keep);
    return nullptr;
}

} // namespace bineye::image
