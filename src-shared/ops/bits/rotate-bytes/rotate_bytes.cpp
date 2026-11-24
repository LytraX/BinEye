// Rotate bytes: the whole value rotated by n bytes; left, output byte i is input byte
// (i + n) mod size; right, (i - n) mod size. No standard; the vectors are made.
//
// A whole op, since the first output byte can be the input's last. It copies two ranges of the
// input through the rope, a pinned piece at a time, in steps (WholeOp::step). Seekable: a window
// of the output is at most two ranges of the input, read with no pass.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <algorithm>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bits_rotate_bytes;

class RotateBytes : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        uint64_t size = in.size();
        if (!started_) {
            shift_ = shiftOf(ctx, size);
            started_ = true;
        }
        ChunkSink& out = ctx.out(spec::outputs::out);
        uint64_t stop = size - done_ > bytes ? done_ + bytes : size;
        while (done_ < stop) {
            ctx.checkCancel();
            // Output byte done_ is input byte (done_ + shift_) mod size; the run goes to the end of
            // the input, or of the step
            uint64_t from = (done_ + shift_) % size;
            SpanPin span = in.span(from);
            uint64_t run = std::min({stop - done_, span.start() + span.size() - from, size - from});
            out.write(span.data() + (from - span.start()), static_cast<size_t>(run));
            done_ += run;
            ctx.progress.set(done_, size);
        }
        return done_ == size;
    }

    bool readWindow(OpContext& ctx, uint64_t offset, size_t n, uint8_t* dst) override {
        const Value& in = ctx.input(spec::inputs::in);
        uint64_t size = in.size();
        if (offset > size || n > size - offset) return false;
        if (!n) return true;
        uint64_t from = (offset + shiftOf(ctx, size)) % size;
        auto first = static_cast<size_t>(std::min<uint64_t>(n, size - from));
        in.read(from, first, dst);
        in.read(0, n - first, dst + first);
        return true;
    }

private:
    // The left shift in bytes, 0 to size - 1
    static uint64_t shiftOf(OpContext& ctx, uint64_t size) {
        if (size == 0) return 0;
        auto p = spec::readParams(ctx.params);
        uint64_t n = static_cast<uint64_t>(p.amount) % size;
        return p.direction == spec::Direction::left ? n : (size - n) % size;
    }

    bool started_ = false;
    uint64_t shift_ = 0, done_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bits_rotate_bytes, RotateBytes)
