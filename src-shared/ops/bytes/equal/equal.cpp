// Equal (task 134; the Check monitor's = and ≠ on bytes and text): whether two values are the same
// bytes. Two outputs:
// - Equal: true or false;
// - Same for (internal: the op node doesn't draw it; the Check monitor reads it for its words,
//   "differ at byte 0x1F4"): how many bytes from the start the two share, which is where they
//   first differ, the shorter one's size when it's the start of the other, or their size when
//   they're equal. Always a fact about the two values, never a made-up offset, and it never fails,
//   so Equal runs per item on lists by the lifting rule like any single-value op.
//
// Windowed: both values are read a span at a time, side by side, never whole, and the run stops at
// the first difference. A whole op in steps of about `bytes` a step. Sizes that differ decide
// Equal at once, but the common start is still read for Same for. The vectors are made by
// scripts/bitsmixer/check-oracle.py (Python's == on bytes and its own loop for the common start).
//
// Ignore ASCII case (task 141 fix 1): the bytes A–Z match a–z, and nothing else (bytes aren't
// text). The run compares 64-byte blocks with memcmp and folds only a block that differs, so
// equal bytes cost what they did; Same for is where they first differ once folded.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_test_equal;

constexpr std::array<uint8_t, 256> kLowerAscii = [] {
    std::array<uint8_t, 256> t{};
    for (int c = 0; c < 256; ++c) t[c] = static_cast<uint8_t>(c >= 'A' && c <= 'Z' ? c + 32 : c);
    return t;
}();

// Where a and b first differ with A–Z folded, or n
uint64_t foldedMismatch(const uint8_t* a, const uint8_t* b, uint64_t n) {
    uint64_t k = 0;
    while (k < n) {
        uint64_t m = std::min<uint64_t>(64, n - k);
        if (std::memcmp(a + k, b + k, static_cast<size_t>(m)) != 0) {
            for (uint64_t e = k + m; k < e; ++k)
                if (kLowerAscii[a[k]] != kLowerAscii[b[k]]) return k;
        } else {
            k += m;
        }
    }
    return n;
}

class Equal : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!started_) {
            fold_ = spec::readParams(ctx.params).ignoreCase;
            started_ = true;
        }
        const Value& a = ctx.input(spec::inputs::a);
        const Value& b = ctx.input(spec::inputs::b);
        uint64_t common = std::min(a.size(), b.size());
        uint64_t stop = bytes >= common - pos_ ? common : pos_ + bytes;
        while (pos_ < stop) {
            ctx.checkCancel();
            SpanPin sa = a.span(pos_), sb = b.span(pos_);
            uint64_t n = std::min<uint64_t>(
                {stop - pos_, sa.start() + sa.size() - pos_, sb.start() + sb.size() - pos_});
            const uint8_t* pa = sa.data() + (pos_ - sa.start());
            const uint8_t* pb = sb.data() + (pos_ - sb.start());
            if (fold_) {
                uint64_t k = foldedMismatch(pa, pb, n);
                if (k < n) {
                    finish(ctx, false, pos_ + k);
                    return true;
                }
            } else if (std::memcmp(pa, pb, static_cast<size_t>(n)) != 0) {
                uint64_t k = 0;
                while (pa[k] == pb[k]) ++k;
                finish(ctx, false, pos_ + k);
                return true;
            }
            pos_ += n;
            ctx.progress.set(pos_, common);
        }
        if (pos_ < common) return false;
        // No difference in the common start: equal when the sizes are
        finish(ctx, a.size() == b.size(), common);
        return true;
    }

private:
    void finish(OpContext& ctx, bool equal, uint64_t same) {
        ctx.out(spec::outputs::out).put(equal ? 1 : 0);
        std::vector<uint8_t> mag;
        for (uint64_t c = same; c; c >>= 8) mag.push_back(static_cast<uint8_t>(c));
        std::vector<uint8_t> v;
        number::writeInteger(mag, false, v);
        ctx.out(spec::outputs::same).write(v.data(), v.size());
    }

    uint64_t pos_ = 0;
    bool started_ = false, fold_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_test_equal, Equal)
