// Bit plane: one bit of one channel of every pixel, as a grey picture: 1 is white, 0 black.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include "../rows.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_bits_plane;
using image::RowKind;
using spec::Channel;

const char* nameOf(Channel c) {
    switch (c) {
    case Channel::red:
        return "Red";
    case Channel::green:
        return "Green";
    case Channel::blue:
        return "Blue";
    case Channel::alpha:
        return "Alpha";
    case Channel::grey:
        return "Grey";
    default:
        return "Index";
    }
}

class BitPlane : public picture::RowsOp {
    bool begin(OpContext& ctx) override {
        reader_.emplace(ctx.input().rope());
        const image::Info& info = reader_->info();
        const auto p = spec::readParams(ctx.params);
        const RowKind kind = reader_->kind();
        const bool grey = kind == RowKind::Grey8 || kind == RowKind::Grey16;
        const bool index = kind == RowKind::Index8;
        const bool alpha = index || image::hasAlpha(info);
        // A grey picture is its red, its green and its blue
        const bool has = p.channel == Channel::grey    ? grey
                         : p.channel == Channel::index ? index
                         : p.channel == Channel::alpha ? alpha
                                                       : true;
        if (!has)
            throw InputError(spec::errors::noChannel,
                             {{"channel", nameOf(p.channel)},
                              {"has", grey    ? "Grey"
                                      : index ? "Red, Green, Blue, Alpha, Index"
                                      : alpha ? "Red, Green, Blue, Alpha"
                                              : "Red, Green, Blue"}});
        const int last = reader_->wide() ? 15 : 7;
        if (p.bit > last) throw InputError(spec::errors::noBit, {{"last", std::to_string(last)}});
        bit_ = static_cast<uint32_t>(p.bit);

        step_ = image::kindBytes(kind);
        const bool ofColour = !grey && p.channel != Channel::index;
        const size_t channel = ofColour ? static_cast<size_t>(p.channel) : 0;
        if (index) {
            const std::vector<uint8_t>& palette = reader_->palette();
            for (size_t i = 0; i < palette.size() / 4; ++i)
                white_[i] = whiteIf(ofColour ? palette[i * 4 + channel] : static_cast<uint32_t>(i));
        } else {
            at_ = channel * (reader_->wide() ? 2 : 1);
        }
        made_ = picture::packedAs(RowKind::Grey8, info.width, info.height);
        rows_ = info.height;
        line_.resize(info.width * step_);
        plane_.resize(info.width);
        return true;
    }

    uint64_t row(OpContext& ctx, uint32_t y) override {
        const uint32_t n = made_.width;
        reader_->row(y, 0, n, line_.data());
        const uint8_t* p = line_.data() + at_;
        if (reader_->kind() == RowKind::Index8) {
            for (uint32_t x = 0; x < n; ++x) plane_[x] = white_[p[x]];
        } else if (reader_->wide()) {
            for (uint32_t x = 0; x < n; ++x, p += step_)
                plane_[x] = whiteIf(p[0] | uint32_t{p[1]} << 8);
        } else {
            for (uint32_t x = 0; x < n; ++x, p += step_) plane_[x] = whiteIf(*p);
        }
        ctx.out(spec::outputs::out).write(plane_.data(), n);
        return line_.size();
    }

    void end(OpContext& ctx) override { picture::finish(ctx.out(spec::outputs::out), made_); }

    uint8_t whiteIf(uint32_t v) const { return static_cast<uint8_t>(0u - (v >> bit_ & 1)); }

    std::optional<image::RowReader> reader_;
    image::Info made_;
    OpVector<uint8_t> line_, plane_;
    uint8_t white_[256] = {}; // by index
    size_t step_ = 0, at_ = 0;
    uint32_t bit_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_bits_plane, BitPlane)
