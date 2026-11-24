// Compare text (task 134; the Check monitor's < ≤ > ≥ = ≠ on text): two texts by code points, as
// Sort orders texts (engine/item_order.h). A text is valid UTF-8, and UTF-8's byte order is its
// code points' order, so the texts' bytes are compared as unsigned bytes: the first that differs
// decides, and a text that is the start of the other is less. Windowed: both are read a span at a
// time, side by side, stopping at the first difference; a whole op in steps. The vectors are made
// by scripts/bitsmixer/check-oracle.py (Python's comparison of str, which is by code points).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <algorithm>
#include <cstring>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_compare_compare;

class CompareText : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& a = ctx.input(spec::inputs::a);
        const Value& b = ctx.input(spec::inputs::b);
        uint64_t common = std::min(a.size(), b.size());
        uint64_t stop = bytes >= common - pos_ ? common : pos_ + bytes;
        while (pos_ < stop) {
            ctx.checkCancel();
            SpanPin sa = a.span(pos_), sb = b.span(pos_);
            uint64_t n = std::min<uint64_t>(
                {stop - pos_, sa.start() + sa.size() - pos_, sb.start() + sb.size() - pos_});
            int c = std::memcmp(sa.data() + (pos_ - sa.start()), sb.data() + (pos_ - sb.start()),
                                static_cast<size_t>(n));
            if (c != 0) {
                finish(ctx, c < 0 ? -1 : 1);
                return true;
            }
            pos_ += n;
            ctx.progress.set(pos_, common);
        }
        if (pos_ < common) return false;
        finish(ctx, a.size() < b.size() ? -1 : a.size() > b.size() ? 1 : 0);
        return true;
    }

private:
    void finish(OpContext& ctx, int order) {
        bool yes = false;
        switch (spec::readParams(ctx.params).operation) {
        case spec::Operation::eq:
            yes = order == 0;
            break;
        case spec::Operation::ne:
            yes = order != 0;
            break;
        case spec::Operation::lt:
            yes = order < 0;
            break;
        case spec::Operation::le:
            yes = order <= 0;
            break;
        case spec::Operation::gt:
            yes = order > 0;
            break;
        case spec::Operation::ge:
            yes = order >= 0;
            break;
        }
        ctx.out(spec::outputs::out).put(yes ? 1 : 0);
    }

    uint64_t pos_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_compare_compare, CompareText)
