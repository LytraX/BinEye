// Contains bytes (task 134; the Check monitor's contains, starts with and ends with on bytes):
// whether a run of bytes occurs in the input, byte by byte.
// - At the start: the input's first bytes, as many as the pattern has, and nothing else;
// - at the end: its last ones, and nothing else;
// - anywhere: the input read a span at a time, Knuth-Morris-Pratt keeping its state from one
//   span to the next (Find bytes' search: linear whatever the pattern; while no match is under
//   way, memchr skips to the pattern's first byte), stopping at the first match. A whole op in
//   steps of about `bytes` of the input a step.
// An empty pattern is the node's error, as Find bytes' is. The vectors are made by
// scripts/bitsmixer/check-oracle.py (Python's `in`, bytes.startswith and bytes.endswith).
//
// Ignore ASCII case (task 141 fix 1): the pattern and the input's bytes are compared with A–Z
// folded to a–z, nothing else. The search is the same KMP over folded bytes; the memchr skip looks
// for the first byte's two cases when it's a letter (the earlier of two memchr hits).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_test_contains;

constexpr std::array<uint8_t, 256> kLowerAscii = [] {
    std::array<uint8_t, 256> t{};
    for (int c = 0; c < 256; ++c) t[c] = static_cast<uint8_t>(c >= 'A' && c <= 'Z' ? c + 32 : c);
    return t;
}();

class ContainsBytes : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        if (!started_) start(ctx);
        uint64_t size = in.size();
        uint64_t m = pat_.size();
        if (where_ != spec::Where::anywhere) {
            bool yes = false;
            if (size >= m) {
                std::vector<uint8_t> edge(static_cast<size_t>(m));
                in.read(where_ == spec::Where::start ? 0 : size - m, edge.size(), edge.data());
                if (fold_)
                    for (uint8_t& c : edge) c = kLowerAscii[c];
                yes = edge == pat_;
            }
            ctx.out(spec::outputs::out).put(yes ? 1 : 0);
            return true;
        }
        uint64_t stop = bytes >= size - pos_ ? size : pos_ + bytes;
        while (pos_ < stop) {
            ctx.checkCancel();
            SpanPin span = in.span(pos_);
            const uint8_t* d = span.data();
            uint64_t s0 = span.start();
            uint64_t end = std::min<uint64_t>(stop, s0 + span.size());
            uint64_t at = pos_;
            while (at < end) {
                if (j_ == 0) {
                    const uint8_t* from = d + (at - s0);
                    auto len = static_cast<size_t>(end - at);
                    const auto* hit = static_cast<const uint8_t*>(std::memchr(from, pat_[0], len));
                    if (other_ != pat_[0]) {
                        // The first byte's other case: the earlier hit, in what's before the first
                        size_t upTo = hit ? static_cast<size_t>(hit - from) : len;
                        const auto* h2 =
                            static_cast<const uint8_t*>(std::memchr(from, other_, upTo));
                        if (h2) hit = h2;
                    }
                    if (!hit) {
                        at = end;
                        break;
                    }
                    at = s0 + static_cast<uint64_t>(hit - d);
                }
                uint8_t c = fold_ ? kLowerAscii[d[at - s0]] : d[at - s0];
                while (j_ > 0 && pat_[j_] != c) j_ = fail_[j_ - 1];
                if (pat_[j_] == c) ++j_;
                ++at;
                if (j_ == m) {
                    ctx.out(spec::outputs::out).put(1);
                    return true;
                }
            }
            pos_ = at;
            ctx.progress.set(pos_, size);
        }
        if (pos_ < size) return false;
        ctx.out(spec::outputs::out).put(0);
        return true;
    }

private:
    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        if (p.pattern.empty()) throw InputError(spec::errors::patternEmpty);
        pat_ = p.pattern;
        where_ = p.where;
        fold_ = p.ignoreCase;
        if (fold_)
            for (uint8_t& c : pat_) c = kLowerAscii[c];
        // memchr's second byte: the first byte's upper case when folding a letter, else itself
        other_ = fold_ && pat_[0] >= 'a' && pat_[0] <= 'z' ? static_cast<uint8_t>(pat_[0] - 32)
                                                           : pat_[0];
        fail_.assign(pat_.size(), 0);
        for (size_t k = 1, j = 0; k < pat_.size(); ++k) {
            while (j > 0 && pat_[k] != pat_[j]) j = fail_[j - 1];
            if (pat_[k] == pat_[j]) ++j;
            fail_[k] = j;
        }
        started_ = true;
    }

    std::vector<uint8_t> pat_;
    std::vector<size_t> fail_;
    spec::Where where_ = spec::Where::anywhere;
    bool started_ = false, fold_ = false;
    uint8_t other_ = 0;
    uint64_t pos_ = 0;
    size_t j_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_test_contains, ContainsBytes)
