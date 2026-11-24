// ROT13: each ASCII letter rotated 13 places, its case kept; other bytes unchanged. No standard;
// the vectors are made.
//
// Streaming with no state: a 256-byte table, byte for byte. Seekable, byte for byte.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_rot_rot13;

class Rot13 : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        (void)ctx;
        for (int b = 0; b < 256; ++b) table_[b] = static_cast<uint8_t>(b);
        for (int k = 0; k < 26; ++k) {
            table_['A' + k] = static_cast<uint8_t>('A' + (k + 13) % 26);
            table_['a' + k] = static_cast<uint8_t>('a' + (k + 13) % 26);
        }
    }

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
            for (size_t i = 0; i < take; ++i) dst[i] = table_[p[i]];
            out.commit(take);
            p += take;
            n -= take;
        }
    }

    void end(OpContext& ctx) override { (void)ctx; }

private:
    uint8_t table_[256]{};
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(cipher_rot_rot13, Rot13)
