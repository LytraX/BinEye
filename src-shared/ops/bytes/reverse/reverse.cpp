// Reverse: the last unit first. No standard; the vectors are made.
//
// A whole op: the first output byte is the input's last. It reads its input from the end, a pinned
// piece at a time, so it runs over a rope of any size under the budget (the store spills what it
// can't keep). Seekable: a window of the output maps straight to a range of the input, with no
// pass (readWindow).
#include "bm_ops_gen.h"
#include "core/op.h"

#include <algorithm>
#include <cstring>
#include <vector>

namespace {

using namespace bm;
namespace spec = bm::ops::bytes_order_reverse;

class Reverse : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
        ChunkSink& out = ctx.out(spec::outputs::out);
        uint64_t size = in.size();
        auto unit = static_cast<size_t>(p.unit);
        check(size, unit);
        if (unit == 1) {
            reverseBytes(ctx, in, out);
            return;
        }
        // Units of 2 to 64 bytes: a unit can cross a piece boundary, so each is read whole
        uint8_t buf[64];
        uint64_t done = 0;
        for (uint64_t pos = size; pos > 0; pos -= unit) {
            in.read(pos - unit, unit, buf);
            out.write(buf, unit);
            done += unit;
            if ((done & ((1u << 20) - 1)) < unit) {
                ctx.checkCancel();
                ctx.progress.set(done, size);
            }
        }
    }

    bool readWindow(OpContext& ctx, uint64_t offset, size_t n, uint8_t* dst) override {
        auto p = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
        uint64_t size = in.size();
        auto unit = static_cast<uint64_t>(p.unit);
        check(size, unit);
        if (offset > size || n > size - offset) return false;
        if (n == 0) return true;
        // The output's units [u0, u1] come from the input's units [count-1-u1, count-1-u0]
        uint64_t count = size / unit, u0 = offset / unit, u1 = (offset + n - 1) / unit;
        uint64_t srcStart = (count - 1 - u1) * unit, srcEnd = (count - u0) * unit;
        std::vector<uint8_t> src(static_cast<size_t>(srcEnd - srcStart));
        in.read(srcStart, src.size(), src.data());
        for (size_t k = 0; k < n; ++k) {
            uint64_t o = offset + k, u = o / unit, w = o % unit;
            uint64_t from = (count - 1 - u) * unit + w;
            dst[k] = src[static_cast<size_t>(from - srcStart)];
        }
        return true;
    }

private:
    static void check(uint64_t size, uint64_t unit) {
        if (size % unit) {
            throw InputError(spec::errors::notWholeUnits,
                             {{"size", std::to_string(size)}, {"unit", std::to_string(unit)}});
        }
    }

    // Unit 1: each pinned piece of the input, from the last, reversed into the sink's chunks
    static void reverseBytes(OpContext& ctx, const Value& in, ChunkSink& out) {
        uint64_t size = in.size(), pos = size;
        while (pos > 0) {
            ctx.checkCancel();
            SpanPin span = in.span(pos - 1);
            // The bytes [span.start(), pos) of this piece, last first
            auto left = static_cast<size_t>(pos - span.start());
            const uint8_t* src = span.data() + left;
            while (left) {
                size_t room;
                uint8_t* dst = out.space(room);
                size_t take = std::min(room, left);
                for (size_t i = 0; i < take; ++i) dst[i] = *--src;
                out.commit(take);
                left -= take;
            }
            pos = span.start();
            ctx.progress.set(size - pos, size);
        }
    }
};

} // namespace

BM_OP(bytes_order_reverse, Reverse)
// task 108: a scratch change to one op, reverted
