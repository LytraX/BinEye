// Line ends (ENGINE.md, "Line ends"): every line end of a text written as LF, CRLF or CR, and a
// count of the line ends it had. A line end is CRLF (one line end, never a CR and an LF), a lone LF
// or a lone CR; a CR at the very end is a lone CR. Every other byte is kept, so any ASCII-based
// encoding works. Keep writes nothing new: the output is the input (shared when it's large), and
// only Found is made. The vectors are made by scripts/bitsmixer/text-oracle.py from Python's
// re.sub and bytes.count.
//
// A whole op in steps, about `bytes` of the input a step. A CR at a step's (or a block's) end
// waits for the next byte to say whether it's a CRLF.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/tree_record.h"
#include "text/unicode.h"

#include <algorithm>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_lines_ends;

constexpr uint8_t kCr = 0x0D;
constexpr uint8_t kLf = 0x0A;
constexpr size_t kBlock = 4096;

class LineEnds : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        if (!started_) {
            to_ = spec::readParams(ctx.params).to;
            buf_.resize(kBlock);
            started_ = true;
        }
        const uint64_t size = in.size();
        const uint64_t stop = bytes == UINT64_MAX ? UINT64_MAX : pos_ + bytes;
        SinkWriter w(ctx.out(spec::outputs::text));
        while (pos_ < size && pos_ < stop) {
            size_t want = static_cast<size_t>(std::min<uint64_t>(kBlock, size - pos_));
            size_t n = in.read(pos_, want, buf_.data());
            if (n == 0) break;
            scan(w, buf_.data(), n);
            pos_ += n;
        }
        if (pos_ < size) {
            w.flush();
            ctx.checkCancel();
            return false;
        }
        // A CR the text ends with is a lone CR
        if (pendingCr_) {
            pendingCr_ = false;
            ++cr_;
            end(w);
        }
        w.flush();
        if (to_ == spec::To::keep) unicode::emitRange(in, 0, size, ctx.out(spec::outputs::text));
        found(ctx);
        return true;
    }

private:
    // One block: runs of other bytes written as they are, each line end as the chosen one
    void scan(SinkWriter& w, const uint8_t* d, size_t n) {
        const bool keep = to_ == spec::To::keep;
        size_t i = 0;
        if (pendingCr_) {
            pendingCr_ = false;
            if (d[0] == kLf) {
                ++crlf_;
                end(w);
                i = 1;
            } else {
                ++cr_;
                end(w);
            }
        }
        while (i < n) {
            size_t from = i;
            while (i < n && d[i] != kCr && d[i] != kLf) ++i;
            if (!keep && i > from) w.write(d + from, i - from);
            if (i == n) break;
            if (d[i] == kLf) {
                ++lf_;
                end(w);
                ++i;
            } else if (i + 1 == n) {
                // The block ends on a CR: the next byte says which line end it is
                pendingCr_ = true;
                ++i;
            } else if (d[i + 1] == kLf) {
                ++crlf_;
                end(w);
                i += 2;
            } else {
                ++cr_;
                end(w);
                ++i;
            }
        }
    }

    void end(SinkWriter& w) {
        switch (to_) {
        case spec::To::keep:
            return;
        case spec::To::lf:
            w.put(kLf);
            return;
        case spec::To::crlf:
            w.put(kCr);
            w.put(kLf);
            return;
        case spec::To::cr:
            w.put(kCr);
            return;
        }
    }

    void found(OpContext& ctx) {
        int kinds = (crlf_ > 0) + (lf_ > 0) + (cr_ > 0);
        const char* kind = kinds == 0  ? "none"
                           : kinds > 1 ? "mixed"
                           : crlf_     ? "crlf"
                           : lf_       ? "lf"
                                       : "cr";
        record::TreeRecord tree(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder b(tree);
        b.beginRoot(0, 0);
        b.number("crlf", crlf_);
        b.number("lf", lf_);
        b.number("cr", cr_);
        b.string("kind", kind);
        b.end();
        tree.finish(ctx.out(spec::outputs::found), b.item());
    }

    bool started_ = false, pendingCr_ = false;
    spec::To to_ = spec::To::lf;
    std::vector<uint8_t> buf_;
    uint64_t pos_ = 0, crlf_ = 0, lf_ = 0, cr_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_lines_ends, LineEnds)
