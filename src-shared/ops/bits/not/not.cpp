// NOT: every bit of every byte inverted. No standard; the vectors are made.
//
// Streaming with no state; seekable, byte for byte.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bits_logic_not;

class Not : public StreamingOp {
public:
    void begin(OpContext& ctx) override { (void)ctx; }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        (void)ctx;
        return SeekPoint{outputOffset, 0};
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        const uint8_t* p = piece.data;
        size_t n = piece.size;
        while (n) {
            size_t room;
            uint8_t* dst = out.space(room);
            size_t take = n < room ? n : room;
            for (size_t i = 0; i < take; ++i) dst[i] = static_cast<uint8_t>(~p[i]);
            out.commit(take);
            p += take;
            n -= take;
        }
    }

    void end(OpContext& ctx) override { (void)ctx; }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bits_logic_not, Not)
