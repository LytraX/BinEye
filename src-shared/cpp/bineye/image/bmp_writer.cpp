#include "image/bmp_writer.h"

#include <vector>

namespace bineye::image {
namespace {

constexpr uint32_t kFileHeader = 14, kInfoHeader = 40, kV4Header = 108;
constexpr uint32_t kRgb = 0, kBitFields = 3;
constexpr uint32_t kSystemColours = 0x57696E20; // LCS_WINDOWS_COLOR_SPACE: no space of its own

// A row of up to 32 bits a pixel has at most 4 bytes for each, its padding too, so every size below
// fits its 32 bits
static_assert(kMaxPixels * 4 + kFileHeader + kV4Header + kMaxColours * 4 <= UINT32_MAX);

void put(std::vector<uint8_t>& out, uint32_t v, int bytes) {
    for (int i = 0; i < bytes; ++i) out.push_back(static_cast<uint8_t>(v >> (8 * i)));
}

bool allOpaque(const std::vector<uint8_t>& palette) {
    for (size_t i = 3; i < palette.size(); i += 4)
        if (palette[i] != 255) return false;
    return true;
}

PixelFormat formatOf(const RowReader& from, bool alpha) {
    const Info& info = from.info();
    switch (info.format) {
    case PixelFormat::Grey1:
    case PixelFormat::Rgb565:
    case PixelFormat::Rgb555:
        return info.format;
    case PixelFormat::Index8:
        return allOpaque(from.palette()) ? PixelFormat::Index8 : PixelFormat::Bgra8;
    case PixelFormat::Grey8:
    case PixelFormat::Grey16:
    case PixelFormat::Grey16Be:
        return PixelFormat::Grey8;
    default:
        return alpha ? PixelFormat::Bgra8 : PixelFormat::Bgr8;
    }
}

struct Kind {
    uint32_t bits = 8;
    std::vector<uint32_t> masks = {}; // red, green, blue, and alpha where there is one
};

Kind kindOf(PixelFormat f) {
    switch (f) {
    case PixelFormat::Grey1:
        return {1};
    case PixelFormat::Rgb565:
        return {16, {0xF800, 0x07E0, 0x001F}};
    case PixelFormat::Rgb555:
        return {16, {0x7C00, 0x03E0, 0x001F}};
    case PixelFormat::Bgr8:
        return {24};
    case PixelFormat::Bgra8:
        return {32, {0x00FF0000, 0x0000FF00, 0x000000FF, 0xFF000000}};
    default:
        return {8};
    }
}

// Blue, green, red and a 0 for each colour
std::vector<uint8_t> coloursOf(PixelFormat f, const RowReader& from) {
    std::vector<uint8_t> out;
    if (f == PixelFormat::Index8) {
        const auto& p = from.palette();
        for (size_t i = 0; i < p.size(); i += 4)
            out.insert(out.end(), {p[i + 2], p[i + 1], p[i], uint8_t{0}});
    }
    const uint32_t greys = f == PixelFormat::Grey1 ? 2 : f == PixelFormat::Grey8 ? 256 : 0;
    for (uint32_t i = 0; i < greys; ++i) put(out, i * 255 / (greys - 1) * 0x010101, 4);
    return out;
}

} // namespace

BmpWriter::BmpWriter(ChunkSink& out, RowReader& from, bool alpha)
    : out_(out), from_(from), left_(from.info().height) {
    const Info& info = from.info();
    const PixelFormat format = formatOf(from, alpha);
    if (format != PixelFormat::Index8) rows_.emplace(from, format);
    const size_t row = static_cast<size_t>((packedRow(format, info.width) + 3) / 4 * 4);
    line_.resize(row); // the padding stays 0

    const Kind kind = kindOf(format);
    const auto colours = coloursOf(format, from);
    const bool longHeader = kind.masks.size() == 4;
    const uint32_t header = longHeader ? kV4Header : kInfoHeader;
    // Behind the short header the masks lie by themselves, and the long one has them inside
    const auto before = static_cast<uint32_t>(
        kFileHeader + header + (longHeader ? 0 : 4 * kind.masks.size()) + colours.size());
    const auto pixels = static_cast<uint32_t>(uint64_t{row} * info.height);

    std::vector<uint8_t> b{'B', 'M'};
    put(b, before + pixels, 4);
    put(b, 0, 4);
    put(b, before, 4);
    put(b, header, 4);
    put(b, info.width, 4);
    put(b, info.height, 4);
    put(b, 1, 2); // planes
    put(b, kind.bits, 2);
    put(b, kind.masks.empty() ? kRgb : kBitFields, 4);
    put(b, pixels, 4);
    put(b, 0, 4); // pixels a metre, across and down: not known
    put(b, 0, 4);
    put(b, static_cast<uint32_t>(colours.size() / 4), 4);
    put(b, 0, 4); // all colours matter
    for (const uint32_t mask : kind.masks) put(b, mask, 4);
    if (longHeader) {
        put(b, kSystemColours, 4);
        b.resize(kFileHeader + kV4Header);
    }
    b.insert(b.end(), colours.begin(), colours.end());
    out_.write(b.data(), b.size());
}

size_t BmpWriter::row() {
    --left_;
    if (rows_)
        rows_->row(left_, line_.data());
    else
        from_.row(left_, 0, from_.info().width, line_.data());
    out_.write(line_.data(), line_.size());
    return line_.size();
}

} // namespace bineye::image
