// Pattern: byte i is pattern[i mod its length], for `size` bytes. No standard; the vectors are
// made.
//
// A whole op with no input, in steps (WholeOp::step). Seekable: a window is computed from its
// offset alone; its size is the size parameter (windowSize).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::generate_fill_pattern;

class Pattern : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        auto p = spec::readParams(ctx.params);
        auto size = static_cast<uint64_t>(p.size);
        ChunkSink& out = ctx.out(spec::outputs::out);
        uint64_t stop = size - done_ > bytes ? done_ + bytes : size;
        while (done_ < stop) {
            ctx.checkCancel();
            size_t room;
            uint8_t* dst = out.space(room);
            auto take = static_cast<size_t>(stop - done_ < room ? stop - done_ : room);
            fill(p.pattern, done_, take, dst);
            out.commit(take);
            done_ += take;
            ctx.progress.set(done_, size);
        }
        return done_ == size;
    }

    bool readWindow(OpContext& ctx, uint64_t offset, size_t n, uint8_t* dst) override {
        auto p = spec::readParams(ctx.params);
        auto size = static_cast<uint64_t>(p.size);
        if (offset > size || n > size - offset) return false;
        fill(p.pattern, offset, n, dst);
        return true;
    }

    int64_t windowSize(OpContext& ctx) override { return spec::readParams(ctx.params).size; }

private:
    static void fill(const std::vector<uint8_t>& pattern, uint64_t offset, size_t n, uint8_t* dst) {
        const size_t k = pattern.size(); // the constraint checked: at least one byte
        auto at = static_cast<size_t>(offset % k);
        for (size_t i = 0; i < n; ++i) {
            dst[i] = pattern[at];
            if (++at == k) at = 0;
        }
    }

    uint64_t done_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(generate_fill_pattern, Pattern)
