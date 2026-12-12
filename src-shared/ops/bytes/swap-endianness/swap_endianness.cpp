// Swap endianness: each word of 2, 4 or 8 bytes with its bytes in the reverse order. No standard;
// the vectors are made. A last word that isn't whole is an error, as in Reverse.
//
// Streaming: up to 7 bytes of a word wait between pieces. Seekable: output word i is input word
// i, so a window starts at its word.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_order_swap_endianness;

class SwapEndianness : public StreamingOp {
public:
    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        size_t w = width(ctx);
        return SeekPoint{outputOffset / w * w, outputOffset % w};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        w_ = width(ctx);
        total_ = inputOffset;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter out(ctx.out(spec::outputs::out));
        total_ += piece.size;
        for (size_t i = 0; i < piece.size; ++i) {
            word_[held_++] = piece.data[i];
            if (held_ == w_) {
                for (size_t k = w_; k-- > 0;) out.put(word_[k]);
                held_ = 0;
            }
        }
        out.flush();
    }

    void end(OpContext& ctx) override {
        (void)ctx;
        if (held_) {
            throw InputError(spec::errors::notWholeWords,
                             {{"size", std::to_string(total_)}, {"width", std::to_string(w_)}});
        }
    }

private:
    static size_t width(OpContext& ctx) {
        switch (spec::readParams(ctx.params).width) {
        case spec::Width::w2:
            return 2;
        case spec::Width::w4:
            return 4;
        case spec::Width::w8:
            return 8;
        }
        return 4;
    }

    size_t w_ = 4;
    uint8_t word_[8]{};
    size_t held_ = 0;
    uint64_t total_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_order_swap_endianness, SwapEndianness)
