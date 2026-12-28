// Crop: a part of a picture, its pixels copied so that nothing outside it stays in the value.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include "../rows.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_area_crop;

class Crop : public picture::RowsOp {
    bool begin(OpContext& ctx) override {
        const Rope& in = ctx.input().rope();
        reader_.emplace(in);
        const image::Info& info = reader_->info();
        const auto p = spec::readParams(ctx.params);
        // Each is at most 100,000,000
        const int64_t width = p.width ? p.width : info.width - p.left;
        const int64_t height = p.height ? p.height : info.height - p.top;
        if (width < 1 || height < 1)
            throw InputError(spec::errors::startsOutside,
                             {{"left", std::to_string(p.left)},
                              {"top", std::to_string(p.top)},
                              {"pictureWidth", std::to_string(info.width)},
                              {"pictureHeight", std::to_string(info.height)}});
        made_ = picture::packedLike(*reader_, static_cast<uint32_t>(width),
                                    static_cast<uint32_t>(height));
        if (p.left + width > info.width || p.top + height > info.height)
            throw InputError(spec::errors::outside,
                             {{"width", std::to_string(made_.width)},
                              {"height", std::to_string(made_.height)},
                              {"left", std::to_string(p.left)},
                              {"top", std::to_string(p.top)},
                              {"pictureWidth", std::to_string(info.width)},
                              {"pictureHeight", std::to_string(info.height)}});
        if (width == info.width && height == info.height) {
            ctx.out(spec::outputs::out).appendShared(in);
            return false;
        }
        left_ = static_cast<uint32_t>(p.left);
        top_ = static_cast<uint32_t>(p.top);
        rows_ = made_.height;
        line_.resize(static_cast<size_t>(made_.rowBytes));
        return true;
    }

    uint64_t row(OpContext& ctx, uint32_t y) override {
        reader_->row(top_ + y, left_, made_.width, line_.data());
        ctx.out(spec::outputs::out).write(line_.data(), line_.size());
        return line_.size();
    }

    void end(OpContext& ctx) override {
        picture::finish(ctx.out(spec::outputs::out), made_, reader_->palette());
    }

    std::optional<image::RowReader> reader_;
    image::Info made_;
    OpVector<uint8_t> line_;
    uint32_t left_ = 0, top_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_area_crop, Crop)
