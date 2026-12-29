// Premultiply alpha: each colour times its alpha, or divided by it again. A row at a time in the
// format the picture has; a palette's colours change in the palette.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include "../rows.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <optional>
#include <utility>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_alpha_premultiply;
using image::PixelFormat;
using image::RowKind;

// The pixel's colours, `alpha` its last channel; whether a value was lost that no way back gives
template <class Channel>
bool multiply(Channel* c) {
    constexpr uint64_t kMost = static_cast<Channel>(~Channel{0});
    const uint64_t a = c[3];
    const bool lost = !a && (c[0] | c[1] | c[2]);
    for (int i = 0; i < 3; ++i) c[i] = static_cast<Channel>((c[i] * a + kMost / 2) / kMost);
    return lost;
}

template <class Channel>
bool divide(Channel* c) {
    constexpr uint64_t kMost = static_cast<Channel>(~Channel{0});
    const uint64_t a = c[3];
    const bool lost = std::max({c[0], c[1], c[2]}) > a;
    if (a == kMost) return lost;
    for (int i = 0; i < 3; ++i)
        c[i] = static_cast<Channel>(a ? std::min<uint64_t>((2 * c[i] * kMost + a) / (2 * a), kMost)
                                      : 0);
    return lost;
}

// The pixels at p in their place; how many of them lost a value
template <class Channel>
uint64_t change(uint8_t* p, size_t pixels, bool back) {
    uint64_t lost = 0;
    for (size_t i = 0; i < pixels; ++i, p += 4 * sizeof(Channel)) {
        Channel c[4];
        std::memcpy(c, p, sizeof c);
        lost += back ? divide(c) : multiply(c);
        std::memcpy(p, c, sizeof c);
    }
    return lost;
}

class PremultiplyAlpha : public picture::RowsOp {
    bool begin(OpContext& ctx) override {
        const Rope& in = ctx.input().rope();
        reader_.emplace(in);
        const image::Info& info = reader_->info();
        back_ = spec::readParams(ctx.params).direction == spec::Direction::divide;
        index_ = reader_->kind() == RowKind::Index8;
        if (index_) palette_ = reader_->palette();
        const auto clear = [&](size_t i) { return palette_[i * 4 + 3] != 255; };
        bool alpha = image::hasAlpha(info);
        for (size_t i = 0; index_ && i < palette_.size() / 4; ++i) alpha = alpha || clear(i);
        if (!alpha) {
            picture::appendOwn(ctx.out(spec::outputs::out), in, info);
            say(ctx);
            return false;
        }
        rows_ = info.height;
        if (index_) {
            for (size_t i = 0; i < palette_.size() / 4; ++i)
                loses_[i] = change<uint8_t>(&palette_[i * 4], 1, back_) != 0;
        }
        made_ = picture::packedAs(reader_->kind(), info.width, info.height);
        if (info.format == PixelFormat::Bgra8) made_.format = PixelFormat::Bgra8;
        line_.resize(static_cast<size_t>(made_.rowBytes));
        return true;
    }

    uint64_t row(OpContext& ctx, uint32_t y) override {
        const uint32_t n = made_.width;
        reader_->row(y, 0, n, line_.data());
        if (index_) {
            for (const uint8_t v : line_) lost_ += loses_[v];
        } else if (reader_->wide()) {
            lost_ += change<uint16_t>(line_.data(), n, back_);
        } else {
            lost_ += change<uint8_t>(line_.data(), n, back_);
            if (made_.format == PixelFormat::Bgra8)
                for (size_t i = 0; i < line_.size(); i += 4) std::swap(line_[i], line_[i + 2]);
        }
        ctx.out(spec::outputs::out).write(line_.data(), line_.size());
        return line_.size();
    }

    void end(OpContext& ctx) override {
        picture::finish(ctx.out(spec::outputs::out), made_, palette_);
        say(ctx);
    }

    // What the node says (features/image/alpha-note.tsx reads it)
    void say(OpContext& ctx) {
        const std::string s = "{\"lost\":" + std::to_string(lost_) + "}";
        ctx.out(spec::outputs::facts).write(reinterpret_cast<const uint8_t*>(s.data()), s.size());
    }

    std::optional<image::RowReader> reader_;
    image::Info made_;
    std::vector<uint8_t> palette_;
    std::array<bool, 256> loses_{};
    OpVector<uint8_t> line_;
    uint64_t lost_ = 0;
    bool back_ = false, index_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_alpha_premultiply, PremultiplyAlpha)
