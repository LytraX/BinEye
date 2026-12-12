// XOR brute force (ENGINE.md, "XOR and ROT brute force"): the cipher text's key, found column by
// column. Each key position is solved on its own column — the byte value 0 to 255 giving the best
// text-likeness score (core/text_score.h's) over that column, ties to the lowest value — scored
// from the column's byte histogram, so any length is 256 scorings per column after one pass. The
// key found is collapsed to its shortest period (ICEICE is ICE). A one-byte key lists every key by
// score; a crib keeps only the keys whose result contains it.
//
// Auto's length: the normalised Hamming distance between consecutive blocks, averaged over every
// pair of the sample, for the lengths 1 to 40 whose columns hold at least 25 bytes (length 1 when
// none does). A length and its multiples all compare text with text, so their distances sit
// together near the lowest; every length within a fifth of the lowest is a candidate. Each
// candidate is solved, and the smallest whose decryption scores at most twice the lowest candidate
// score wins: a wrong length's key decrypts to bytes that score many times the right one's. The
// columns' floor is what keeps a multiple of the right length from winning: narrower columns fit
// their bytes better and better, and below about 25 bytes a column's best byte value is often not
// the key's.
//
// A whole op in steps: Auto's distances a length at a time, the solve in (column, 16 values)
// chunks, a one-byte key's scores, the crib a key at a time, then the record and the key, then the
// whole input XORed with the best key. The sample scored is the input's first Sample bytes, at most
// 1 MiB. An empty input is refused; so is a crib no kept key's result contains.
#include "bm_ops_gen.h"
#include "core/floats.h"
#include "core/text_score.h"
#include "engine/op.h"
#include "record/tree_record.h"

#include <algorithm>
#include <bit>
#include <numeric>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bits_logic_xor_bruteforce;

// Auto tries lengths 1 to 40
constexpr int kAutoMax = 40;
// Auto's candidates: every length whose distance is within a fifth of the lowest, as the integer
// test kAutoNum · distance ≤ kAutoDen · lowest
constexpr uint64_t kAutoNum = 5, kAutoDen = 6;
// Auto's choice: the smallest candidate scoring at most this many times the lowest candidate score
constexpr double kAutoScoreRatio = 2.0;
// Auto's lengths: only those whose columns hold at least this many bytes of the sample
constexpr size_t kMinColumn = 25;
// The sample scored: at most 1 MiB, and never past the input
constexpr size_t kSampleMax = size_t{1} << 20;
// A candidate's preview: 64 bytes of its decryption
constexpr size_t kPreviewBytes = 64;
// The solve's step: 16 of a column's 256 byte values
constexpr int kValuesPerStep = 16;
constexpr int kChunksPerColumn = 256 / kValuesPerStep;
// The Text output's chunks
constexpr size_t kTextChunk = 65536;

std::string hexOf(const uint8_t* p, size_t n) {
    static const char* digits = "0123456789abcdef";
    std::string s(n * 2, '0');
    for (size_t i = 0; i < n; ++i) {
        s[2 * i] = digits[p[i] >> 4];
        s[2 * i + 1] = digits[p[i] & 15];
    }
    return s;
}

// The key's shortest period: the shortest prefix whose repetition is the key
std::vector<uint8_t> shortestPeriod(const std::vector<uint8_t>& key) {
    const size_t n = key.size();
    for (size_t p = 1; p < n; ++p) {
        if (n % p != 0) continue;
        bool periodic = true;
        for (size_t i = p; i < n && periodic; ++i) periodic = key[i] == key[i - p];
        if (periodic) return std::vector<uint8_t>(key.begin(), key.begin() + p);
    }
    return key;
}

