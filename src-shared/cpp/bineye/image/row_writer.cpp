#include "image/row_writer.h"

#include <array>
#include <cstring>

namespace bineye::image {
namespace {

// The nearest of v * to / most
template <uint32_t most, uint32_t to>
constexpr uint32_t nearest(uint32_t v) {
    return static_cast<uint32_t>((uint64_t{v} * to + most / 2) / most);
}

template <uint32_t to>
constexpr std::array<uint8_t, 256> ofBytes() {
    std::array<uint8_t, 256> t{};
    for (uint32_t v = 0; v < 256; ++v) t[v] = static_cast<uint8_t>(nearest<255, to>(v));
    return t;
}

// A channel of 8 or 16 bits as one of `bits`
template <uint32_t bits>
uint32_t narrow(uint8_t v) {
    if constexpr (bits == 8) {
        return v;
    } else {
        static constexpr auto k = ofBytes<(1u << bits) - 1>();
        return k[v];
    }
}
template <uint32_t bits>
uint32_t narrow(uint16_t v) {
    return nearest<65535, (1u << bits) - 1>(v);
}
uint32_t wide(uint8_t v) {
    return v * 257u;
}
uint32_t wide(uint16_t v) {
    return v;
}

void put16(uint8_t* to, uint32_t v) {
    to[0] = static_cast<uint8_t>(v);
    to[1] = static_cast<uint8_t>(v >> 8);
}

// Runs over the pixels, and stops at the first that `each` refuses
template <class Channel, class Each>
std::optional<uint32_t> pixels(const uint8_t* p, uint32_t n, Each each) {
    for (uint32_t x = 0; x < n; ++x, p += 4 * sizeof(Channel)) {
        Channel c[4];
        std::memcpy(c, p, sizeof c);
        if (!each(x, c)) return x;
    }
    return std::nullopt;
}

template <class Channel>
bool grey(const Channel* c) {
    return c[0] == c[1] && c[1] == c[2];
}

template <class Channel>
std::optional<uint32_t> lay(PixelFormat to, const uint8_t* p, uint32_t n, uint8_t* dst) {
    // One after another, `step` bytes each
    const auto bytes = [&](size_t step, auto put) {
        return pixels<Channel>(p, n, [&](uint32_t x, const Channel* c) {
            put(dst + x * step, c);
            return true;
        });
    };
    const auto byte = [](Channel v) { return static_cast<uint8_t>(narrow<8>(v)); };
    switch (to) {
    case PixelFormat::Bgra8:
        return bytes(4, [&](uint8_t* o, const Channel* c) {
            o[0] = byte(c[2]), o[1] = byte(c[1]), o[2] = byte(c[0]), o[3] = byte(c[3]);
        });
    case PixelFormat::Rgba8:
        return bytes(4, [&](uint8_t* o, const Channel* c) {
            o[0] = byte(c[0]), o[1] = byte(c[1]), o[2] = byte(c[2]), o[3] = byte(c[3]);
        });
    case PixelFormat::Bgr8:
        return bytes(3, [&](uint8_t* o, const Channel* c) {
            o[0] = byte(c[2]), o[1] = byte(c[1]), o[2] = byte(c[0]);
        });
    case PixelFormat::Rgb8:
        return bytes(3, [&](uint8_t* o, const Channel* c) {
            o[0] = byte(c[0]), o[1] = byte(c[1]), o[2] = byte(c[2]);
        });
    case PixelFormat::Rgb565:
        return bytes(2, [&](uint8_t* o, const Channel* c) {
            put16(o, narrow<5>(c[0]) << 11 | narrow<6>(c[1]) << 5 | narrow<5>(c[2]));
        });
    case PixelFormat::Rgb555:
        return bytes(2, [&](uint8_t* o, const Channel* c) {
            put16(o, narrow<5>(c[0]) << 10 | narrow<5>(c[1]) << 5 | narrow<5>(c[2]));
        });
    case PixelFormat::Grey8:
        return pixels<Channel>(p, n, [&](uint32_t x, const Channel* c) {
            dst[x] = byte(c[0]);
            return grey(c);
        });
    case PixelFormat::Grey16:
    case PixelFormat::Grey16Be:
        return pixels<Channel>(p, n, [&](uint32_t x, const Channel* c) {
            uint32_t v = wide(c[0]);
            if (to == PixelFormat::Grey16Be) v = v >> 8 | (v & 255) << 8;
            put16(dst + size_t{x} * 2, v);
            return grey(c);
        });
    case PixelFormat::Grey1:
        std::memset(dst, 0, (size_t{n} + 7) / 8);
        return pixels<Channel>(p, n, [&](uint32_t x, const Channel* c) {
            constexpr Channel kWhite = static_cast<Channel>(~Channel{0});
            if (c[0]) dst[x / 8] |= static_cast<uint8_t>(0x80 >> x % 8);
            return grey(c) && (c[0] == 0 || c[0] == kWhite);
        });
    case PixelFormat::Index8:
    case PixelFormat::Rgba16:
        break;
    }
    return std::nullopt;
}

} // namespace

RowWriter::RowWriter(RowReader& from, PixelFormat to)
    : from_(from), to_(to), line_(size_t{from.info().width} * (from.wide() ? 8 : 4)) {}

std::optional<uint32_t> RowWriter::row(uint32_t y, uint8_t* dst) {
    const uint32_t n = from_.info().width;
    from_.rgba(y, 0, n, line_.data());
    return from_.wide() ? lay<uint16_t>(to_, line_.data(), n, dst)
                        : lay<uint8_t>(to_, line_.data(), n, dst);
}

} // namespace bineye::image
