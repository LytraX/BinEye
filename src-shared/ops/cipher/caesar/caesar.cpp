// Caesar: each ASCII letter shifted along the alphabet, forward to encrypt and back to decrypt,
// wrapping, its case kept; other bytes unchanged. No standard; the vectors are made.
//
// Streaming with no state: a 256-byte table, byte for byte. Seekable, byte for byte.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_rot_caesar;

class Caesar : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        for (int b = 0; b < 256; ++b) table_[b] = static_cast<uint8_t>(b);
        int shift = static_cast<int>(p.shift) % 26;
        if (p.direction == spec::Direction::decrypt) shift = (26 - shift) % 26;
        for (int k = 0; k < 26; ++k) {
            table_['A' + k] = static_cast<uint8_t>('A' + (k + shift) % 26);
            table_['a' + k] = static_cast<uint8_t>('a' + (k + shift) % 26);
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

BM_OP(cipher_rot_caesar, Caesar)
