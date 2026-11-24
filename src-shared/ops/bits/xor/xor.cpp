// XOR with a key: output byte i is input byte i ^ key byte (i mod the key's length), the
// key repeated from the value's start. No standard; the vectors are made.
//
// Streaming, with the key's position as its only state, so a key wraps across pieces anywhere.
// Seekable: a window at offset X starts with the key's byte X mod its length.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bits_logic_xor;

class Xor : public StreamingOp {
public:
    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        (void)ctx;
        return SeekPoint{outputOffset, 0};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        key_ = spec::readParams(ctx.params).key; // the constraint checked: at least one byte
        at_ = static_cast<size_t>(inputOffset % key_.size());
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        const uint8_t* p = piece.data;
        size_t n = piece.size;
        const size_t k = key_.size();
        while (n) {
            size_t room;
            uint8_t* dst = out.space(room);
            size_t take = n < room ? n : room;
            for (size_t i = 0; i < take; ++i) {
                uint8_t a = p[i], b = key_[at_];
                dst[i] = static_cast<uint8_t>(a ^ b);
                if (++at_ == k) at_ = 0;
            }
            out.commit(take);
            p += take;
            n -= take;
        }
    }

    void end(OpContext& ctx) override { (void)ctx; }

private:
    std::vector<uint8_t> key_;
    size_t at_ = 0; // the key's byte for the next input byte
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bits_logic_xor, Xor)
