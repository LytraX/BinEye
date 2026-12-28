// Compare images: two pictures of one size pixel by pixel, as the numbers they show: a palette by
// its colours, grey as three equal ones, 8 bits beside 16 as value × 257.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"
#include "record/record.h"
#include "record/tree_record.h"

#include "../rows.h"

#include <algorithm>
#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_compare_images;
using image::RowKind;
using image::RowReader;

class CompareImages : public picture::RowsOp {
    bool begin(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const RowReader& a = a_.emplace(ctx.input(spec::inputs::a).rope());
        const RowReader& b = b_.emplace(ctx.input(spec::inputs::b).rope());
        const image::Info &sizeA = a.info(), &sizeB = b.info();
        if (sizeA.width != sizeB.width || sizeA.height != sizeB.height)
            throw InputError(spec::errors::otherSize, {{"widthA", std::to_string(sizeA.width)},
                                                       {"heightA", std::to_string(sizeA.height)},
                                                       {"widthB", std::to_string(sizeB.width)},
                                                       {"heightB", std::to_string(sizeB.height)}});
        grey_ = isGrey(a) && isGrey(b);
        wide_ = a.wide() || b.wide();
        alpha_ = p.alpha;
        mask_ = p.shows == spec::Shows::mask;
        tolerance_ = static_cast<uint32_t>(p.tolerance);
        const RowKind values = wide_ ? RowKind::Grey16 : RowKind::Grey8;
        const RowKind colours = wide_ ? RowKind::Rgba16 : RowKind::Rgba8;
        made_ = picture::packedAs(grey_ || mask_ ? values : colours, sizeA.width, sizeA.height);
        if (!grey_ && !mask_) made_.flags |= image::kOpaque;
        rows_ = sizeA.height;
        const size_t line = sizeA.width * image::kindBytes(grey_ ? values : colours);
        lineA_.resize(line);
        lineB_.resize(line);
        narrow_.resize(wide_ ? line / 2 : 0);
        shown_.resize(static_cast<size_t>(made_.rowBytes));
        same_.resize(shown_.size());
        if (!grey_ && !mask_)
            for (size_t channel = wide_ ? 2 : 1, at = 3 * channel; at < same_.size();
                 at += 4 * channel)
                std::memset(same_.data() + at, 255, channel);
        return true;
    }

    static bool isGrey(const RowReader& r) {
        return r.kind() == RowKind::Grey8 || r.kind() == RowKind::Grey16;
    }

    void read(RowReader& from, uint32_t y, OpVector<uint8_t>& to) {
        const uint32_t n = made_.width;
        uint8_t* at = wide_ && !from.wide() ? narrow_.data() : to.data();
        grey_ ? from.row(y, 0, n, at) : from.rgba(y, 0, n, at);
        if (at == to.data()) return;
        // v × 257 has the byte twice
        for (size_t i = 0; i < narrow_.size(); ++i) to[i * 2] = to[i * 2 + 1] = narrow_[i];
    }

    uint64_t row(OpContext& ctx, uint32_t y) override {
        read(*a_, y, lineA_);
        read(*b_, y, lineB_);
        ChunkSink& out = ctx.out(spec::outputs::picture);
        if (std::memcmp(lineA_.data(), lineB_.data(), lineA_.size()) == 0) {
            out.write(same_.data(), same_.size());
        } else {
            wide_ ? compareAs<uint16_t>(y) : compareAs<uint8_t>(y);
            out.write(shown_.data(), shown_.size());
        }
        return lineA_.size() * 2;
    }

    template <typename Channel>
    void compareAs(uint32_t y) {
        grey_   ? compare<Channel, 1, 1>(y)
        : mask_ ? compare<Channel, 4, 1>(y)
                : compare<Channel, 4, 4>(y);
    }

    // `Of` channels a pixel, into a picture of `Into`
    template <typename Channel, size_t Of, size_t Into>
    void compare(uint32_t y) {
        constexpr Channel kMost = static_cast<Channel>(~Channel{0});
        const uint8_t *a = lineA_.data(), *b = lineB_.data();
        uint8_t* to = shown_.data();
        const uint32_t n = made_.width, tolerance = tolerance_;
        uint32_t largest = 0, count = 0, first = n, last = 0;
        for (uint32_t x = 0; x < n; ++x) {
            Channel va[Of], vb[Of], away[Of];
            std::memcpy(va, a + x * sizeof va, sizeof va);
            std::memcpy(vb, b + x * sizeof vb, sizeof vb);
            uint32_t most = 0;
            for (size_t c = 0; c < Of; ++c) {
                away[c] = static_cast<Channel>(va[c] > vb[c] ? va[c] - vb[c] : vb[c] - va[c]);
                if (c < 3 || alpha_) most = std::max<uint32_t>(most, away[c]);
            }
            largest = std::max(largest, most);
            const bool differs = most > tolerance;
            if (differs) {
                ++count;
                first = std::min(first, x);
                last = x;
            }
            if (mask_) {
                const Channel white = differs ? kMost : Channel{0};
                std::memcpy(to + x * sizeof white, &white, sizeof white);
            } else if constexpr (Of == Into) {
                if constexpr (Of == 4) away[3] = kMost;
                std::memcpy(to + x * sizeof away, away, sizeof away);
            }
        }
        largest_ = std::max(largest_, largest);
        if (!count) return;
        if (!different_) top_ = y;
        bottom_ = y;
        different_ += count;
        left_ = std::min(left_, first);
        right_ = std::max(right_, last);
    }

    void end(OpContext& ctx) override {
        ctx.out(spec::outputs::same).put(different_ ? 0 : 1);
        writeNumber(ctx.out(spec::outputs::different), different_);
        writeNumber(ctx.out(spec::outputs::largest), largest_);
        picture::finish(ctx.out(spec::outputs::picture), made_);
        // A rectangle of nothing would be all of the picture in Crop
        if (!different_) {
            ctx.failOutput(spec::outputs::where, InputError(spec::errors::nothingDiffers));
            return;
        }
        record::TreeRecord where(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder b(where);
        b.beginRoot(0, 0);
        b.number("left", left_);
        b.number("top", top_);
        b.number("width", right_ - left_ + 1);
        b.number("height", bottom_ - top_ + 1);
        b.end();
        where.finish(ctx.out(spec::outputs::where), b.item());
    }

    static void writeNumber(ChunkSink& out, uint64_t n) {
        const auto value = record::numberValue(std::to_string(n)).value;
        out.write(value.data(), value.size());
    }

    std::optional<RowReader> a_, b_;
    image::Info made_;
    // Both rows as they are compared, one before it is widened, the picture's, and its row where
    // nothing differs
    OpVector<uint8_t> lineA_, lineB_, narrow_, shown_, same_;
    uint64_t different_ = 0;
    uint32_t largest_ = 0, tolerance_ = 0;
    uint32_t left_ = UINT32_MAX, top_ = 0, right_ = 0, bottom_ = 0;
    bool grey_ = false, wide_ = false, alpha_ = true, mask_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_compare_images, CompareImages)
