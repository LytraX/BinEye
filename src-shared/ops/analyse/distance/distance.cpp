// Distance (ENGINE.md, "Distance"): how far apart the two inputs are, as a whole number. Hamming,
// bits: the differing bits of the inputs' XOR, each byte's popcount; Hamming, bytes: the differing
// byte positions; both need inputs of equal length, refused otherwise. Levenshtein: the fewest
// single-character insertions, deletions and substitutions, by the dynamic program's table row by
// row (two rows only) — over characters (each input decoded as UTF-8, invalid UTF-8 refused) or
// over bytes; each input is at most 64 KiB, the cost being the product of the lengths, refused
// past it. The Hamming pass reads its inputs in chunks and Levenshtein fills a block of rows a
// step, so a cancel lands within a chunk or a block.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/tree_record.h"

#include <algorithm>
#include <bit>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::analyse_bytes_distance;

// Levenshtein's limit: each input at most 64 KiB, the cost being the product of the lengths
constexpr uint64_t kLevMax = 65536;
// The Hamming pass's step: this many bytes read from each input at a time
constexpr size_t kChunk = 1 << 20;
// Levenshtein's step: blocks of rows of about this many cells
constexpr size_t kCellsPerStep = size_t{1} << 22;

class Distance : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        (void)bytes;
        if (phase_ == Phase::init) {
            init(ctx);
            phase_ = p_.measure == spec::Measure::levenshtein ? Phase::levenshtein : Phase::hamming;
        }
        if (phase_ == Phase::hamming) {
            if (hammingStep(ctx)) {
                finish(ctx);
                return true;
            }
            return false;
        }
        if (!levenshteinStep(ctx)) return false;
        finish(ctx);
        return true;
    }

