// Strings (task 140; ENGINE.md, "Strings"): the runs of printable characters, as GNU strings reads
// them by default: 0x20 to 0x7E and tab, one byte a character (ASCII), or two with a zero high byte
// (UTF-16LE, at either alignment, as strings -el), or both. Find all's three outputs: Matches (a
// record of the runs in the order they start: text, start, end, encoding), Values (the runs' bytes,
// slices of the input) and Count.
//
// Windowed, a whole op in steps (about `bytes` of the input a step): its outputs share the input,
// as Find all's do, which a streaming op can't. The input is read a span at a time, never whole;
// each run's state goes on from one span to the next, so a run across a chunk is found whole.
// UTF-16LE's two alignments can't overlap (a unit's second byte is 0, which no unit starts with),
// and an ASCII run can sit inside a UTF-16LE one (Shortest 1): the runs wait in `pending_` until
// no open run can start before them.
//
// Most matches (task 144): past it, Strings stops reading and gives the first `maxMatches` runs on
// all three outputs, never an error. The last run given says so in Matches (`truncated: true`,
// `stoppedAt`: where the first run not given starts, so every run before it is given), and the
// internal output Truncated is true, for the node's note. Count is the count given.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "record/match_record.h"
#include "record/record.h"

#include <algorithm>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::extract_strings_find;

inline bool printable(uint8_t c) {
    return (c >= 0x20 && c <= 0x7E) || c == 0x09;
}

class Strings : public WholeOp {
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
        while (pos_ < stop && !capped_) {
            ctx.checkCancel();
            SpanPin span = in.span(pos_);
            const uint8_t* d = span.data();
            uint64_t s0 = span.start();
            uint64_t end = std::min<uint64_t>(stop, s0 + span.size());
            for (uint64_t k = pos_; k < end; ++k) {
                uint8_t c = d[k - s0];
                if (ascii_) {
                    if (printable(c)) {
                        if (!a_.len) a_.start = k;
                        ++a_.len;
                    } else {
                        close(ctx, in, a_, false);
                    }
                }
                // The UTF-16LE unit (prev, c) that starts at k - 1
                if (wide_ && k > 0) {
                    Run& w = w_[(k - 1) & 1];
                    if (printable(prev_) && c == 0) {
                        if (!w.len) w.start = k - 1;
                        ++w.len;
                    } else {
                        close(ctx, in, w, true);
                    }
                }
                prev_ = c;
            }
            pos_ = end;
            release(ctx, in);
            ctx.progress.set(pos_, size);
        }
        if (pos_ < size && !capped_) return false;
        close(ctx, in, a_, false);
        close(ctx, in, w_[0], true);
        close(ctx, in, w_[1], true);
        release(ctx, in);
        finish(ctx, in);
        return true;
    }

private:
    struct Run {
        uint64_t start = 0, len = 0; // len in characters
    };
    struct Found {
        uint64_t start, bytes;
        bool wide;
    };

    void start(OpContext& ctx, const Value& in) {
        auto p = spec::readParams(ctx.params);
        ascii_ = p.encoding != spec::Encoding::utf16le;
        wide_ = p.encoding != spec::Encoding::ascii;
        shortest_ = static_cast<uint64_t>(p.shortest);
        limit_ = static_cast<uint64_t>(p.maxMatches);
        record_ =
            std::make_unique<record::MatchRecord>(ctx.store(), in.rope(), ctx.limits.outputBudget);
        ChunkSink& values = ctx.out(spec::outputs::values);
        values.appendShared(in.rope());
        values_ =
            std::make_unique<list::Builder>(ctx.store(), values, ValueType::Bytes, list::kSource);
    }

    // A run ends: a match if it's long enough, waiting for the runs that may start before it
    void close(OpContext& ctx, const Value& in, Run& r, bool wide) {
        if (r.len >= shortest_) {
            Found f{r.start, wide ? r.len * 2 : r.len, wide};
            auto at = std::upper_bound(
                pending_.begin(), pending_.end(), f, [](const Found& x, const Found& y) {
                    return x.start != y.start ? x.start < y.start : !x.wide && y.wide;
                });
            pending_.insert(at, f);
            if (pending_.size() > 4096) release(ctx, in);
        }
        r.len = 0;
    }

    // The pending runs no open run can come before, in order
    void release(OpContext& ctx, const Value& in) {
        uint64_t open = UINT64_MAX;
        if (a_.len) open = std::min(open, a_.start);
        for (const Run& w : w_)
            if (w.len) open = std::min(open, w.start);
        size_t n = 0;
        while (n < pending_.size() && pending_[n].start < open) {
            emit(ctx, in, pending_[n]);
            ++n;
        }
        pending_.erase(pending_.begin(), pending_.begin() + static_cast<std::ptrdiff_t>(n));
    }

    // A run in order: written, except the last one Most matches allows, which waits to know
    // whether another comes after it (then it's written as the truncated one, and reading stops)
    void emit(OpContext& ctx, const Value& in, const Found& f) {
        if (capped_) return;
        if (held_) {
            write(ctx, in, *held_, true, f.start);
            held_.reset();
            capped_ = true;
            return;
        }
        if (record_->matches() + 1 >= limit_) {
            held_ = f;
            return;
        }
        write(ctx, in, f, false, 0);
    }

    void write(OpContext& ctx, const Value& in, const Found& f, bool truncated,
               uint64_t stoppedAt) {
        bytes_.resize(static_cast<size_t>(f.bytes));
        in.read(f.start, bytes_.size(), bytes_.data());
        text_.clear();
        for (size_t i = 0; i < bytes_.size(); i += f.wide ? 2 : 1)
            text_.push_back(static_cast<char>(bytes_[i]));
        record_->beginMatch(f.start, f.bytes);
        record_->string("text", text_);
        record_->number("start", f.start);
        record_->number("end", f.start + f.bytes);
        record_->string("encoding", f.wide ? "utf-16le" : "ascii");
        if (truncated) {
            record_->boolean("truncated", true);
            record_->number("stoppedAt", stoppedAt);
        }
        record_->endMatch();
        values_->add(f.start, f.bytes);
        if ((record_->matches() & 1023) == 0) ctx.checkCancel();
    }

    void finish(OpContext& ctx, const Value& in) {
        // The input ended with no run past the last one allowed: it's given as any other
        if (held_) write(ctx, in, *held_, false, 0);
        held_.reset();
        record_->finish(ctx.out(spec::outputs::matches));
        values_->finish();
        auto n = record::numberValue(std::to_string(record_->matches()));
        ctx.out(spec::outputs::count).write(n.value.data(), n.value.size());
        ctx.out(spec::outputs::truncated).put(capped_ ? 1 : 0);
    }

    bool ascii_ = true, wide_ = false, capped_ = false;
    std::optional<Found> held_;
    uint64_t shortest_ = 4, limit_ = 0, pos_ = 0;
    uint8_t prev_ = 0;
    Run a_, w_[2];
    std::vector<Found> pending_;
    std::vector<uint8_t> bytes_;
    std::string text_;
    std::unique_ptr<record::MatchRecord> record_;
    std::unique_ptr<list::Builder> values_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(extract_strings_find, Strings)
