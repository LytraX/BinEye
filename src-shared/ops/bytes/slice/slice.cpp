// Slice: the input's bytes [start, start + length), or [start, end). Since task 141 fix 1 by
// Python's rule for b[start:end], as Slice list's: a negative start counts from the end, a
// negative length stops that many bytes before the end, and an index past either end stops there,
// so a range that holds nothing is empty, never an error. The vectors are Python's slices
// (op-oracle.py). A negative value needs the input's size: a run and a seek (readWindow) both see
// the input whole, so it's always known.
//
// A whole op, since its output's size needs the input's. It copies the range through the rope a
// pinned piece at a time, in steps (WholeOp::step), so it runs on a value of any size under the
// budget. Seekable: a window of the output is the same window of the input, read with no pass;
// its size is the range's (windowSize).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <algorithm>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_range_slice;

class Slice : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!started_) {
            range(ctx, begin_, end_);
            pos_ = begin_;
            started_ = true;
        }
        const Value& in = ctx.input(spec::inputs::in);
        ChunkSink& out = ctx.out(spec::outputs::out);
        uint64_t stop = end_ - pos_ > bytes ? pos_ + bytes : end_;
        while (pos_ < stop) {
            ctx.checkCancel();
            SpanPin span = in.span(pos_);
            auto n =
                static_cast<size_t>(std::min<uint64_t>(stop, span.start() + span.size()) - pos_);
            out.write(span.data() + (pos_ - span.start()), n);
            pos_ += n;
            ctx.progress.set(pos_ - begin_, end_ - begin_);
        }
        return pos_ == end_;
    }

    bool readWindow(OpContext& ctx, uint64_t offset, size_t n, uint8_t* dst) override {
        uint64_t b = 0, e = 0;
        range(ctx, b, e);
        if (offset > e - b || n > e - b - offset) return false;
        ctx.input(spec::inputs::in).read(b + offset, n, dst);
        return true;
    }

    int64_t windowSize(OpContext& ctx) override {
        uint64_t b = 0, e = 0;
        range(ctx, b, e);
        return static_cast<int64_t>(e - b);
    }

private:
    // An index as Python takes it: from the end when negative, then within [0, size]
    static uint64_t at(int64_t i, uint64_t size) {
        if (i < 0) {
            uint64_t back = static_cast<uint64_t>(-(i + 1)) + 1;
            return back >= size ? 0 : size - back;
        }
        return std::min<uint64_t>(static_cast<uint64_t>(i), size);
    }

    // The range [b, e) in the input
    static void range(OpContext& ctx, uint64_t& b, uint64_t& e) {
        auto p = spec::readParams(ctx.params);
        uint64_t size = ctx.input(spec::inputs::in).size();
        b = at(p.start, size);
        if (p.toEnd) {
            e = size;
        } else if (p.length < 0) {
            e = at(p.length, size);
        } else {
            auto n = static_cast<uint64_t>(p.length);
            e = n >= size - b ? size : b + n;
        }
        if (e < b) e = b;
    }

    bool started_ = false;
    uint64_t begin_ = 0, end_ = 0, pos_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_range_slice, Slice)
