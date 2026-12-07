// Index of Coincidence (ENGINE.md, "Index of Coincidence, Chi Square and the score"): how often
// two bytes picked at random from the input are equal. The sum over the counted symbols of
// n_i (n_i − 1), over n (n − 1), n_i a symbol's count and n the symbols' total. Alphabet: letters
// (A–Z, case-folded, every other byte skipped — the classical index, about 0.066 for English and
// 0.038 for random letters) or all 256 byte values (about 0.0039 for random bytes). Streaming:
// the counts are the only state. Fewer than two counted symbols: refused, in words.
//
// Every product is divided before it is added, so no fused multiply-add can form and the bits are
// the same on every platform (core/text_score.h's comment).
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <cstring>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::analyse_bytes_coincidence;

class IndexOfCoincidence : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        std::memset(counts_, 0, sizeof counts_);
        total_ = 0;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        (void)ctx;
        const uint8_t* d = piece.data;
        size_t n = piece.size;
        if (p_.alphabet == spec::Alphabet::letters) {
            for (size_t i = 0; i < n; ++i) {
                uint8_t l = static_cast<uint8_t>(d[i] | 0x20); // case-folded
                if (l >= 'a' && l <= 'z') {
                    ++counts_[l - 'a'];
                    ++total_;
                }
            }
        } else {
            for (size_t i = 0; i < n; ++i) {
                ++counts_[d[i]];
                ++total_;
            }
        }
    }

    void end(OpContext& ctx) override {
        if (total_ < 2) {
            if (p_.alphabet == spec::Alphabet::letters)
                throw InputError(spec::errors::tooFewLetters, {{"count", std::to_string(total_)}});
            throw InputError(spec::errors::tooFewBytes, {{"count", std::to_string(total_)}});
        }
        // The sum over the symbols seen, in their order (A to Z, or 0x00 to 0xFF), each count's
        // product over the total's, so the division keeps the product away from the addition
        double n = static_cast<double>(total_);
        double denom = n * (n - 1.0);
        double ic = 0.0;
        int k = p_.alphabet == spec::Alphabet::letters ? 26 : 256;
        for (int i = 0; i < k; ++i) {
            double c = static_cast<double>(counts_[i]);
            ic += c * (c - 1.0) / denom;
        }
        auto v = number::writeFloat(ic);
        ctx.out(spec::outputs::ioc).write(v.data(), v.size());
    }

private:
    spec::Params p_;
    // The 26 letter counts in their first 26 places, or the 256 byte counts
    uint64_t counts_[256] = {};
    uint64_t total_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(analyse_bytes_coincidence, IndexOfCoincidence)
