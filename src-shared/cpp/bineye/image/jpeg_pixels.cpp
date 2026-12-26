#include "image/jpeg_pixels.h"

#include <algorithm>
#include <cstring>

namespace bineye::image::jpeg {
namespace {

// ---- the transform back
// -------------------------------------------------------------------------

// Eight whole numbers side by side. Without a sign, so that what a damaged file's numbers come to
// wraps instead of being undefined
struct Lane {
    uint32_t v[8];
};
inline Lane operator+(const Lane& a, const Lane& b) {
    Lane r;
    for (int i = 0; i < 8; ++i) r.v[i] = a.v[i] + b.v[i];
    return r;
}
inline Lane operator-(const Lane& a, const Lane& b) {
    Lane r;
    for (int i = 0; i < 8; ++i) r.v[i] = a.v[i] - b.v[i];
    return r;
}
inline Lane operator*(const Lane& a, int32_t by) {
    Lane r;
    for (int i = 0; i < 8; ++i) r.v[i] = a.v[i] * static_cast<uint32_t>(by);
    return r;
}
template <int kShift>
inline Lane rounded(const Lane& a) {
    Lane r;
    for (int i = 0; i < 8; ++i)
        r.v[i] =
            static_cast<uint32_t>(static_cast<int32_t>(a.v[i] + (1u << (kShift - 1))) >> kShift);
    return r;
}

constexpr int kBits = 13;
constexpr int32_t fixed(double v) {
    return static_cast<int32_t>(v * (1 << kBits) + (v < 0 ? -0.5 : 0.5));
}
// sqrt(2) * cos(k * pi / 16)
constexpr double kC1 = 1.387039845322148, kC2 = 1.306562964876377, kC3 = 1.175875602419359,
                 kC5 = 0.785694958387102, kC6 = 0.541196100146197, kC7 = 0.275899379282943;

// One pass of the eight-point transform of Loeffler, Ligtenberg and Moschytz ("Practical fast 1-D
// DCT algorithms with 11 multiplications", 1989), in the form with 12, arranged as in libjpeg's
// jidctint.c. Each constant is rounded to 13 bits by itself, as they are multiplied: with others
// the last bit of a sample can differ
template <int kShift>
void pass(Lane* x) {
    // The even half
    const Lane both = (x[2] + x[6]) * fixed(kC6);
    const Lane a = both + x[2] * fixed(kC2 - kC6), b = both - x[6] * fixed(kC2 + kC6);
    const Lane c = (x[0] + x[4]) * (1 << kBits), d = (x[0] - x[4]) * (1 << kBits);
    const Lane e0 = c + a, e3 = c - a, e1 = d + b, e2 = d - b;
    // The odd half
    const Lane z = (x[7] + x[3] + x[5] + x[1]) * fixed(kC3);
    const Lane z73 = z - (x[7] + x[3]) * fixed(kC3 + kC5),
               z51 = z - (x[5] + x[1]) * fixed(kC3 - kC5);
    const Lane z71 = (x[7] + x[1]) * fixed(kC3 - kC7), z53 = (x[5] + x[3]) * fixed(kC1 + kC3);
    const Lane o3 = x[7] * fixed(-kC1 + kC3 + kC5 - kC7) - z71 + z73;
    const Lane o2 = x[5] * fixed(kC1 + kC3 - kC5 + kC7) - z53 + z51;
    const Lane o1 = x[3] * fixed(kC1 + kC3 + kC5 - kC7) - z53 + z73;
    const Lane o0 = x[1] * fixed(kC1 + kC3 - kC5 - kC7) - z71 + z51;
    x[0] = rounded<kShift>(e0 + o0);
    x[7] = rounded<kShift>(e0 - o0);
    x[1] = rounded<kShift>(e1 + o1);
    x[6] = rounded<kShift>(e1 - o1);
    x[2] = rounded<kShift>(e2 + o2);
    x[5] = rounded<kShift>(e2 - o2);
    x[3] = rounded<kShift>(e3 + o3);
    x[4] = rounded<kShift>(e3 - o3);
}

inline uint8_t clamped(int32_t v) {
    return static_cast<uint8_t>(std::clamp(v, 0, 255));
}

} // namespace

void samplesOf(const int16_t* block, uint8_t* out, size_t stride) {
    // Two bits more than the samples have go from the columns to the rows; the last 3 are the
    // transform's own scale
    constexpr int kExtra = 2;
    uint64_t rest = static_cast<uint16_t>(block[1]) | uint64_t{static_cast<uint16_t>(block[2])} |
                    static_cast<uint16_t>(block[3]);
    uint64_t four;
    for (size_t i = 4; i < 64; i += 4) {
        std::memcpy(&four, block + i, sizeof four);
        rest |= four;
    }
    if (!rest) {
        const uint8_t v = clamped(((block[0] * (1 << kExtra) + 16) >> (kExtra + 3)) + 128);
        for (int y = 0; y < 8; ++y, out += stride) std::memset(out, v, 8);
        return;
    }
    Lane x[8], t[8];
    for (int y = 0; y < 8; ++y)
        for (int i = 0; i < 8; ++i) x[y].v[i] = static_cast<uint32_t>(int32_t{block[y * 8 + i]});
    pass<kBits - kExtra>(x);
    for (int y = 0; y < 8; ++y)
        for (int i = 0; i < 8; ++i) t[i].v[y] = x[y].v[i];
    pass<kBits + kExtra + 3>(t);
    for (int y = 0; y < 8; ++y, out += stride)
        for (int i = 0; i < 8; ++i) out[i] = clamped(static_cast<int32_t>(t[i].v[y]) + 128);
}

// ---- a component at the picture's size
// ----------------------------------------------------------

Spread spreadOf(uint32_t h, uint32_t v, uint32_t most_h, uint32_t most_v, uint32_t width) {
    const bool wide = h * 2 == most_h && width > 2;
    if (h == most_h)
        return v == most_v ? Spread::None : v * 2 == most_v ? Spread::Down : Spread::Nearest;
    if (wide && v == most_v) return Spread::Across;
    return wide && v * 2 == most_v ? Spread::Both : Spread::Nearest;
}

void nearestRow(const uint8_t* row, uint32_t h, uint32_t most, uint32_t width, uint8_t* out) {
    if (most % h) {
        for (uint32_t x = 0; x < width; ++x) out[x] = row[(uint64_t{2} * x + 1) * h / (2 * most)];
        return;
    }
    const uint32_t times = most / h;
    for (uint32_t x = 0; x < width; ++row)
        for (uint32_t k = 0; k < times && x < width; ++k) out[x++] = *row;
}

// The halves that rounding meets go down and up in turn, so that they don't make a picture brighter
void acrossRow(const uint8_t* row, uint32_t width, uint8_t* out) {
    out[0] = row[0];
    out[2 * size_t{width} - 1] = row[width - 1];
    uint8_t* left = out + 2; // the pixel nearer to the sample before
    for (uint32_t i = 1; i < width; ++i)
        left[2 * (i - 1)] = static_cast<uint8_t>((3 * row[i] + row[i - 1] + 1) >> 2);
    for (uint32_t i = 0; i + 1 < width; ++i)
        out[2 * i + 1] = static_cast<uint8_t>((3 * row[i] + row[i + 1] + 2) >> 2);
}

void downRow(const uint8_t* near, const uint8_t* far, bool below, uint32_t width, uint8_t* out) {
    const int half = below ? 2 : 1;
    for (uint32_t i = 0; i < width; ++i)
        out[i] = static_cast<uint8_t>((3 * near[i] + far[i] + half) >> 2);
}

void bothRow(const uint8_t* near, const uint8_t* far, uint32_t width, uint8_t* out) {
    const auto at = [&](uint32_t i) { return 3 * near[i] + far[i]; };
    out[0] = static_cast<uint8_t>((4 * at(0) + 8) >> 4);
    out[2 * size_t{width} - 1] = static_cast<uint8_t>((4 * at(width - 1) + 7) >> 4);
    int before = at(0), here = at(0);
    for (uint32_t i = 0; i < width; ++i) {
        const int next = i + 1 < width ? at(i + 1) : here;
        if (i) out[2 * i] = static_cast<uint8_t>((3 * here + before + 8) >> 4);
        if (i + 1 < width) out[2 * i + 1] = static_cast<uint8_t>((3 * here + next + 7) >> 4);
        before = here;
        here = next;
    }
}

// ---- the colours
// --------------------------------------------------------------------------------

void rgbaOfYcc(const uint8_t* y, const uint8_t* cb, const uint8_t* cr, uint32_t n, uint8_t* out) {
    // JFIF's equations with 16 bits after the point. Red's and blue's part is rounded by itself,
    // green's two together
    constexpr auto k = [](double v) { return static_cast<int32_t>(v * 65536 + 0.5); };
    constexpr int32_t kRed = k(1.402), kBlue = k(1.772), kGreenCb = k(0.34414),
                      kGreenCr = k(0.71414);
    constexpr int32_t kHalf = 1 << 15;
    for (uint32_t i = 0; i < n; ++i, out += 4) {
        const int32_t b = cb[i] - 128, r = cr[i] - 128, l = y[i];
        out[0] = clamped(l + ((kRed * r + kHalf) >> 16));
        out[1] = clamped(l + ((-kGreenCb * b - kGreenCr * r + kHalf) >> 16));
        out[2] = clamped(l + ((kBlue * b + kHalf) >> 16));
        out[3] = 255;
    }
}

void rgbaOfRgb(const uint8_t* r, const uint8_t* g, const uint8_t* b, uint32_t n, uint8_t* out) {
    for (uint32_t i = 0; i < n; ++i, out += 4) {
        out[0] = r[i];
        out[1] = g[i];
        out[2] = b[i];
        out[3] = 255;
    }
}

} // namespace bineye::image::jpeg
