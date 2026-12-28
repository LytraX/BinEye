// Split channels: red, green, blue and alpha, each a grey picture at the picture's own depth.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include "../rows.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_channels_split;
using image::RowKind;

class SplitChannels : public picture::RowsOp {
    bool begin(OpContext& ctx) override {
        const Rope& in = ctx.input().rope();
        reader_.emplace(in);
        const image::Info& info = reader_->info();
        // A grey picture is its red, its green and its blue
        if (reader_->kind() == RowKind::Grey8 || reader_->kind() == RowKind::Grey16) {
            for (; first_ < 3; ++first_) picture::appendOwn(ctx.out(first_), in, info);
        }
        made_ = picture::packedAs(reader_->wide() ? RowKind::Grey16 : RowKind::Grey8, info.width,
                                  info.height);
        rows_ = info.height;
        line_.resize(info.width * (reader_->wide() ? size_t{8} : size_t{4}));
        channel_.resize(static_cast<size_t>(made_.rowBytes));
        return true;
    }

    uint64_t row(OpContext& ctx, uint32_t y) override {
        reader_->rgba(y, 0, made_.width, line_.data());
        for (size_t c = first_; c < 4; ++c) {
            reader_->wide() ? take<uint16_t>(c) : take<uint8_t>(c);
            ctx.out(c).write(channel_.data(), channel_.size());
        }
        return line_.size();
    }

    void end(OpContext& ctx) override {
        for (size_t c = first_; c < 4; ++c) picture::finish(ctx.out(c), made_);
    }

    template <typename Channel>
    void take(size_t c) {
        const uint8_t* p = line_.data() + c * sizeof(Channel);
        for (uint32_t x = 0; x < made_.width; ++x)
            std::memcpy(channel_.data() + x * sizeof(Channel), p + x * 4 * sizeof(Channel),
                        sizeof(Channel));
    }

    // The outputs are the four channels in their order
    static_assert(spec::outputs::red == 0 && spec::outputs::green == 1 &&
                  spec::outputs::blue == 2 && spec::outputs::alpha == 3);

    std::optional<image::RowReader> reader_;
    image::Info made_;
    OpVector<uint8_t> line_, channel_;
    size_t first_ = 0; // the first output that is written row by row
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_channels_split, SplitChannels)
