// Join channels: up to four grey pictures as the red, green, blue and alpha of one.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include "../rows.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_channels_join;
using image::RowKind;

constexpr const char* kNames[4] = {"Red", "Green", "Blue", "Alpha"};
static_assert(spec::inputs::red == 0 && spec::inputs::green == 1 && spec::inputs::blue == 2 &&
              spec::inputs::alpha == 3);

class JoinChannels : public picture::RowsOp {
    bool begin(OpContext& ctx) override {
        size_t first = 4;
        for (size_t c = 0; c < 4; ++c) {
            if (!ctx.input(c).present()) continue;
            const image::RowReader& in = from_[c].emplace(ctx.input(c).rope());
            const image::Info& info = in.info();
            if (in.kind() != RowKind::Grey8 && in.kind() != RowKind::Grey16)
                throw InputError(spec::errors::notGrey, {{"channel", kNames[c]},
                                                         {"format", picture::nameOf(info.format)}});
            if (first == 4) {
                first = c;
                continue;
            }
            const image::Info& other = from_[first]->info();
            if (info.width != other.width || info.height != other.height)
                throw InputError(spec::errors::otherSize,
                                 {{"first", kNames[first]},
                                  {"firstWidth", std::to_string(other.width)},
                                  {"firstHeight", std::to_string(other.height)},
                                  {"second", kNames[c]},
                                  {"secondWidth", std::to_string(info.width)},
                                  {"secondHeight", std::to_string(info.height)}});
            if (in.kind() != from_[first]->kind())
                throw InputError(spec::errors::otherDepth,
                                 {{"first", kNames[first]},
                                  {"firstBits", from_[first]->wide() ? "16" : "8"},
                                  {"second", kNames[c]},
                                  {"secondBits", in.wide() ? "16" : "8"}});
        }
        if (first == 4) throw InputError(spec::errors::noPicture);
        const image::RowReader& any = *from_[first];
        wide_ = any.wide();
        made_ = picture::packedAs(wide_ ? RowKind::Rgba16 : RowKind::Rgba8, any.info().width,
                                  any.info().height);
        if (!from_[3]) made_.flags |= image::kOpaque;
        rows_ = made_.height;
        // What an unwired channel is stays in the line from one row to the next
        line_.resize(static_cast<size_t>(made_.rowBytes));
        const size_t channel = wide_ ? 2 : 1;
        if (!from_[3])
            for (size_t at = 3 * channel; at < line_.size(); at += 4 * channel)
                std::memset(line_.data() + at, 255, channel);
        channel_.resize(made_.width * channel);
        return true;
    }

    uint64_t row(OpContext& ctx, uint32_t y) override {
        for (size_t c = 0; c < 4; ++c) {
            if (!from_[c]) continue;
            from_[c]->row(y, 0, made_.width, channel_.data());
            wide_ ? put<uint16_t>(c) : put<uint8_t>(c);
        }
        ctx.out(spec::outputs::out).write(line_.data(), line_.size());
        return line_.size();
    }

    void end(OpContext& ctx) override { picture::finish(ctx.out(spec::outputs::out), made_); }

    template <typename Channel>
    void put(size_t c) {
        uint8_t* p = line_.data() + c * sizeof(Channel);
        for (uint32_t x = 0; x < made_.width; ++x)
            std::memcpy(p + x * 4 * sizeof(Channel), channel_.data() + x * sizeof(Channel),
                        sizeof(Channel));
    }

    std::optional<image::RowReader> from_[4];
    image::Info made_;
    OpVector<uint8_t> line_, channel_;
    bool wide_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_channels_join, JoinChannels)
