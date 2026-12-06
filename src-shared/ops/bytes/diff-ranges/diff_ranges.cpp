// The Diff monitor's byte diff (internal: the page adds it for a Diff monitor in Bytes, it isn't in
// the picker): where two values differ, compared at the same offset (no insertions), so a byte
// that moved counts as a difference. Four outputs:
// - Ranges: the differing ranges in order, 16 bytes each: the first differing byte's offset and
//   the offset past the last one, two u64 LE. Two runs of differing bytes closer than kJoin bytes
//   are one range, so a range is never shorter than the gap that would split it, and the records
//   stay few however the differences fall (the view shows rows of 16 bytes). Only the common
//   length is compared: what one value has past the other's end is the summary's;
// - Summary (internal): a's size, b's size, the ranges and the differing bytes in the common
//   length, four u64 LE;
// - Same: true when the sizes are equal and no byte differs;
// - Changes: the ranges, and one more when the sizes differ (what's past the shorter one's end).
//
// Windowed and seekable by records: the values are read a span at a time, side by side, never
// whole, and a range is written as soon as it ends, so the page reads range k at 16k while the
// rest is still compared. A whole op in steps of about `bytes` a step; memory doesn't grow with
// the values. The vectors are made by scripts/bitsmixer/diff-oracle.py.
//
// The gates (textA, textB: a Diff in Auto, the detections' verdicts): wired and all true, both
// values read as text and the line diff answers; this one reads nothing and gives no ranges.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <algorithm>
#include <cstring>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_diff_ranges;

// Differing runs closer than this are one range: a hex row
constexpr uint64_t kJoin = 16;

void putU64(SinkWriter& w, uint64_t v) {
    for (int i = 0; i < 8; ++i) w.put(static_cast<uint8_t>(v >> (8 * i)));
}

void writeNumber(ChunkSink& out, uint64_t n) {
    std::vector<uint8_t> mag;
    for (uint64_t c = n; c; c >>= 8) mag.push_back(static_cast<uint8_t>(c));
    std::vector<uint8_t> v;
    number::writeInteger(mag, false, v);
    out.write(v.data(), v.size());
}

class DiffRanges : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!checked_) {
            checked_ = true;
            bool wired = false, text = true;
            for (size_t gate : {spec::inputs::textA, spec::inputs::textB}) {
                const Value& g = ctx.input(gate);
                if (!g.present()) continue;
                wired = true;
                uint8_t on = 0;
                if (g.size()) g.read(0, 1, &on);
                if (!on) text = false;
            }
            gated_ = wired && text;
        }
        if (gated_) {
            finish(ctx, 0, 0);
            return true;
        }
        const Value& a = ctx.input(spec::inputs::a);
        const Value& b = ctx.input(spec::inputs::b);
        uint64_t common = std::min(a.size(), b.size());
        uint64_t stop = bytes >= common - pos_ ? common : pos_ + bytes;
        {
            SinkWriter w(ctx.out(spec::outputs::out));
            scan(ctx, a, b, stop, common, w);
            w.flush();
        }
        if (pos_ < common) return false;
        finish(ctx, a.size(), b.size());
        return true;
    }

private:
    void scan(OpContext& ctx, const Value& a, const Value& b, uint64_t stop, uint64_t common,
              SinkWriter& w) {
        while (pos_ < stop) {
            ctx.checkCancel();
            SpanPin sa = a.span(pos_), sb = b.span(pos_);
            uint64_t n = std::min<uint64_t>(
                {stop - pos_, sa.start() + sa.size() - pos_, sb.start() + sb.size() - pos_});
            const uint8_t* pa = sa.data() + (pos_ - sa.start());
            const uint8_t* pb = sb.data() + (pos_ - sb.start());
            // 64-byte blocks: equal ones cost a memcmp, a differing one is read byte by byte
            uint64_t k = 0;
            while (k < n) {
                uint64_t m = std::min<uint64_t>(64, n - k);
                if (std::memcmp(pa + k, pb + k, static_cast<size_t>(m)) == 0) {
                    k += m;
                    continue;
                }
                for (uint64_t e = k + m; k < e; ++k)
                    if (pa[k] != pb[k]) differs(w, pos_ + k);
            }
            pos_ += n;
            ctx.progress.set(pos_, common);
        }
    }

    // A differing byte at `at`: it extends the open range, or closes it and opens another
    void differs(SinkWriter& w, uint64_t at) {
        ++bytes_;
        if (open_ && at - end_ < kJoin) {
            end_ = at + 1;
            return;
        }
        if (open_) emit(w);
        open_ = true;
        start_ = at;
        end_ = at + 1;
    }

    void emit(SinkWriter& w) {
        putU64(w, start_);
        putU64(w, end_);
        ++ranges_;
    }

    void finish(OpContext& ctx, uint64_t sizeA, uint64_t sizeB) {
        {
            SinkWriter w(ctx.out(spec::outputs::out));
            if (open_) emit(w);
            open_ = false;
            w.flush();
        }
        {
            SinkWriter s(ctx.out(spec::outputs::summary));
            putU64(s, sizeA);
            putU64(s, sizeB);
            putU64(s, ranges_);
            putU64(s, bytes_);
            s.flush();
        }
        ctx.out(spec::outputs::same).put(!gated_ && sizeA == sizeB && ranges_ == 0 ? 1 : 0);
        writeNumber(ctx.out(spec::outputs::changes), ranges_ + (sizeA != sizeB ? 1 : 0));
    }

    uint64_t pos_ = 0;
    bool checked_ = false, gated_ = false;
    bool open_ = false;
    uint64_t start_ = 0, end_ = 0, ranges_ = 0, bytes_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_diff_ranges, DiffRanges)
