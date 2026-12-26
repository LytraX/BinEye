#include "image/picture.h"

#include "media/jpeg_markers.h"
#include "media/png_chunks.h"

#include <algorithm>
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

namespace {

// A TIFF block, its numbers in its own byte order
class TiffBlock {
public:
    explicit TiffBlock(const std::string& block)
        : p_(reinterpret_cast<const uint8_t*>(block.data())),
          size_(block.size()),
          there_(size_ >= 8 && (p_[0] == 'I' || p_[0] == 'M') && p_[1] == p_[0]),
          little_(there_ && p_[0] == 'I') {}
    bool has(uint64_t at, uint64_t n) const { return at <= size_ && n <= size_ - at; }
    uint16_t u16(size_t at) const { return little_ ? media::le16(p_ + at) : media::be16(p_ + at); }
    uint32_t u32(size_t at) const { return little_ ? media::le32(p_ + at) : media::be32(p_ + at); }
    // Where the first directory's entry of this tag is; 0: there's none
    size_t entry(uint16_t tag) const {
        if (!there_ || !has(u32(4), 2)) return 0;
        const size_t first = u32(4), count = u16(first);
        for (size_t i = 0; i < count && has(first + 2 + i * 12, 12); ++i)
            if (u16(first + 2 + i * 12) == tag) return first + 2 + i * 12;
        return 0;
    }

private:
    const uint8_t* p_;
    size_t size_;
    bool there_, little_;
};

} // namespace

std::optional<uint32_t> tiffValue(const std::string& block, uint16_t tag) {
    constexpr uint16_t kShort = 3, kLong = 4;
    const TiffBlock tiff(block);
    const size_t at = tiff.entry(tag);
    if (!at) return std::nullopt;
    if (tiff.u16(at + 2) == kShort) return tiff.u16(at + 8);
    if (tiff.u16(at + 2) == kLong) return tiff.u32(at + 8);
    return std::nullopt;
}
std::vector<Range> mpfPictures(const std::string& index, uint64_t at) {
    constexpr uint16_t kEntries = 0xB002;
    constexpr size_t kEntry = 16;
    const TiffBlock tiff(index);
    const size_t entry = tiff.entry(kEntries);
    std::vector<Range> out;
    if (!entry) return out;
    // Each has its size at 4 and its place, from the index on, at 8
    const size_t bytes = tiff.u32(entry + 4), from = tiff.u32(entry + 8);
    for (size_t i = kEntry; i + kEntry <= bytes && tiff.has(from + i, kEntry); i += kEntry) {
        const uint64_t start = at + tiff.u32(from + i + 8);
        out.push_back({start, start + tiff.u32(from + i + 4)});
    }
    std::sort(out.begin(), out.end());
    return out;
}
std::string profileName(const std::string& icc) {
    if (icc.empty()) return {};
    constexpr size_t kMostName = 79;
    const std::string name =
        media::cutUtf8(media::iccDescription(icc).text.value_or(""), kMostName);
    return name.empty() ? "ICC" : name;
}
int exifOrientation(const std::string& block) {
    constexpr uint16_t kOrientation = 0x0112;
    const uint32_t v = tiffValue(block, kOrientation).value_or(0);
    // The standard has 1 to 8; any other number asks for nothing
    return v <= 8 ? static_cast<int>(v) : 0;
}

std::unique_ptr<PictureFile> openPicture(const Rope& file, bool keep) {
    uint8_t h[18] = {};
    const size_t n = file.read(0, sizeof h, h);
    if (n >= 8 && !std::memcmp(h, media::kPngSignature, 8)) return openPng(file, keep);
    if (n >= 6 && (!std::memcmp(h, "GIF87a", 6) || !std::memcmp(h, "GIF89a", 6)))
        return openGif(file, keep);
    if (n >= 3 && h[0] == 0xFF && h[1] == media::kSoi && h[2] == 0xFF) return openJpeg(file, keep);
    if (n >= 12 && !std::memcmp(h, "RIFF", 4) && !std::memcmp(h + 8, "WEBP", 4))
        return openWebp(file);
    // "BM" begins many a text: the size of the header after it makes it a BMP
    if (n == sizeof h && h[0] == 'B' && h[1] == 'M' && media::le32(h + 14) < 256)
        return openBmp(file, keep);
    return nullptr;
}

} // namespace bineye::image
