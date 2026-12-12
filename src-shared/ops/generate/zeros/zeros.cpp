// Zeros: `size` zero bytes. No standard; the vectors are made.
//
// A whole op with no input, in steps (WholeOp::step). Seekable: any window is zeros; its size is
// the size parameter (windowSize).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <cstring>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::generate_fill_zeros;

class Zeros : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        auto size = static_cast<uint64_t>(spec::readParams(ctx.params).size);
        ChunkSink& out = ctx.out(spec::outputs::out);
        uint64_t stop = size - done_ > bytes ? done_ + bytes : size;
        while (done_ < stop) {
            ctx.checkCancel();
            size_t room;
            uint8_t* dst = out.space(room);
            auto take = static_cast<size_t>(stop - done_ < room ? stop - done_ : room);
            std::memset(dst, 0, take);
            out.commit(take);
            done_ += take;
            ctx.progress.set(done_, size);
        }
        return done_ == size;
    }

    bool readWindow(OpContext& ctx, uint64_t offset, size_t n, uint8_t* dst) override {
        auto size = static_cast<uint64_t>(spec::readParams(ctx.params).size);
        if (offset > size || n > size - offset) return false;
        std::memset(dst, 0, n);
        return true;
    }

    int64_t windowSize(OpContext& ctx) override { return spec::readParams(ctx.params).size; }

private:
    uint64_t done_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(generate_fill_zeros, Zeros)
