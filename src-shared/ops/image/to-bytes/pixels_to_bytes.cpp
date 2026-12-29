// Pixels to bytes: a picture's rows as they lie, shared, never copied, or written in the format
// asked for (image/row_writer.h). A palette isn't part of them.
#include "../rows.h"
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"
#include "image/row_writer.h"

#include <algorithm>
#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_raw_to_bytes;
using image::PixelFormat;

class PixelsToBytes : public picture::PiecesOp {
    bool begin(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const Rope& in = ctx.input().rope();
        reader_.emplace(in);
        const image::Info& info = reader_->info();
        if (p.format == spec::Format::asIs) {
            ctx.out(spec::outputs::out)
                .appendShared(
                    in.slice(info.pixels, info.pixels + image::rowsLength(info, in.size())));
            return false;
        }
        format_ = picture::kRawFormats[static_cast<size_t>(p.format) - 1];
        const uint64_t packed = image::packedRow(format_, info.width);
        const uint64_t rowBytes = p.stride == spec::Stride::fixed
                                      ? static_cast<uint64_t>(p.rowBytes)
                                  : p.stride == spec::Stride::four ? (packed + 3) / 4 * 4
                                                                   : packed;
        if (rowBytes < packed)
            throw InputError(spec::errors::shortRow, {{"needed", std::to_string(packed)},
                                                      {"rowBytes", std::to_string(rowBytes)}});
        padding_ = rowBytes - packed;
        bottomUp_ = p.bottomUp;
        line_.resize(static_cast<size_t>(packed));
        writer_.emplace(*reader_, format_);
        return true;
    }

    // A row's pixels, or a part of the padding after it: a row can be 4 GiB long
    uint64_t piece(OpContext& ctx) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        const uint32_t height = reader_->info().height;
        uint64_t done = 0;
        if (!paddingLeft_) {
            const uint32_t y = bottomUp_ ? height - 1 - row_ : row_;
            if (const auto x = writer_->row(y, line_.data())) refuse(ctx, *x, y);
            out.write(line_.data(), line_.size());
            done = line_.size();
            paddingLeft_ = padding_;
        }
        static constexpr uint8_t kZeros[1 << 16] = {};
        const auto zeros = static_cast<size_t>(std::min<uint64_t>(paddingLeft_, sizeof kZeros));
        out.write(kZeros, zeros);
        paddingLeft_ -= zeros;
        if (!paddingLeft_) {
            ctx.progress.set(++row_, height);
            ended_ = row_ == height;
        }
        return done + zeros;
    }

    void end(OpContext&) override {}

    // Names the first pixel from the top that the format can't hold; rows written from the bottom
    // up haven't seen those above
    [[noreturn]] void refuse(OpContext& ctx, uint32_t x, uint32_t y) {
        if (bottomUp_) {
            for (uint32_t above = 0; above < y; ++above) {
                ctx.checkCancel();
                if (const auto first = writer_->row(above, line_.data())) {
                    x = *first;
                    y = above;
                    break;
                }
            }
        }
        throw InputError(
            format_ == PixelFormat::Grey1 ? spec::errors::notBlackWhite : spec::errors::notGrey,
            {{"x", std::to_string(x)}, {"y", std::to_string(y)}});
    }

    std::optional<image::RowReader> reader_;
    std::optional<image::RowWriter> writer_;
    OpVector<uint8_t> line_;
    PixelFormat format_ = PixelFormat::Rgba8;
    uint64_t padding_ = 0, paddingLeft_ = 0;
    uint32_t row_ = 0;
    bool bottomUp_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_raw_to_bytes, PixelsToBytes)
