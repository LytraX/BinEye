// Slice: the input's bytes [start, start + length), or [start, end). No standard; the vectors are
// made. A range that doesn't fit is an error with the numbers, never a shorter value.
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
    // The range [b, e) in the input, checked
    static void range(OpContext& ctx, uint64_t& b, uint64_t& e) {
        auto p = spec::readParams(ctx.params);
        uint64_t size = ctx.input(spec::inputs::in).size();
        b = static_cast<uint64_t>(p.start);
        if (b > size) {
            throw InputError(spec::errors::startPastEnd,
                             {{"start", std::to_string(b)}, {"size", std::to_string(size)}});
        }
        if (p.toEnd) {
            e = size;
            return;
        }
        e = b + static_cast<uint64_t>(p.length);
        if (e > size) {
            throw InputError(spec::errors::endPastEnd,
                             {{"end", std::to_string(e)}, {"size", std::to_string(size)}});
        }
    }

    bool started_ = false;
    uint64_t begin_ = 0, end_ = 0, pos_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_range_slice, Slice)
