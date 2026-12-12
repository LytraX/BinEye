// Chi Square (ENGINE.md, "Index of Coincidence, Chi Square and the score"): how far the input's
// counts sit from the counts a distribution expects, the sum over the categories of (observed −
// expected) squared over expected. Against: English letters (case-folded, counted against the
// published English frequencies of core/text_score.h — the score's table) or uniform bytes (each
// of the 256 byte values expected equally often). Streaming: the counts are the only state.
// Fewer than one counted symbol: refused, in words.
//
// Every product is divided before it is added, so no fused multiply-add can form and the bits are
// the same on every platform (core/text_score.h's comment).
#include "bm_ops_gen.h"
#include "core/number.h"
#include "core/text_score.h"
#include "engine/op.h"

#include <cstring>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::analyse_bytes_chi_square;

class ChiSquare : public StreamingOp {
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
        if (p_.against == spec::Against::letters) {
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
        if (total_ == 0) {
            if (p_.against == spec::Against::letters) throw InputError(spec::errors::noLetters);
            throw InputError(spec::errors::noBytes);
        }
        double chi = 0.0;
        if (p_.against == spec::Against::letters) {
            chi = text_score::chiSquared(counts_, total_);
        } else {
            // Uniform bytes: each of the 256 values expected total_/256 times
            double e = static_cast<double>(total_) / 256.0;
            for (int b = 0; b < 256; ++b) {
                double d = static_cast<double>(counts_[b]) - e;
                chi += d * d / e;
            }
        }
        auto v = number::writeFloat(chi);
        ctx.out(spec::outputs::chiSquare).write(v.data(), v.size());
    }

private:
    spec::Params p_;
    // The 26 letter counts in their first 26 places, or the 256 byte counts
    uint64_t counts_[256] = {};
    uint64_t total_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(analyse_bytes_chi_square, ChiSquare)
