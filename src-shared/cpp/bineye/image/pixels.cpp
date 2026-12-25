#include "image/pixels.h"

#include "core/errors.h"

#include <algorithm>
#include <array>
#include <cstring>

namespace bineye::image {
namespace {

uint64_t le(const uint8_t* p, int n) {
    uint64_t v = 0;
    for (int i = 0; i < n; ++i) v |= uint64_t{p[i]} << (8 * i);
    return v;
}

void put(uint8_t* p, uint64_t v, int n) {
    for (int i = 0; i < n; ++i) p[i] = static_cast<uint8_t>(v >> (8 * i));
}

uint32_t bitsAPixel(PixelFormat f) {
    switch (f) {
    case PixelFormat::Grey1:
        return 1;
    case PixelFormat::Grey8:
    case PixelFormat::Index8:
        return 8;
    case PixelFormat::Grey16:
    case PixelFormat::Grey16Be:
    case PixelFormat::Rgb565:
    case PixelFormat::Rgb555:
        return 16;
    case PixelFormat::Rgb8:
    case PixelFormat::Bgr8:
        return 24;
    case PixelFormat::Rgba8:
    case PixelFormat::Bgra8:
        return 32;
    case PixelFormat::Rgba16:
        return 64;
    }
    return 0;
}

// The nearest of v * 255 / most, for a channel of 5 or 6 bits
template <uint32_t most>
constexpr std::array<uint8_t, most + 1> widened() {
    std::array<uint8_t, most + 1> t{};
    for (uint32_t v = 0; v <= most; ++v) t[v] = static_cast<uint8_t>((v * 255 + most / 2) / most);
    return t;
}
constexpr auto k5 = widened<31>();
constexpr auto k6 = widened<63>();

// The nearest of v * 255 / 65535
uint8_t narrowed(const uint8_t* p) {
    return static_cast<uint8_t>((uint32_t{p[0]} + (uint32_t{p[1]} << 8) + 128) / 257);
}

} // namespace

RowKind rowKind(PixelFormat f) {
    switch (f) {
    case PixelFormat::Grey8:
    case PixelFormat::Grey1:
        return RowKind::Grey8;
    case PixelFormat::Grey16:
    case PixelFormat::Grey16Be:
        return RowKind::Grey16;
    case PixelFormat::Rgba16:
        return RowKind::Rgba16;
    case PixelFormat::Index8:
        return RowKind::Index8;
    default:
        return RowKind::Rgba8;
    }
}

size_t kindBytes(RowKind k) {
    switch (k) {
    case RowKind::Grey8:
    case RowKind::Index8:
        return 1;
    case RowKind::Grey16:
        return 2;
    case RowKind::Rgba8:
        return 4;
    case RowKind::Rgba16:
        return 8;
    }
    return 0;
}

bool hasAlpha(const Info& i) {
    return !(i.flags & kOpaque) &&
           (i.format == PixelFormat::Rgba8 || i.format == PixelFormat::Bgra8 ||
            i.format == PixelFormat::Rgba16);
}

uint64_t packedRow(PixelFormat f, uint32_t width) {
    return (uint64_t{width} * bitsAPixel(f) + 7) / 8;
}

void writeTrailer(uint8_t* t, const Info& info) {
    std::memset(t, 0, kTrailer);
    std::memcpy(t, "BMI1", 4);
    put(t + 4, kVersion, 2);
    t[6] = static_cast<uint8_t>(info.format);
    t[7] = info.flags;
    put(t + 8, info.width, 4);
    put(t + 12, info.height, 4);
    put(t + 16, info.rowBytes, 8);
    put(t + 24, info.pixels, 8);
    put(t + 32, info.palette, 8);
    put(t + 40, info.colours, 4);
    put(t + 48, info.leftOut, 8);
}

std::optional<Info> readInfo(const Rope& v) {
    const uint64_t size = v.size();
    if (size < kTrailer) return std::nullopt;
    uint8_t t[kTrailer];
    if (v.read(size - kTrailer, kTrailer, t) != kTrailer) return std::nullopt;
    if (std::memcmp(t, "BMI1", 4) != 0 || le(t + 4, 2) != kVersion) return std::nullopt;
    Info i;
    i.format = static_cast<PixelFormat>(t[6]);
    i.flags = t[7];
    i.width = static_cast<uint32_t>(le(t + 8, 4));
    i.height = static_cast<uint32_t>(le(t + 12, 4));
    i.rowBytes = le(t + 16, 8);
    i.pixels = le(t + 24, 8);
    i.palette = le(t + 32, 8);
    i.colours = static_cast<uint32_t>(le(t + 40, 4));
    i.leftOut = le(t + 48, 8);
    if (!bitsAPixel(i.format) || (i.flags & ~(kBottomUp | kOpaque | kClear)) || le(t + 44, 4) ||
        le(t + 56, 8))
        return std::nullopt;
    // Two 32-bit sides: their product can't wrap
    if (!i.width || !i.height || uint64_t{i.width} * i.height > kMaxPixels) return std::nullopt;
    const uint64_t body = size - kTrailer;
    const uint64_t packed = packedRow(i.format, i.width);
    if (i.rowBytes < packed || i.pixels > body || packed > body - i.pixels) return std::nullopt;
    if (uint64_t{i.height} - 1 > (body - i.pixels - packed) / i.rowBytes) return std::nullopt;
    if (i.format == PixelFormat::Index8) {
        if (!i.colours || i.colours > kMaxColours || i.palette > body ||
            uint64_t{i.colours} * 4 > body - i.palette)
            return std::nullopt;
    } else if (i.colours || i.palette) {
        return std::nullopt;
    }
    return i;
}

uint64_t rowsLength(const Info& info, uint64_t valueSize) {
    const uint64_t body = valueSize - kTrailer;
    const uint64_t end = info.colours && info.palette >= info.pixels ? info.palette : body;
    const uint64_t least =
        (uint64_t{info.height} - 1) * info.rowBytes + packedRow(info.format, info.width);
    return std::max(least, std::min(end - info.pixels, info.height * info.rowBytes));
}

RowReader::RowReader(const Rope& v) : v_(v) {
    auto info = readInfo(v);
    if (!info)
        throw InputError(engine_errors::imageInvalid,
                         {{"what", "its size and format don't fit its bytes"}});
    info_ = *info;
    kind_ = rowKind(info_.format);
    palette_.resize(size_t{info_.colours} * 4);
    if (!palette_.empty()) v_.read(info_.palette, palette_.size(), palette_.data());
}

const uint8_t* RowReader::stored(uint64_t offset, size_t n) {
    if (!span_.data() || offset < span_.start() || offset >= span_.start() + span_.size())
        span_ = SpanPin(v_, offset);
    const uint64_t at = offset - span_.start();
    if (n <= span_.size() - at) return span_.data() + at;
    scratch_.resize(n);
    if (v_.read(offset, n, scratch_.data()) != n)
        throw InputError(engine_errors::imageInvalid, {{"what", "a row past its end"}});
    return scratch_.data();
}

void RowReader::row(uint32_t y, uint32_t x, uint32_t n, uint8_t* dst) {
    if (!n) return;
    const uint32_t line = info_.flags & kBottomUp ? info_.height - 1 - y : y;
    const uint64_t start = info_.pixels + uint64_t{line} * info_.rowBytes;
    const uint32_t bits = bitsAPixel(info_.format);
    const uint64_t from = uint64_t{x} * bits / 8;
    const uint64_t to = ((uint64_t{x} + n) * bits + 7) / 8;
    const uint8_t* p = stored(start + from, static_cast<size_t>(to - from));
    const bool opaque = info_.flags & kOpaque;
    switch (info_.format) {
    case PixelFormat::Grey8:
    case PixelFormat::Grey16:
        std::memcpy(dst, p, static_cast<size_t>(to - from));
        break;
    case PixelFormat::Index8:
        std::memcpy(dst, p, n);
        if (info_.colours < kMaxColours) {
            for (uint32_t i = 0; i < n; ++i) {
                if (dst[i] < info_.colours) continue;
                throw InputError(engine_errors::imageIndex,
                                 {{"x", std::to_string(uint64_t{x} + i)},
                                  {"y", std::to_string(y)},
                                  {"index", std::to_string(dst[i])},
                                  {"colours", std::to_string(info_.colours)},
                                  {"last", std::to_string(info_.colours - 1)}});
            }
        }
        break;
    case PixelFormat::Grey16Be:
        for (uint32_t i = 0; i < n; ++i, p += 2, dst += 2) {
            const uint8_t high = p[0];
            dst[0] = p[1];
            dst[1] = high;
        }
        break;
    case PixelFormat::Rgba8:
        std::memcpy(dst, p, size_t{n} * 4);
        if (opaque)
            for (uint32_t i = 0; i < n; ++i) dst[size_t{i} * 4 + 3] = 255;
        break;
    case PixelFormat::Rgba16:
        std::memcpy(dst, p, size_t{n} * 8);
        if (opaque)
            for (uint32_t i = 0; i < n; ++i) dst[size_t{i} * 8 + 6] = dst[size_t{i} * 8 + 7] = 255;
        break;
    case PixelFormat::Bgra8:
        for (uint32_t i = 0; i < n; ++i, p += 4, dst += 4) {
            const uint8_t b = p[0], g = p[1], r = p[2], a = p[3];
            dst[0] = r;
            dst[1] = g;
            dst[2] = b;
            dst[3] = opaque ? uint8_t{255} : a;
        }
        break;
    case PixelFormat::Rgb8:
        for (uint32_t i = 0; i < n; ++i, p += 3, dst += 4) {
            dst[0] = p[0];
            dst[1] = p[1];
            dst[2] = p[2];
            dst[3] = 255;
        }
        break;
    case PixelFormat::Bgr8:
        for (uint32_t i = 0; i < n; ++i, p += 3, dst += 4) {
            dst[0] = p[2];
            dst[1] = p[1];
            dst[2] = p[0];
            dst[3] = 255;
        }
        break;
    case PixelFormat::Rgb565:
        for (uint32_t i = 0; i < n; ++i, p += 2, dst += 4) {
            const uint32_t w = p[0] | uint32_t{p[1]} << 8;
            dst[0] = k5[w >> 11];
            dst[1] = k6[(w >> 5) & 63];
            dst[2] = k5[w & 31];
            dst[3] = 255;
        }
        break;
    case PixelFormat::Rgb555:
        for (uint32_t i = 0; i < n; ++i, p += 2, dst += 4) {
            const uint32_t w = p[0] | uint32_t{p[1]} << 8;
            dst[0] = k5[(w >> 10) & 31];
            dst[1] = k5[(w >> 5) & 31];
            dst[2] = k5[w & 31];
            dst[3] = 255;
        }
        break;
    case PixelFormat::Grey1:
        for (uint32_t i = 0; i < n; ++i) {
            const uint32_t at = x % 8 + i;
            dst[i] = p[at / 8] >> (7 - at % 8) & 1 ? 255 : 0;
        }
        break;
    }
}

void RowReader::rgba8(uint32_t y, uint32_t x, uint32_t n, uint8_t* dst) {
    if (kind_ == RowKind::Rgba8) {
        row(y, x, n, dst);
        return;
    }
    wide_.resize(size_t{n} * kindBytes(kind_));
    row(y, x, n, wide_.data());
    const uint8_t* p = wide_.data();
    switch (kind_) {
    case RowKind::Grey8:
        for (uint32_t i = 0; i < n; ++i, dst += 4) {
            dst[0] = dst[1] = dst[2] = p[i];
            dst[3] = 255;
        }
        break;
    case RowKind::Grey16:
        for (uint32_t i = 0; i < n; ++i, dst += 4) {
            dst[0] = dst[1] = dst[2] = narrowed(p + size_t{i} * 2);
            dst[3] = 255;
        }
        break;
    case RowKind::Rgba16:
        for (size_t i = 0; i < size_t{n} * 4; ++i) dst[i] = narrowed(p + i * 2);
        break;
    case RowKind::Index8:
        for (uint32_t i = 0; i < n; ++i, dst += 4) std::memcpy(dst, &palette_[size_t{p[i]} * 4], 4);
        break;
    case RowKind::Rgba8:
        break;
    }
}

void RowReader::rgba(uint32_t y, uint32_t x, uint32_t n, uint8_t* dst) {
    if (kind_ != RowKind::Grey16) {
        wide() ? row(y, x, n, dst) : rgba8(y, x, n, dst);
        return;
    }
    wide_.resize(size_t{n} * 2);
    row(y, x, n, wide_.data());
    const uint8_t* p = wide_.data();
    for (uint32_t i = 0; i < n; ++i, p += 2, dst += 8) {
        for (int c = 0; c < 6; c += 2) dst[c] = p[0], dst[c + 1] = p[1];
        dst[6] = dst[7] = 255;
    }
}

bool RowReader::shows(uint32_t y) {
    if (!hasAlpha(info_) && info_.format != PixelFormat::Index8) return true;
    const size_t step = kindBytes(kind_);
    wide_.resize(size_t{info_.width} * step);
    row(y, 0, info_.width, wide_.data());
    for (size_t at = 0; at < wide_.size(); at += step) {
        const uint8_t* p = &wide_[at];
        const bool shown = kind_ == RowKind::Index8   ? palette_[size_t{*p} * 4 + 3] != 0
                           : kind_ == RowKind::Rgba16 ? (p[6] | p[7]) != 0
                                                      : p[3] != 0;
        if (shown) return true;
    }
    return false;
}

} // namespace bineye::image
