#include "image/animation.h"

#include <cmath>
#include <cstring>

namespace bineye::image {

void Area::add(const Area& o) {
    if (o.empty()) return;
    if (empty()) {
        *this = o;
        return;
    }
    const uint32_t right = std::max(x + width, o.x + o.width);
    const uint32_t bottom = std::max(y + height, o.y + o.height);
    x = std::min(x, o.x);
    y = std::min(y, o.y);
    width = right - x;
    height = bottom - y;
}

void Area::add(uint32_t at, uint32_t from, uint32_t count) {
    add(Area{from, at, count, 1});
}

void Change::add(uint32_t y, const uint8_t* a, const uint8_t* b, uint32_t width, size_t pixel) {
    const size_t n = width * pixel;
    if (!std::memcmp(a, b, n)) return;
    const size_t first = static_cast<size_t>(std::mismatch(a, a + n, b).first - a);
    size_t end = n;
    while (a[end - 1] == b[end - 1]) --end;
    const auto from = static_cast<uint32_t>(first / pixel);
    const uint32_t to = static_cast<uint32_t>((end - 1) / pixel) + 1;
    area.add(y, from, to - from);
    const size_t alpha = pixel < 4 ? 0 : pixel / 4;
    for (uint32_t x = from; x < to; ++x) {
        const uint8_t* p = b + x * pixel;
        if (!std::memcmp(a + x * pixel, p, pixel)) continue;
        ++pixels;
        for (size_t i = pixel - alpha; i < pixel; ++i) opaque &= p[i] == 255;
    }
}

void clearUnchanged(const uint8_t* before, const uint8_t* now, uint8_t* to, uint32_t width,
                    size_t pixel) {
    for (const uint8_t* end = now + width * pixel; now < end;
         before += pixel, now += pixel, to += pixel) {
        if (std::memcmp(before, now, pixel))
            std::memcpy(to, now, pixel);
        else
            std::memset(to, 0, pixel);
    }
}

void Tries::begin() {
    // Most frames are far smaller than a chunk of the store
    constexpr size_t kFirst = 64 * 1024;
    for (auto& sink : sinks_) sink.emplace(store_, UINT64_MAX, kFirst);
}

Tries::Kept Tries::keep(bool both) {
    const bool over = both && sinks_[1]->written() < sinks_[0]->written();
    return {sinks_[over]->finish(), over};
}

void eachPiece(const Rope& data, const std::function<void(const uint8_t*, size_t)>& take) {
    for (uint64_t at = 0; at < data.size();) {
        const SpanPin pin(data, at);
        take(pin.data(), pin.size());
        at += pin.size();
    }
}

void Survey::add(uint64_t index, const RowReader& picture) {
    const Info& info = picture.info();
    if (!index) {
        width_ = info.width;
        height_ = info.height;
    } else if (info.width != width_ || info.height != height_) {
        throw Fault{"sizes",
                    {{"width", numberText(width_)},
                     {"height", numberText(height_)},
                     {"picture", numberText(index + 1)},
                     {"otherWidth", numberText(info.width)},
                     {"otherHeight", numberText(info.height)}}};
    }
    grey_ &= picture.kind() == RowKind::Grey8 || picture.kind() == RowKind::Grey16;
    oneBit_ &= info.format == PixelFormat::Grey1;
    wide_ |= picture.wide();
    alpha_ |= hasAlpha(info);
    for (size_t i = 3; i < picture.palette().size(); i += 4) alpha_ |= picture.palette()[i] != 255;
}

RowKind Survey::kind() const {
    if (grey_) return wide_ ? RowKind::Grey16 : RowKind::Grey8;
    return wide_ ? RowKind::Rgba16 : RowKind::Rgba8;
}

void RowsAs::read(RowReader& from, uint32_t y, uint32_t x, uint32_t n, uint8_t* dst) {
    const bool widen = (kind_ == RowKind::Grey16 || kind_ == RowKind::Rgba16) && !from.wide();
    const bool grey = kind_ == RowKind::Grey8 || kind_ == RowKind::Grey16;
    if (widen) narrow_.resize(n * pixel() / 2);
    uint8_t* to = widen ? narrow_.data() : dst;
    if (grey)
        from.row(y, x, n, to);
    else if (kind_ == RowKind::Rgba16)
        from.rgba(y, x, n, to);
    else
        from.rgba8(y, x, n, to);
    if (!widen) return;
    for (const uint8_t v : narrow_) *dst++ = v, *dst++ = v;
}

void needEightBits(RowReader& picture, uint32_t y, uint64_t index, const char* format) {
    if (!picture.wide()) return;
    const uint32_t width = picture.info().width;
    OpVector<uint8_t> row(size_t{width} * 8);
    picture.rgba(y, 0, width, row.data());
    for (size_t i = 0; i < row.size(); i += 2)
        if (row[i] != row[i + 1])
            throw Fault{"deep", {{"picture", numberText(index + 1)}, {"format", format}}};
}

uint32_t Ticks::next(double delay) {
    sum_ += delay;
    const auto until = static_cast<uint64_t>(std::llround(sum_ / ms_));
    const auto n = static_cast<uint32_t>(until - given_);
    given_ = until;
    rounded_ |= n * ms_ != delay;
    return n;
}

// The two best fractions below and above lie at the end of the continued fraction, where its next
// step would pass 16 bits. In whole numbers, so that it's the same everywhere: 2^-32 of a
// millisecond is far less than what lies between two such fractions
Fraction secondsOf(double ms) {
    constexpr uint64_t kMost = UINT16_MAX, kParts = uint64_t{1} << 32;
    const auto n = static_cast<uint64_t>(std::llround(ms * static_cast<double>(kParts)));
    const uint64_t d = 1000 * kParts;
    uint64_t above[2] = {0, 1}, below[2] = {1, 0}; // the one before, and the last
    for (uint64_t a = n, b = d; b;) {
        uint64_t whole = a / b;
        const uint64_t left = a % b;
        const uint64_t most = std::min(above[1] ? (kMost - above[0]) / above[1] : UINT64_MAX,
                                       below[1] ? (kMost - below[0]) / below[1] : UINT64_MAX);
        const bool ends = whole > most;
        whole = std::min(whole, most);
        const uint64_t p = above[0] + whole * above[1], q = below[0] + whole * below[1];
        if (ends) {
            const auto off = [&](uint64_t up, uint64_t down) {
                const uint64_t x = n * down, y = up * d;
                return x > y ? x - y : y - x;
            };
            if (q && off(p, q) * below[1] < off(above[1], below[1]) * q) above[1] = p, below[1] = q;
            break;
        }
        above[0] = above[1], below[0] = below[1];
        above[1] = p, below[1] = q;
        a = b;
        b = left;
    }
    return {static_cast<uint16_t>(above[1]), static_cast<uint16_t>(below[1])};
}

double mostDelay(AnimationKind kind) {
    switch (kind) {
    case AnimationKind::Apng:
        return 65'535'000;
    case AnimationKind::Gif:
        return 655'350;
    case AnimationKind::Webp:
        break;
    }
    return 0xFFFFFF;
}

uint32_t mostSide(AnimationKind kind) {
    switch (kind) {
    case AnimationKind::Apng:
        return INT32_MAX;
    case AnimationKind::Gif:
        return UINT16_MAX;
    case AnimationKind::Webp:
        break;
    }
    return 16'384;
}

} // namespace bineye::image