private:
    enum class Phase { init, hamming, levenshtein };

    void init(OpContext& ctx) {
        p_ = spec::readParams(ctx.params);
        const Value& a = ctx.input(spec::inputs::a);
        const Value& b = ctx.input(spec::inputs::b);
        sizeA_ = a.size();
        sizeB_ = b.size();
        if (p_.measure != spec::Measure::levenshtein) {
            if (sizeA_ != sizeB_)
                throw InputError(spec::errors::lengths,
                                 {{"a", std::to_string(sizeA_)}, {"b", std::to_string(sizeB_)}});
            return;
        }
        if (sizeA_ > kLevMax || sizeB_ > kLevMax)
            throw InputError(spec::errors::tooLong,
                             {{"a", std::to_string(sizeA_)}, {"b", std::to_string(sizeB_)}});
        // Both inputs whole: at most 64 KiB each
        aBuf_.resize(static_cast<size_t>(sizeA_));
        bBuf_.resize(static_cast<size_t>(sizeB_));
        a.read(0, aBuf_.size(), aBuf_.data());
        b.read(0, bBuf_.size(), bBuf_.data());
        if (p_.unit == spec::Unit::characters) {
            if (!record::validUtf8(aBuf_.data(), aBuf_.size()))
                throw InputError(spec::errors::notUtf8, {{"which", "A"}});
            if (!record::validUtf8(bBuf_.data(), bBuf_.size()))
                throw InputError(spec::errors::notUtf8, {{"which", "B"}});
            aChars_ = decode(aBuf_);
            bChars_ = decode(bBuf_);
        } else {
            // Bytes as the symbols: each one a byte
            aChars_.resize(aBuf_.size());
            for (size_t i = 0; i < aBuf_.size(); ++i) aChars_[i] = aBuf_[i];
            bChars_.resize(bBuf_.size());
            for (size_t i = 0; i < bBuf_.size(); ++i) bChars_[i] = bBuf_[i];
        }
    }

    // The bytes as code points (record::validUtf8 has said they are well-formed: the same decoder
    // as text_score.h's preview)
    static std::vector<uint32_t> decode(const std::vector<uint8_t>& in) {
        std::vector<uint32_t> out;
        out.reserve(in.size());
        size_t i = 0;
        while (i < in.size()) {
            uint8_t c = in[i];
            uint32_t cp;
            size_t len;
            if (c < 0x80) {
                cp = c;
                len = 1;
            } else if (c >= 0xC2 && c <= 0xDF) {
                cp = c & 0x1F;
                len = 2;
            } else if (c >= 0xE0 && c <= 0xEF) {
                cp = c & 0x0F;
                len = 3;
            } else {
                cp = c & 0x07;
                len = 4;
            }
            for (size_t k = 1; k < len; ++k) cp = (cp << 6) | (in[i + k] & 0x3F);
            out.push_back(cp);
            i += len;
        }
        return out;
    }

    // One step counts one chunk of the two inputs' XOR
    bool hammingStep(OpContext& ctx) {
        if (pos_ >= sizeA_) return true;
        ctx.checkCancel();
        const Value& a = ctx.input(spec::inputs::a);
        const Value& b = ctx.input(spec::inputs::b);
        size_t take = static_cast<size_t>(std::min<uint64_t>(kChunk, sizeA_ - pos_));
        aChunk_.resize(take);
        bChunk_.resize(take);
        a.read(pos_, take, aChunk_.data());
        b.read(pos_, take, bChunk_.data());
        for (size_t i = 0; i < take; ++i) {
            uint8_t x = static_cast<uint8_t>(aChunk_[i] ^ bChunk_[i]);
            if (p_.measure == spec::Measure::hammingBytes) {
                distance_ += x != 0 ? 1 : 0;
            } else {
                distance_ += std::popcount(static_cast<unsigned>(x));
            }
        }
        pos_ += take;
        ctx.progress.set(pos_, sizeA_);
        return pos_ >= sizeA_;
    }

    // The table row by row, two rows only: D[i][j] the fewest edits between the first i of A and
    // the first j of B. One step fills a block of rows of about kCellsPerStep cells, so a cancel or
    // a slice lands between blocks. The lengths are past 64 KiB's refusal, so every value fits a
    // uint32
    bool levenshteinStep(OpContext& ctx) {
        const std::vector<uint32_t>& x = aChars_;
        const std::vector<uint32_t>& y = bChars_;
        if (row_ == 0) {
            prev_.resize(y.size() + 1);
            cur_.resize(y.size() + 1);
            for (size_t j = 0; j <= y.size(); ++j) prev_[j] = static_cast<uint32_t>(j);
        }
        const size_t rows = std::max<size_t>(1, kCellsPerStep / (y.size() + 1));
        const size_t last = std::min(x.size(), row_ + rows);
        while (row_ < last) {
            ctx.checkCancel();
            const size_t i = ++row_;
            cur_[0] = static_cast<uint32_t>(i);
            for (size_t j = 1; j <= y.size(); ++j) {
                uint32_t cost = x[i - 1] == y[j - 1] ? 0u : 1u;
                cur_[j] = std::min(std::min(prev_[j] + 1, cur_[j - 1] + 1), prev_[j - 1] + cost);
            }
            std::swap(prev_, cur_);
        }
        ctx.progress.set(row_, x.size());
        if (row_ < x.size()) return false;
        distance_ = prev_[y.size()];
        return true;
    }

    void finish(OpContext& ctx) {
        auto n = record::numberValue(std::to_string(distance_));
        ctx.out(spec::outputs::distance).write(n.value.data(), n.value.size());
    }

    spec::Params p_;
    Phase phase_ = Phase::init;
    uint64_t sizeA_ = 0, sizeB_ = 0, pos_ = 0, distance_ = 0;
    std::vector<uint8_t> aBuf_, bBuf_, aChunk_, bChunk_;
    // The symbols of each input: code points over characters, bytes over bytes
    std::vector<uint32_t> aChars_, bChars_;
    // Levenshtein's two rows and the rows done
    std::vector<uint32_t> prev_, cur_;
    size_t row_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(analyse_bytes_distance, Distance)
