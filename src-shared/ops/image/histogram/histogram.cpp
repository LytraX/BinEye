// Histogram: how many pixels have each value, for every channel of a picture.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "image/pixels.h"
#include "record/record.h"

#include "../rows.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_analyse_histogram;
using image::RowKind;

class Histogram : public picture::RowsOp {
    bool begin(OpContext& ctx) override {
        const image::RowReader& in = reader_.emplace(ctx.input().rope());
        rows_ = in.info().height;
        line_.resize(in.info().width * image::kindBytes(in.kind()));
        return true;
    }

    uint64_t row(OpContext& ctx, uint32_t y) override {
        (void)ctx;
        const uint32_t n = reader_->info().width;
        reader_->row(y, 0, n, line_.data());
        const uint8_t* p = line_.data();
        switch (reader_->kind()) {
        case RowKind::Grey8:
        case RowKind::Index8:
            count<1, 1>(p, n);
            break;
        case RowKind::Grey16: // a value's upper byte is its second
            count<1, 2>(p + 1, n);
            break;
        case RowKind::Rgba8:
            count<4, 1>(p, n);
            break;
        case RowKind::Rgba16:
            count<4, 2>(p + 1, n);
            break;
        }
        return line_.size();
    }

    // Neighbouring pixels are often equal: two tables, so that one doesn't wait for the other's
    template <size_t Channels, size_t Step>
    void count(const uint8_t* p, uint32_t n) {
        for (uint32_t x = 0; x < n; ++x)
            for (size_t c = 0; c < Channels; ++c) ++counts_[x & 1][c][p[(x * Channels + c) * Step]];
    }

    void end(OpContext& ctx) override {
        uint64_t all[4][256];
        for (size_t c = 0; c < 4; ++c)
            for (size_t v = 0; v < 256; ++v)
                all[c][v] = uint64_t{counts_[0][c][v]} + counts_[1][c][v];
        const RowKind kind = reader_->kind();
        const bool grey = kind == RowKind::Grey8 || kind == RowKind::Grey16;
        const bool index = kind == RowKind::Index8;
        const bool alpha = index || image::hasAlpha(reader_->info());
        const auto refuse = [&](size_t output, const ErrorId& why) {
            ctx.failOutput(output, InputError(why));
        };
        grey ? write(ctx, spec::outputs::grey, all[0])
             : refuse(spec::outputs::grey, spec::errors::notGrey);
        index ? write(ctx, spec::outputs::index, all[0])
              : refuse(spec::outputs::index, spec::errors::noPalette);
        if (index) {
            const std::vector<uint8_t>& palette = reader_->palette();
            uint64_t ofIndex[256];
            std::memcpy(ofIndex, all[0], sizeof ofIndex);
            std::memset(all, 0, sizeof all);
            for (size_t i = 0; i < palette.size(); ++i) all[i % 4][palette[i]] += ofIndex[i / 4];
        }
        static_assert(spec::outputs::red == 0 && spec::outputs::green == 1 &&
                      spec::outputs::blue == 2 && spec::outputs::alpha == 3);
        // A grey picture is its red, its green and its blue
        for (size_t c = 0; c < 3; ++c) write(ctx, c, all[grey ? 0 : c]);
        alpha ? write(ctx, spec::outputs::alpha, all[3])
              : refuse(spec::outputs::alpha, spec::errors::noAlpha);
    }

    static void write(OpContext& ctx, size_t output, const uint64_t* counts) {
        ChunkSink& out = ctx.out(output);
        list::Builder list(ctx.store(), out, ValueType::Number);
        uint64_t at = 0;
        for (size_t v = 0; v < 256; ++v) {
            const auto number = record::numberValue(std::to_string(counts[v])).value;
            out.write(number.data(), number.size());
            list.add(at, number.size());
            at += number.size();
        }
        list.finish();
    }

    std::optional<image::RowReader> reader_;
    OpVector<uint8_t> line_;
    uint32_t counts_[2][4][256] = {}; // a picture has at most 100,000,000 pixels
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_analyse_histogram, Histogram)
