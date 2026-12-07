// ROT brute force (ENGINE.md, "XOR and ROT brute force"): every shift of the alphabet tried and
// ranked by the text-likeness score (core/text_score.h's: the letters' chi-squared plus the penalty
// for the bytes that aren't text) over the input's first bytes, at most 1 MiB. ROT13's letters keep
// their case (shifts 1 to 25); ROT47's printable ASCII 33 to 126 (shifts 1 to 93), as Caesar's own
// alphabets. The Results record lists every shift, best first — the lowest score, ties to the
// lowest shift; Shift is the best; Text is the whole input rotated by it. An empty input is
// accepted: every shift scores 0, so shift 1 wins.
//
// A whole op in steps: the shifts scored a few at a time, then the record and the shift, then the
// whole input rotated in chunks.
#include "bm_ops_gen.h"
#include "core/floats.h"
#include "core/text_score.h"
#include "engine/op.h"
#include "record/tree_record.h"

#include <algorithm>
#include <numeric>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_rot_bruteforce;

// The sample scored: at most 1 MiB, and never past the input
constexpr size_t kSampleMax = size_t{1} << 20;
// A candidate's preview: 64 bytes of its rotation
constexpr size_t kPreviewBytes = 64;
// The solve's step: this many shifts at a time
constexpr int kShiftsPerStep = 4;
// The Text output's chunks
constexpr size_t kTextChunk = 65536;

class RotBruteForce : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        (void)bytes;
        if (phase_ == Phase::init) {
            init(ctx);
            phase_ = Phase::solve;
        }
        if (phase_ == Phase::solve) {
            solveStep(ctx);
            if (!solveDone_) return false;
            phase_ = Phase::collect;
        }
        if (phase_ == Phase::collect) {
            collect(ctx);
            phase_ = Phase::text;
        }
        return textStep(ctx);
    }

private:
    enum class Phase { init, solve, collect, text };

    void init(OpContext& ctx) {
        p_ = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
        inputSize_ = in.size();
        sampleLen_ = static_cast<size_t>(std::min<uint64_t>(inputSize_, kSampleMax));
        sample_.resize(sampleLen_);
        in.read(0, sampleLen_, sample_.data());
        maxShift_ = p_.alphabet == spec::Alphabet::rot47 ? 93 : 25;
        scores_.assign(static_cast<size_t>(maxShift_) + 1, 0.0);
    }

    // One byte rotated by `shift` in the op's alphabet: the letters case-kept (ROT13), or the
    // printable ASCII 33 to 126 (ROT47); every other byte unchanged
    uint8_t rotate(uint8_t b, int shift) const {
        if (p_.alphabet == spec::Alphabet::rot47) {
            if (b >= 33 && b <= 126) return static_cast<uint8_t>(33 + (b - 33 + shift) % 94);
            return b;
        }
        if (b >= 'A' && b <= 'Z') return static_cast<uint8_t>('A' + (b - 'A' + shift) % 26);
        if (b >= 'a' && b <= 'z') return static_cast<uint8_t>('a' + (b - 'a' + shift) % 26);
        return b;
    }

    // The score of the sample rotated by `shift`: the letters' chi-squared plus the penalty for
    // the bytes that aren't text (core/text_score.h)
    double scoreShift(int shift) const {
        uint64_t counts[26] = {};
        uint64_t nonText = 0;
        for (size_t i = 0; i < sampleLen_; ++i) {
            uint8_t d = rotate(sample_[i], shift);
            if (!text_score::isTextByte(d)) ++nonText;
            uint8_t l = static_cast<uint8_t>(d | 0x20);
            if (l >= 'a' && l <= 'z') ++counts[l - 'a'];
        }
        uint64_t letters = 0;
        for (int i = 0; i < 26; ++i) letters += counts[i];
        return text_score::score(counts, letters, nonText);
    }

    // One step scores a few shifts, so a cancel or a slice lands between them
    void solveStep(OpContext& ctx) {
        const int last = std::min(maxShift_, shift_ + kShiftsPerStep);
        while (shift_ < last) {
            ctx.checkCancel();
            ++shift_;
            scores_[shift_] = scoreShift(shift_);
        }
        ctx.progress.set(static_cast<uint64_t>(shift_), static_cast<uint64_t>(maxShift_));
        solveDone_ = shift_ >= maxShift_;
    }

    // The Results record: an array of every shift, best first — the lowest score, ties to the
    // lowest shift — each its shift, its score and a 64-byte preview of its rotation. Over bytes of
    // its own (ownBytes), the strings made for it (text_score.h's preview)
    void collect(OpContext& ctx) {
        std::vector<int> order(static_cast<size_t>(maxShift_));
        std::iota(order.begin(), order.end(), 1);
        std::sort(order.begin(), order.end(), [this](int a, int b) {
            return scores_[a] != scores_[b] ? scores_[a] < scores_[b] : a < b;
        });
        best_ = order.front();
        record::TreeRecord tree(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder out(tree);
        out.beginRoot(0, 0, true);
        for (int s : order) {
            out.beginObject("");
            out.integer("shift", s);
            std::string score = floats::shortest(scores_[s]);
            out.numberText("score", score, score.find('.') == std::string::npos);
            std::vector<uint8_t> head(std::min<size_t>(kPreviewBytes, sampleLen_));
            for (size_t i = 0; i < head.size(); ++i) head[i] = rotate(sample_[i], s);
            out.string("preview", text_score::preview(head.data(), head.size(), head.size()));
            out.end();
        }
        out.end();
        tree.finish(ctx.out(spec::outputs::results), out.item());
        auto n = record::numberValue(std::to_string(best_));
        ctx.out(spec::outputs::shift).write(n.value.data(), n.value.size());
    }

    // One step rotates one chunk of the whole input with the best shift
    bool textStep(OpContext& ctx) {
        if (written_ >= inputSize_) return true;
        ctx.checkCancel();
        const Value& in = ctx.input(spec::inputs::in);
        size_t take = static_cast<size_t>(std::min<uint64_t>(kTextChunk, inputSize_ - written_));
        textChunk_.resize(take);
        in.read(written_, take, textChunk_.data());
        ChunkSink& out = ctx.out(spec::outputs::text);
        for (size_t i = 0; i < take; ++i) textChunk_[i] = rotate(textChunk_[i], best_);
        out.write(textChunk_.data(), take);
        written_ += take;
        ctx.progress.set(written_, inputSize_);
        return written_ >= inputSize_;
    }

    spec::Params p_;
    Phase phase_ = Phase::init;
    uint64_t inputSize_ = 0, written_ = 0;
    std::vector<uint8_t> sample_, textChunk_;
    size_t sampleLen_ = 0;
    int maxShift_ = 25;
    std::vector<double> scores_; // 1 to maxShift_, by shift
    int shift_ = 0;
    bool solveDone_ = false;
    int best_ = 1;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(cipher_rot_bruteforce, RotBruteForce)