class XorBruteForce : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        (void)bytes;
        if (phase_ == Phase::init) {
            init(ctx);
            phase_ = p_.keyLength == spec::KeyLength::auto_ ? Phase::distance : Phase::solve;
            if (phase_ == Phase::solve) candidates_.push_back(static_cast<int>(p_.keyLengthNumber));
        }
        if (phase_ == Phase::distance) {
            if (!distanceStep(ctx)) return false;
            phase_ = Phase::solve;
        }
        if (phase_ == Phase::solve) {
            if (!solveStep(ctx)) return false;
            choose();
            phase_ = bestKey_.size() == 1 ? Phase::single : Phase::crib;
            if (phase_ == Phase::single) return false;
        }
        if (phase_ == Phase::single) {
            singleScores(ctx);
            phase_ = Phase::crib;
            return false;
        }
        if (phase_ == Phase::crib) {
            if (!cribStep(ctx)) return false;
            phase_ = Phase::collect;
        }
        if (phase_ == Phase::collect) {
            collect(ctx);
            phase_ = Phase::text;
        }
        return textStep(ctx);
    }

private:
    enum class Phase { init, distance, solve, single, crib, collect, text };

    void init(OpContext& ctx) {
        p_ = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
        inputSize_ = in.size();
        if (inputSize_ == 0) throw InputError(spec::errors::empty);
        size_t want = static_cast<size_t>(std::min<uint64_t>(p_.sample, kSampleMax));
        sampleLen_ = static_cast<size_t>(std::min<uint64_t>(want, inputSize_));
        sample_.resize(sampleLen_);
        in.read(0, sampleLen_, sample_.data());
        const std::string& cribText = p_.crib;
        crib_.assign(cribText.begin(), cribText.end());
    }

    // Auto, one length per step: the bits differing between every pair of consecutive blocks, over
    // the bytes compared. After the last length, the candidates: every length whose distance is
    // within a fifth of the lowest, in increasing order (the comparisons in integers, cross-
    // multiplied). Only a length whose columns hold at least kMinColumn bytes is measured; with
    // none at all, length 1
    bool distanceStep(OpContext& ctx) {
        ctx.checkCancel();
        ++length_;
        const size_t len = static_cast<size_t>(length_);
        const size_t blocks = sampleLen_ / len;
        if (blocks >= kMinColumn) {
            uint64_t bits = 0;
            const size_t compared = (blocks - 1) * len;
            for (size_t i = 0; i < compared; ++i)
                bits += std::popcount(static_cast<unsigned>(sample_[i] ^ sample_[i + len]));
            distances_.push_back({length_, bits, compared});
        }
        ctx.progress.set(static_cast<uint64_t>(length_), kAutoMax);
        if (length_ < kAutoMax) return false;
        if (distances_.empty()) {
            candidates_.push_back(1);
            return true;
        }
        // The lowest distance, ties to the lowest length: a < b as bitsA · comparedB < bitsB ·
        // comparedA
        const Dist* low = &distances_.front();
        for (const Dist& d : distances_)
            if (d.bits * low->compared < low->bits * d.compared) low = &d;
        for (const Dist& d : distances_)
            if (kAutoNum * d.bits * low->compared <= kAutoDen * low->bits * d.compared)
                candidates_.push_back(d.length);
        return true;
    }

    // One step scores 16 of a column's byte values from its histogram, so a cancel or a slice
    // lands between them. The column's histogram is made at its first chunk; a candidate's key,
    // collapsed to its period, and its score over the sample are made at its last
    bool solveStep(OpContext& ctx) {
        ctx.checkCancel();
        const int len = candidates_[cand_];
        if (chunk_ == 0) {
            bestScore_.assign(static_cast<size_t>(len), 0.0);
            bestValue_.assign(static_cast<size_t>(len), 0);
        }
        const int column = chunk_ / kChunksPerColumn;
        const int first = (chunk_ % kChunksPerColumn) * kValuesPerStep;
        if (first == 0) {
            std::fill(std::begin(hist_), std::end(hist_), uint64_t{0});
            for (size_t i = static_cast<size_t>(column); i < sampleLen_;
                 i += static_cast<size_t>(len))
                ++hist_[sample_[i]];
        }
        for (int v = first; v < first + kValuesPerStep; ++v) {
            double s = text_score::scoreHistogram(hist_, static_cast<uint8_t>(v));
            if (v == 0 || s < bestScore_[column]) {
                bestScore_[column] = s;
                bestValue_[column] = static_cast<uint8_t>(v);
            }
        }
        ++chunk_;
        ++chunksDone_;
        uint64_t chunksAll = 0;
        for (int c : candidates_) chunksAll += static_cast<uint64_t>(c) * kChunksPerColumn;
        ctx.progress.set(chunksDone_, chunksAll);
        if (chunk_ < len * kChunksPerColumn) return false;
        std::vector<uint8_t> key = shortestPeriod(bestValue_);
        candScores_.push_back(scoreKey(key));
        candKeys_.push_back(std::move(key));
        chunk_ = 0;
        ++cand_;
        return cand_ >= candidates_.size();
    }

    // The key: the smallest candidate length whose score is at most kAutoScoreRatio times the
    // lowest (a fixed length is the one candidate)
    void choose() {
        double low = *std::min_element(candScores_.begin(), candScores_.end());
        for (size_t i = 0; i < candKeys_.size(); ++i) {
            if (candScores_[i] <= kAutoScoreRatio * low) {
                bestKey_ = candKeys_[i];
                chosenScore_ = candScores_[i];
                return;
            }
        }
    }

    // A one-byte key: every key's score over the sample, from the sample's histogram, and the keys
    // in order — by score, then by byte value
    void singleScores(OpContext& ctx) {
        ctx.checkCancel();
        std::fill(std::begin(hist_), std::end(hist_), uint64_t{0});
        for (size_t i = 0; i < sampleLen_; ++i) ++hist_[sample_[i]];
        scores_.resize(256);
        for (int v = 0; v < 256; ++v)
            scores_[v] = text_score::scoreHistogram(hist_, static_cast<uint8_t>(v));
        order_.resize(256);
        std::iota(order_.begin(), order_.end(), 0);
        std::sort(order_.begin(), order_.end(), [this](int a, int b) {
            return scores_[a] != scores_[b] ? scores_[a] < scores_[b] : a < b;
        });
    }

    // The score of the whole sample decrypted with a whole key
    double scoreKey(const std::vector<uint8_t>& key) const {
        text_score::Tally t;
        for (size_t i = 0; i < sampleLen_; ++i)
            t.add(static_cast<uint8_t>(sample_[i] ^ key[i % key.size()]));
        return t.score();
    }

    // Whether the sample decrypted with `key` contains the crib
    bool hasCrib(const std::vector<uint8_t>& key) {
        if (crib_.empty()) return true;
        decryptScratch_.resize(sampleLen_);
        for (size_t i = 0; i < sampleLen_; ++i)
            decryptScratch_[i] = static_cast<uint8_t>(sample_[i] ^ key[i % key.size()]);
        return std::search(decryptScratch_.begin(), decryptScratch_.end(), crib_.begin(),
                           crib_.end()) != decryptScratch_.end();
    }

    // The listed candidates, one key per step: a one-byte key lists every key in score order that
    // holds the crib, until Results is full; a longer key lists itself if it holds the crib
    bool cribStep(OpContext& ctx) {
        ctx.checkCancel();
        if (bestKey_.size() != 1) {
            if (!hasCrib(bestKey_)) throw InputError(spec::errors::noCrib);
            listed_.push_back({bestKey_, chosenScore_});
            return true;
        }
        if (crib_.empty()) {
            // No crib: the first Results keys at once, as no key is decrypted
            for (int v : order_) {
                listed_.push_back({{static_cast<uint8_t>(v)}, scores_[v]});
                if (static_cast<int64_t>(listed_.size()) == p_.resultCount) break;
            }
            return finishList();
        }
        std::vector<uint8_t> key{static_cast<uint8_t>(order_[next_])};
        if (hasCrib(key)) listed_.push_back({key, scores_[order_[next_]]});
        ++next_;
        ctx.progress.set(next_, 256);
        if (next_ < 256 && static_cast<int64_t>(listed_.size()) < p_.resultCount) return false;
        return finishList();
    }

    bool finishList() {
        if (listed_.empty()) throw InputError(spec::errors::noCrib);
        bestKey_ = listed_.front().key;
        return true;
    }

    void collect(OpContext& ctx) {
        // The Results record: an array of the candidates, each its key in hex, its score and a
        // preview of 64 bytes of its decryption. Over bytes of its own (ownBytes), the strings
        // made for it (text_score.h's preview)
        record::TreeRecord tree(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder out(tree);
        out.beginRoot(0, 0, true);
        for (const Candidate& c : listed_) {
            out.beginObject("");
            out.string("key", hexOf(c.key.data(), c.key.size()));
            std::string score = floats::shortest(c.score);
            out.numberText("score", score, score.find('.') == std::string::npos);
            std::vector<uint8_t> head(std::min<size_t>(kPreviewBytes, sampleLen_));
            for (size_t i = 0; i < head.size(); ++i)
                head[i] = static_cast<uint8_t>(sample_[i] ^ c.key[i % c.key.size()]);
            out.string("preview", text_score::preview(head.data(), head.size(), head.size()));
            out.end();
        }
        out.end();
        tree.finish(ctx.out(spec::outputs::results), out.item());
        ChunkSink& keyOut = ctx.out(spec::outputs::key);
        keyOut.write(bestKey_.data(), bestKey_.size());
    }

    // One step XORs one chunk of the whole input with the best key
    bool textStep(OpContext& ctx) {
        if (written_ >= inputSize_) return true;
        ctx.checkCancel();
        const Value& in = ctx.input(spec::inputs::in);
        size_t take = static_cast<size_t>(std::min<uint64_t>(kTextChunk, inputSize_ - written_));
        textChunk_.resize(take);
        in.read(written_, take, textChunk_.data());
        ChunkSink& out = ctx.out(spec::outputs::text);
        for (size_t i = 0; i < take; ++i)
            textChunk_[i] =
                static_cast<uint8_t>(textChunk_[i] ^ bestKey_[(written_ + i) % bestKey_.size()]);
        out.write(textChunk_.data(), take);
        written_ += take;
        ctx.progress.set(written_, inputSize_);
        return written_ >= inputSize_;
    }

    struct Candidate {
        std::vector<uint8_t> key;
        double score = 0.0;
    };
    // Auto's distance for one length: the differing bits over the bytes compared
    struct Dist {
        int length;
        uint64_t bits, compared;
    };

    spec::Params p_;
    Phase phase_ = Phase::init;
    uint64_t inputSize_ = 0, written_ = 0;
    std::vector<uint8_t> sample_;
    size_t sampleLen_ = 0;
    // Auto's lengths measured so far, and their distances
    int length_ = 0;
    std::vector<Dist> distances_;
    // The lengths solved, in increasing order, and each one's key (collapsed) and score
    std::vector<int> candidates_;
    std::vector<std::vector<uint8_t>> candKeys_;
    std::vector<double> candScores_;
    // The solve's place: the candidate, its chunk, and the chunks done over all candidates
    size_t cand_ = 0;
    int chunk_ = 0;
    uint64_t chunksDone_ = 0;
    // The column being solved: its histogram, and each column's best score and byte value
    uint64_t hist_[256] = {};
    std::vector<double> bestScore_;
    std::vector<uint8_t> bestValue_;
    // The chosen key and its score; for a one-byte key every key's score and their order
    std::vector<uint8_t> bestKey_;
    double chosenScore_ = 0.0;
    std::vector<double> scores_;
    std::vector<int> order_;
    // The crib, the next key it is checked against, and the candidates listed
    std::vector<uint8_t> crib_;
    uint64_t next_ = 0;
    std::vector<Candidate> listed_;
    std::vector<uint8_t> textChunk_, decryptScratch_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bits_logic_xor_bruteforce, XorBruteForce)
