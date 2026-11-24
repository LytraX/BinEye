// Pad, to a whole number of blocks:
// - PKCS #7 (RFC 5652 section 6.3): k - (n mod k) bytes, each of that value, 1 to k of them, so a
//   value that fills its blocks gets a whole block more;
// - ISO/IEC 7816-4 (its padding indicator 0x80): the byte 0x80 and then zeros to the end of the
//   block, 1 to k bytes in all;
// - zeros: zeros to the end of the block, none when the value fills its blocks (not removable
//   when the value itself ends in zeros).
//
// Streaming: the bytes pass through, and the padding goes out at the end, from the count alone.
// Seekable: the output's bytes are the input's at the same offsets until the padding.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_pad_pad;

class Pad : public StreamingOp {
public:
    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        // Inside the input: the same offset; inside the padding: from the input's end
        uint64_t size = ctx.input(spec::inputs::in).size();
        if (outputOffset <= size) return SeekPoint{outputOffset, 0};
        return SeekPoint{size, outputOffset - size};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        p_ = spec::readParams(ctx.params);
        total_ = inputOffset;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        ctx.out(spec::outputs::out).write(piece.data, piece.size);
        total_ += piece.size;
    }

    void end(OpContext& ctx) override {
        auto k = static_cast<uint64_t>(p_.block);
        auto n = static_cast<size_t>(k - total_ % k); // 1 to k
        uint8_t pad[255];
        switch (p_.scheme) {
        case spec::Scheme::pkcs7:
            for (size_t i = 0; i < n; ++i) pad[i] = static_cast<uint8_t>(n);
            break;
        case spec::Scheme::iso7816:
            pad[0] = 0x80;
            for (size_t i = 1; i < n; ++i) pad[i] = 0;
            break;
        case spec::Scheme::zeros:
            if (n == k) n = 0; // already whole blocks
            for (size_t i = 0; i < n; ++i) pad[i] = 0;
            break;
        }
        ctx.out(spec::outputs::out).write(pad, n);
    }

private:
    spec::Params p_;
    uint64_t total_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_pad_pad, Pad)
