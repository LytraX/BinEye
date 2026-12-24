// Encode image: a picture as a PNG that loses nothing (image/png_writer.h), a few rows a step.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"
#include "image/png_writer.h"

#include <algorithm>
#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_file_encode;
using image::PngColour;
using image::RowKind;

class EncodeImage : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!reader_) begin(ctx);
        const image::Info& info = reader_->info();
        for (uint64_t done = 0; y_ < info.height && done < bytes; done += line_.size()) {
            ctx.checkCancel();
            reader_->row(y_, 0, info.width, line_.data());
            arrange();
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
        PngColour colour = PngColour::Grey;
        uint8_t depth = 8;
        switch (reader_->kind()) {
        case RowKind::Grey8:
            oneBit_ = info.format == image::PixelFormat::Grey1;
            if (oneBit_) depth = 1;
            break;
        case RowKind::Grey16:
            depth = 16;
            break;
        case RowKind::Index8:
            colour = PngColour::Palette;
            break;
        case RowKind::Rgba16:
            depth = 16;
            [[fallthrough]];
        case RowKind::Rgba8:
            colour = image::hasAlpha(info) ? PngColour::Rgba : PngColour::Rgb;
            break;
        }
        wide_ = depth == 16;
        dropAlpha_ = colour == PngColour::Rgb;
        line_.resize(info.width * image::kindBytes(reader_->kind()));
        png_.emplace(ctx.out(spec::outputs::out), info.width, info.height, colour, depth,
                     reader_->palette());
    }

    // The reader's row as PNG lays it, in its place
    void arrange() {
        uint8_t* p = line_.data();
        const size_t n = line_.size();
        if (wide_)
            for (size_t i = 0; i < n; i += 2) std::swap(p[i], p[i + 1]);
        if (dropAlpha_) {
            const size_t rgb = wide_ ? 6 : 3, rgba = wide_ ? 8 : 4;
            for (size_t from = 0, to = 0; from < n; from += rgba, to += rgb)
                std::copy_n(p + from, rgb, p + to);
        }
        if (oneBit_) {
            for (size_t i = 0; i < n; i += 8) {
                uint8_t bits = 0;
                for (size_t k = 0; k < 8 && i + k < n; ++k)
                    if (p[i + k]) bits |= static_cast<uint8_t>(0x80 >> k);
                p[i / 8] = bits;
            }
        }
    }

    std::optional<image::RowReader> reader_;
    std::optional<image::PngWriter> png_;
    OpVector<uint8_t> line_;
    uint32_t y_ = 0;
    bool wide_ = false, dropAlpha_ = false, oneBit_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_file_encode, EncodeImage)
