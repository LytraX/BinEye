// Find bytes (task 132; bitsmixer-nodes.md row 25; ENGINE.md, "Find bytes"): every place a run of
// bytes occurs in the input, left to right; after a match the search goes on past it, or one byte
// on with Overlapping. Three outputs:
// - Offsets: a list of numbers, each match's first byte;
// - Matches: a record whose root is an array of the matches (record/match_record.h), each an
//   object of its start and end (the byte past its last), its range the match's, so a Tree view's
//   row highlights it in a Hex view of the input;
// - Count.
// The vectors are made by scripts/bitsmixer/text-oracle.py (Python's bytes.find in a loop).
//
// Windowed: the input is read a span at a time, never whole, and a match that crosses two spans is
// found as any other (Knuth-Morris-Pratt keeps its state from one byte to the next, so the time is
// linear whatever the pattern; while no match is under way, memchr skips to the pattern's first
// byte). A whole op in steps: about `bytes` of the input a step.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "record/match_record.h"
#include "record/record.h"

#include <algorithm>
#include <cstring>
#include <memory>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_find_find;

class FindBytes : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        if (!record_) start(ctx, in);
        uint64_t size = in.size();
        uint64_t stop = bytes >= size - pos_ ? size : pos_ + bytes;
        size_t m = pat_.size();
        while (pos_ < stop) {
            ctx.checkCancel();
            SpanPin span = in.span(pos_);
            const uint8_t* d = span.data();
            uint64_t s0 = span.start();
            uint64_t end = std::min<uint64_t>(stop, s0 + span.size());
            uint64_t at = pos_;
            while (at < end) {
                if (j_ == 0) {
                    // No match under way: on to the next first byte
                    const void* hit =
                        std::memchr(d + (at - s0), pat_[0], static_cast<size_t>(end - at));
                    if (!hit) {
                        at = end;
                        break;
                    }
                    at = s0 + static_cast<uint64_t>(static_cast<const uint8_t*>(hit) - d);
                }
                uint8_t c = d[at - s0];
                while (j_ > 0 && pat_[j_] != c) j_ = fail_[j_ - 1];
                if (pat_[j_] == c) ++j_;
                ++at;
                if (j_ == m) {
                    found(ctx, at - m);
                    j_ = overlapping_ ? fail_[m - 1] : 0;
                }
            }
            pos_ = at;
            ctx.progress.set(pos_, size);
        }
        if (pos_ < size) return false;
        finish(ctx);
        return true;
    }

private:
    void start(OpContext& ctx, const Value& in) {
        auto p = spec::readParams(ctx.params);
        if (p.pattern.empty()) throw InputError(spec::errors::patternEmpty);
        pat_ = p.pattern;
        overlapping_ = p.overlapping;
        limit_ = static_cast<uint64_t>(p.maxMatches);
        fail_.assign(pat_.size(), 0);
        for (size_t k = 1, j = 0; k < pat_.size(); ++k) {
            while (j > 0 && pat_[k] != pat_[j]) j = fail_[j - 1];
            if (pat_[k] == pat_[j]) ++j;
            fail_[k] = j;
        }
        record_ =
            std::make_unique<record::MatchRecord>(ctx.store(), in.rope(), ctx.limits.outputBudget);
        offsets_ = std::make_unique<list::Builder>(ctx.store(), ctx.out(spec::outputs::offsets),
                                                   ValueType::Number);
    }

    void found(OpContext& ctx, uint64_t start) {
        if (record_->matches() >= limit_)
            throw LimitError(spec::errors::limitMatches, {{"limit", std::to_string(limit_)}});
        uint64_t end = start + pat_.size();
        record_->beginMatch(start, pat_.size());
        record_->number("start", start);
        record_->number("end", end);
        record_->endMatch();
        // The offset as a number value, in the list's payload
        ChunkSink& out = ctx.out(spec::outputs::offsets);
        auto n = record::numberValue(std::to_string(start));
        uint64_t at = out.written();
        out.write(n.value.data(), n.value.size());
        offsets_->add(at, n.value.size());
    }

    void finish(OpContext& ctx) {
        record_->finish(ctx.out(spec::outputs::matches));
        offsets_->finish();
        auto n = record::numberValue(std::to_string(record_->matches()));
        ctx.out(spec::outputs::count).write(n.value.data(), n.value.size());
    }

    std::vector<uint8_t> pat_;
    std::vector<size_t> fail_;
    bool overlapping_ = false;
    uint64_t limit_ = 0, pos_ = 0;
    size_t j_ = 0;
    std::unique_ptr<record::MatchRecord> record_;
    std::unique_ptr<list::Builder> offsets_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_find_find, FindBytes)
