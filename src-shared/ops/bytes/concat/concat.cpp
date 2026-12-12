// Concat: the bytes of a, then the bytes of b. No standard; the vectors are made.
//
// A whole op with two inputs. It copies both through the rope a pinned piece at a time, in steps
// (WholeOp::step). Seekable: a window of the output reads a's bytes and then b's, with no pass;
// its size is the two sizes' sum (windowSize).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <algorithm>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_join_concat;

class Concat : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& a = ctx.input(spec::inputs::a);
        const Value& b = ctx.input(spec::inputs::b);
        uint64_t total = a.size() + b.size();
        ChunkSink& out = ctx.out(spec::outputs::out);
        uint64_t stop = total - pos_ > bytes ? pos_ + bytes : total;
        while (pos_ < stop) {
            ctx.checkCancel();
            bool inA = pos_ < a.size();
            const Value& v = inA ? a : b;
            uint64_t at = inA ? pos_ : pos_ - a.size();
            uint64_t limit = inA ? std::min(stop, a.size()) : stop;
            SpanPin span = v.span(at);
            auto n = static_cast<size_t>(
                std::min<uint64_t>(limit - pos_, span.start() + span.size() - at));
            out.write(span.data() + (at - span.start()), n);
            pos_ += n;
            ctx.progress.set(pos_, total);
        }
        return pos_ == total;
    }

    bool readWindow(OpContext& ctx, uint64_t offset, size_t n, uint8_t* dst) override {
        const Value& a = ctx.input(spec::inputs::a);
        const Value& b = ctx.input(spec::inputs::b);
        uint64_t total = a.size() + b.size();
        if (offset > total || n > total - offset) return false;
        if (offset < a.size()) {
            auto fromA = static_cast<size_t>(std::min<uint64_t>(n, a.size() - offset));
            a.read(offset, fromA, dst);
            b.read(0, n - fromA, dst + fromA);
        } else {
            b.read(offset - a.size(), n, dst);
        }
        return true;
    }

    int64_t windowSize(OpContext& ctx) override {
        return static_cast<int64_t>(ctx.input(spec::inputs::a).size() +
                                    ctx.input(spec::inputs::b).size());
    }

private:
    uint64_t pos_ = 0; // the output's bytes [0, pos_) are written
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_join_concat, Concat)
