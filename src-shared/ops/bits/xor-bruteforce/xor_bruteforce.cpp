// XOR brute force (ENGINE.md, "XOR and ROT brute force"): the cipher text's key, found column by
// column. Each key position is solved on its own column — the byte value 0 to 255 giving the best
// text-likeness score (core/text_score.h's) over that column, ties to the lowest value — so any
// length is one pass of 256 scorings per column. For length 1 every key is a candidate and they
// are listed by score; a crib keeps only the keys whose result contains it. Auto's length is the
// smallest normalised Hamming distance between blocks: lengths 1 to 40, the average over the
// first 4 pairs of consecutive blocks of the sample, or as many pairs as the sample allows.
//
// A whole op in steps: the solve in (column, 16 values) chunks, then the record and the key, then
// the whole input XORed with the best key. The sample scored is the input's first Sample bytes,
// at most 1 MiB. An empty input is refused; so is a crib no kept key's result contains.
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

// Auto tries lengths 1 to 40, averaging the first 4 pairs of consecutive blocks
constexpr int kAutoMax = 40;
constexpr int kAutoPairs = 4;
// The sample scored: at most 1 MiB, and never past the input
constexpr size_t kSampleMax = size_t{1} << 20;
// A candidate's preview: 64 bytes of its decryption
constexpr size_t kPreviewBytes = 64;
// The solve's step: 16 of a column's 256 byte values
constexpr int kValuesPerStep = 16;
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
        if (inputSize_ == 0) throw InputError(spec::errors::empty);
        size_t want = static_cast<size_t>(std::min<uint64_t>(p_.sample, kSampleMax));
        sampleLen_ = static_cast<size_t>(std::min<uint64_t>(want, inputSize_));
        sample_.resize(sampleLen_);
        in.read(0, sampleLen_, sample_.data());
        keyLen_ = p_.keyLength == spec::KeyLength::auto_ ? autoKeyLength()
                                                         : static_cast<int>(p_.keyLengthNumber);
        if (keyLen_ == 1) scores_.assign(256, 0.0);
        best_.assign(static_cast<size_t>(keyLen_), 1e300);
        bestValue_.assign(static_cast<size_t>(keyLen_), 0);
    }

    // Auto: the length with the smallest normalised Hamming distance between consecutive blocks,
    // lengths 1 to 40, the first 4 pairs or as many as the sample allows; ties to the lowest
    // length. A length with fewer than two blocks has no distance and never wins
    int autoKeyLength() const {
        int best = 1;
        double bestDist = 2.0; // distances are 0 to 1; 2.0: no length yet
        for (int length = 1; length <= kAutoMax; ++length) {
            uint64_t blocks = sampleLen_ / static_cast<size_t>(length);
            if (blocks < 2) continue;
            uint64_t pairs = std::min<uint64_t>(kAutoPairs, blocks - 1);
            uint64_t bits = 0, compared = 0;
            for (uint64_t k = 0; k < pairs; ++k) {
                const uint8_t* a = sample_.data() + k * static_cast<size_t>(length);
                const uint8_t* b = a + length;
                for (int i = 0; i < length; ++i) {
                    bits += std::popcount(static_cast<unsigned>(a[i] ^ b[i]));
                    ++compared;
                }
            }
            double dist = static_cast<double>(bits) / static_cast<double>(compared) / 8.0;
            if (dist < bestDist) {
                bestDist = dist;
                best = length;
            }
        }
        return best;
    }

    // The score of one column decrypted with one byte value: the letters' chi-squared plus the
    // penalty for the bytes that aren't text (core/text_score.h)
    double scoreColumn(size_t column, uint8_t value) const {
        uint64_t counts[26] = {};
        uint64_t nonText = 0;
        for (size_t i = column; i < sampleLen_; i += static_cast<size_t>(keyLen_)) {
            uint8_t d = static_cast<uint8_t>(sample_[i] ^ value);
            if (!text_score::isTextByte(d)) ++nonText;
            uint8_t l = static_cast<uint8_t>(d | 0x20);
            if (l >= 'a' && l <= 'z') ++counts[l - 'a'];
        }
        uint64_t letters = 0;
        for (int i = 0; i < 26; ++i) letters += counts[i];
        return text_score::score(counts, letters, nonText);
    }

    // The score of the whole sample decrypted with a whole key
    double scoreKey(const std::vector<uint8_t>& key) const {
        uint64_t counts[26] = {};
        uint64_t nonText = 0;
        for (size_t i = 0; i < sampleLen_; ++i) {
            uint8_t d = static_cast<uint8_t>(sample_[i] ^ key[i % key.size()]);
            if (!text_score::isTextByte(d)) ++nonText;
            uint8_t l = static_cast<uint8_t>(d | 0x20);
            if (l >= 'a' && l <= 'z') ++counts[l - 'a'];
        }
        uint64_t letters = 0;
        for (int i = 0; i < 26; ++i) letters += counts[i];
        return text_score::score(counts, letters, nonText);
    }

    // One step scores one column's 16 byte values, so a cancel or a slice lands between them
    void solveStep(OpContext& ctx) {
        const int chunks = keyLen_ * (256 / kValuesPerStep);
        ctx.checkCancel();
        int column = chunk_ / (256 / kValuesPerStep);
        int first = (chunk_ % (256 / kValuesPerStep)) * kValuesPerStep;
        for (int v = first; v < first + kValuesPerStep; ++v) {
            double s = scoreColumn(static_cast<size_t>(column), static_cast<uint8_t>(v));
            if (keyLen_ == 1) {
                scores_[v] = s;
            } else if (s < best_[column]) {
                best_[column] = s;
                bestValue_[column] = static_cast<uint8_t>(v);
            }
        }
        ++chunk_;
        ctx.progress.set(static_cast<uint64_t>(chunk_), static_cast<uint64_t>(chunks));
        solveDone_ = chunk_ >= chunks;
    }

    // Whether the sample decrypted with `key` contains the crib
    bool hasCrib(const std::vector<uint8_t>& key) const {
        if (crib_.empty()) return true;
        decryptScratch_.resize(sampleLen_);
        for (size_t i = 0; i < sampleLen_; ++i)
            decryptScratch_[i] = static_cast<uint8_t>(sample_[i] ^ key[i % key.size()]);
        return std::search(decryptScratch_.begin(), decryptScratch_.end(), crib_.begin(),
                           crib_.end()) != decryptScratch_.end();
    }

    void collect(OpContext& ctx) {
        const std::string& cribText = p_.crib;
        crib_.assign(cribText.begin(), cribText.end());
        std::vector<Candidate> listed;
        if (keyLen_ == 1) {
            // Every key is a candidate, by score and then by its byte value; a crib keeps only
            // the keys whose result contains it, in that order, until Results is full
            std::vector<int> order(256);
            std::iota(order.begin(), order.end(), 0);
            std::sort(order.begin(), order.end(), [this](int a, int b) {
                return scores_[a] != scores_[b] ? scores_[a] < scores_[b] : a < b;
            });
            int kept = 0;
            for (int v : order) {
                std::vector<uint8_t> key{static_cast<uint8_t>(v)};
                if (!hasCrib(key)) continue;
                Candidate c;
                c.key = key;
                c.score = scores_[v];
                listed.push_back(c);
                if (++kept == p_.resultCount) break;
            }
        } else {
            std::vector<uint8_t> key(static_cast<size_t>(keyLen_));
            for (int c = 0; c < keyLen_; ++c) key[c] = bestValue_[c];
            if (!hasCrib(key)) throw InputError(spec::errors::noCrib);
            Candidate c;
            c.key = key;
            c.score = scoreKey(key);
            listed.push_back(c);
        }
        if (listed.empty()) throw InputError(spec::errors::noCrib);
        bestKey_ = listed.front().key;
        // The Results record: an array of the candidates, each its key in hex, its score and a
        // preview of 64 bytes of its decryption. Over bytes of its own (ownBytes), the strings
        // made for it (text_score.h's preview)
        record::TreeRecord tree(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder out(tree);
        out.beginRoot(0, 0, true);
        for (const Candidate& c : listed) {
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

    spec::Params p_;
    Phase phase_ = Phase::init;
    uint64_t inputSize_ = 0, written_ = 0;
    std::vector<uint8_t> sample_;
    size_t sampleLen_ = 0;
    int keyLen_ = 1;
    int chunk_ = 0;
    bool solveDone_ = false;
    std::vector<double> scores_; // length 1: every key's score
    // Longer keys: each column's best score and byte value, sized to the key length in init
    std::vector<double> best_;
    std::vector<uint8_t> bestValue_;
    std::vector<uint8_t> bestKey_, crib_, textChunk_;
    // hasCrib's scratch buffer, reused across candidates; mutable because the check is logically
    // const even though it writes this buffer
    mutable std::vector<uint8_t> decryptScratch_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bits_logic_xor_bruteforce, XorBruteForce)
