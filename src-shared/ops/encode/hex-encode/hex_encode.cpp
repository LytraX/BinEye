// Hex encode: Base16 of RFC 4648 section 8 (each byte as two digits, the high nibble first), with
// an optional one-character separator between bytes.
//
// Streaming, with no state but the index of the next byte (a separator goes before every byte
// but the value's first). Seekable: without a separator byte i is output [2i, 2i + 2); with one,
// byte 0 is [0, 2) and byte i > 0 is [3i - 1, 3i + 2), its separator first.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_hex_encode;

class HexEncode : public StreamingOp {
public:
    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        readParams(ctx);
        if (!sep_) return SeekPoint{outputOffset / 2, outputOffset % 2};
        if (outputOffset < 2) return SeekPoint{0, outputOffset};
        uint64_t i = (outputOffset + 1) / 3;
        return SeekPoint{i, outputOffset - (3 * i - 1)};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        readParams(ctx);
        index_ = inputOffset;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++index_) {
            if (sep_ && index_) w.put(sep_);
            w.put(static_cast<uint8_t>(digits_[piece.data[i] >> 4]));
            w.put(static_cast<uint8_t>(digits_[piece.data[i] & 15]));
        }
        w.flush();
    }

    void end(OpContext& ctx) override { (void)ctx; }

private:
    void readParams(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        digits_ = p.letterCase == spec::LetterCase::upper ? "0123456789ABCDEF" : "0123456789abcdef";
        switch (p.separator) {
        case spec::Separator::none:
            sep_ = 0;
            break;
        case spec::Separator::space:
            sep_ = ' ';
            break;
        case spec::Separator::colon:
            sep_ = ':';
            break;
        case spec::Separator::dash:
            sep_ = '-';
            break;
        case spec::Separator::comma:
            sep_ = ',';
            break;
        }
    }

    const char* digits_ = nullptr;
    uint8_t sep_ = 0;
    uint64_t index_ = 0; // the input index of the next byte
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_hex_encode, HexEncode)
