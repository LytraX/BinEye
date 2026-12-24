// The picture an Image view draws at Fit: RGBA 8, at most kSide pixels a side. A larger one is made
// smaller by a whole number, k: each pixel is the mean of k × k, its colour weighed by alpha, so
// what a transparent pixel hides doesn't tint its neighbours. It says when no pixel shows (kClear).
// Only for the screen.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include <algorithm>
#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_view_fit;

constexpr uint32_t kSide = 2048;

class ViewFit : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!reader_) begin(ctx);
        const image::Info& info = reader_->info();
        ChunkSink& out = ctx.out(spec::outputs::out);
        for (uint64_t done = 0; y_ < info.height && done < bytes; done += line_.size()) {
            ctx.checkCancel();
            reader_->rgba8(y_, 0, info.width, line_.data());
            clear_ = clear_ && !reader_->shows(y_);
            ++y_;
            if (k_ == 1) {
                out.write(line_.data(), line_.size());
            } else {
                add();
                if (y_ % k_ == 0 || y_ == info.height) mean(out);
            }
            ctx.progress.set(y_, info.height);
        }
        if (y_ < info.height) return false;
        image::Info made;
        made.width = width_;
        made.height = (info.height + k_ - 1) / k_;
        made.rowBytes = uint64_t{width_} * 4;
        if (clear_) made.flags |= image::kClear;
        uint8_t trailer[image::kTrailer];
        image::writeTrailer(trailer, made);
        out.write(trailer, sizeof trailer);
        return true;
    }

private:
    struct Sum {
        uint64_t r = 0, g = 0, b = 0, a = 0;
    };

    void begin(OpContext& ctx) {
        reader_.emplace(ctx.input().rope());
        const image::Info& info = reader_->info();
        k_ = (std::max(info.width, info.height) + kSide - 1) / kSide;
        width_ = (info.width + k_ - 1) / k_;
        line_.resize(size_t{info.width} * 4);
        if (k_ > 1) sums_.resize(width_);
    }

    void add() {
        const uint32_t width = reader_->info().width;
        const uint8_t* p = line_.data();
        for (uint32_t x = 0, at = 0; x < width; x += k_, ++at) {
            const uint32_t n = std::min(k_, width - x);
            // k is at most 48,829 (100 megapixels in one row), so these fit
            uint64_t r = 0, g = 0, b = 0, a = 0;
            for (uint32_t i = 0; i < n; ++i, p += 4) {
                r += uint32_t{p[0]} * p[3];
                g += uint32_t{p[1]} * p[3];
                b += uint32_t{p[2]} * p[3];
                a += p[3];
            }
            Sum& s = sums_[at];
            s.r += r, s.g += g, s.b += b, s.a += a;
        }
        ++rows_;
    }

    void mean(ChunkSink& out) {
        const uint32_t width = reader_->info().width;
        for (uint32_t at = 0; at < width_; ++at) {
            Sum& s = sums_[at];
            const uint64_t n = uint64_t{std::min(k_, width - at * k_)} * rows_;
            const uint64_t a = s.a, half = a / 2;
            const uint8_t px[4] = {static_cast<uint8_t>(a ? (s.r + half) / a : 0),
                                   static_cast<uint8_t>(a ? (s.g + half) / a : 0),
                                   static_cast<uint8_t>(a ? (s.b + half) / a : 0),
                                   static_cast<uint8_t>((a + n / 2) / n)};
            out.write(px, 4);
            s = {};
        }
        rows_ = 0;
    }

    std::optional<image::RowReader> reader_;
    OpVector<uint8_t> line_;
    OpVector<Sum> sums_;
    uint32_t k_ = 1, width_ = 0, y_ = 0;
    uint32_t rows_ = 0; // in sums_
    bool clear_ = true;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_view_fit, ViewFit)
