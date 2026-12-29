// Encode image: a picture as a PNG that loses nothing (image/png_writer.h) or a BMP
// (image/bmp_writer.h), a few rows a step.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/bmp_writer.h"
#include "image/pixels.h"
#include "image/png_writer.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_file_encode;

class EncodeImage : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!reader_) begin(ctx);
        const image::Info& info = reader_->info();
        if (bmp_) {
            for (uint64_t done = 0; !bmp_->done() && done < bytes;) {
                ctx.checkCancel();
                done += bmp_->row();
                ctx.progress.set(++y_, info.height);
            }
            return bmp_->done();
        }
        for (uint64_t done = 0; y_ < info.height && done < bytes; done += line_.size()) {
            ctx.checkCancel();
            reader_->row(y_, 0, info.width, line_.data());
            layout_.arrange(line_.data(), line_.size());
            png_->row(line_.data());
            ctx.progress.set(++y_, info.height);
        }
        if (y_ < info.height) return false;
        png_->finish();
        return true;
    }

private:
    void begin(OpContext& ctx) {
        reader_.emplace(ctx.input().rope());
        const image::Info& info = reader_->info();
        const auto p = spec::readParams(ctx.params);
        if (p.format == spec::Format::bmp) {
            if (reader_->wide() && p.colours == spec::Colours::stop)
                throw InputError(spec::errors::deep);
            bmp_.emplace(ctx.out(spec::outputs::out), *reader_);
            return;
        }
        const bool oneBit = info.format == image::PixelFormat::Grey1;
        layout_ = image::PngLayout(reader_->kind(), oneBit, image::hasAlpha(info));
        line_.resize(info.width * image::kindBytes(reader_->kind()));
        png_.emplace(ctx.out(spec::outputs::out), info.width, info.height, layout_.colour(),
                     layout_.depth(), reader_->palette());
    }

    std::optional<image::RowReader> reader_;
    std::optional<image::PngWriter> png_;
    std::optional<image::BmpWriter> bmp_;
    OpVector<uint8_t> line_;
    image::PngLayout layout_;
    uint32_t y_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_file_encode, EncodeImage)
