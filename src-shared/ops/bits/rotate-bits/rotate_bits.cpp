// Rotate bits: each word (1, 2, 4 or 8 bytes, read big- or little-endian) rotated left or right by
// the amount modulo its width in bits. No standard; the vectors are made. A last word that isn't
// whole is an error, as in Reverse and Swap endianness.
//
// Streaming: up to 7 bytes of a word wait between pieces. Seekable: output word i is input word
// i, so a window starts at its word.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bits_rotate_bits;

class RotateBits : public StreamingOp {
public:
    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        size_t w = bytesOf(spec::readParams(ctx.params).width);
        return SeekPoint{outputOffset / w * w, outputOffset % w};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        auto p = spec::readParams(ctx.params);
        w_ = bytesOf(p.width);
        unsigned bits = static_cast<unsigned>(w_ * 8);
        // Left by n is right by bits - n: one direction in the loop
        unsigned n = static_cast<unsigned>(p.amount) % bits;
        left_ = p.direction == spec::Direction::left ? n : (bits - n) % bits;
        little_ = p.order == spec::Order::little;
        total_ = inputOffset;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter out(ctx.out(spec::outputs::out));
        total_ += piece.size;
        for (size_t i = 0; i < piece.size; ++i) {
            word_[held_++] = piece.data[i];
            if (held_ == w_) {
                rotate(out);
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
    static size_t bytesOf(spec::Width w) {
        switch (w) {
        case spec::Width::w8:
            return 1;
        case spec::Width::w16:
            return 2;
        case spec::Width::w32:
            return 4;
        case spec::Width::w64:
            return 8;
        }
        return 1;
    }

    void rotate(SinkWriter& out) {
        unsigned bits = static_cast<unsigned>(w_ * 8);
        uint64_t v = 0;
        for (size_t k = 0; k < w_; ++k) {
            size_t at = little_ ? w_ - 1 - k : k; // the most significant byte first
            v = v << 8 | word_[at];
        }
        if (left_) {
            uint64_t mask = bits == 64 ? ~uint64_t{0} : (uint64_t{1} << bits) - 1;
            v = ((v << left_) | (v >> (bits - left_))) & mask;
        }
        for (size_t k = 0; k < w_; ++k) {
            size_t at = little_ ? k : w_ - 1 - k; // the byte of place k from the low end
            word_[at] = static_cast<uint8_t>(v >> (8 * k));
        }
        out.write(word_, w_);
    }

    size_t w_ = 1;
    unsigned left_ = 0;
    bool little_ = false;
    uint8_t word_[8]{};
    size_t held_ = 0;
    uint64_t total_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bits_rotate_bits, RotateBits)
