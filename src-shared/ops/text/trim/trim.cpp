// Trim (task 132; ENGINE.md, "The text ops"): a text without the white space (Unicode's
// White_Space) or the chosen characters at its start, its end, or both. Characters are code
// points; a byte that isn't UTF-8 is a character that's never trimmed. The vectors are made by
// scripts/bitsmixer/text-oracle.py from Python's str.strip(), lstrip() and rstrip() with the
// White_Space set read from the UCD.
//
// The output is a slice of the input, shared when it's large (unicode::emitRange). A whole op in
// steps: the scan from the start takes about `bytes` a step (a text of white space alone is read
// once).
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/unicode.h"

#include <algorithm>
#include <memory>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_trim_trim;

class Trim : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        if (!started_) {
            auto p = spec::readParams(ctx.params);
            these_ = p.what == spec::What::these;
            if (these_) set_ = unicode::codePoints(p.characters);
            std::sort(set_.begin(), set_.end());
            front_ = p.where != spec::Where::end;
            back_ = p.where != spec::Where::start;
            reader_ = std::make_unique<unicode::Reader>(in);
            begin_ = 0;
            end_ = in.size();
            started_ = true;
        }
        // The start: past every character to trim
        if (front_ && !frontDone_) {
            uint64_t stop = bytes == UINT64_MAX ? UINT64_MAX : reader_->position() + bytes;
            unicode::Decoded d;
            uint64_t at = 0;
            for (;;) {
                if (reader_->position() >= stop) {
                    ctx.checkCancel();
                    return false;
                }
                if (!reader_->next(d, at)) {
                    begin_ = end_;
                    break;
                }
                if (!trimmed(d)) {
                    begin_ = at;
                    break;
                }
            }
            frontDone_ = true;
        }
        // The end: back to the last character not trimmed (never past the start)
        if (back_) {
            while (end_ > begin_) {
                uint64_t start = 0;
                unicode::Decoded d = unicode::before(in, end_, start);
                if (start < begin_ || !trimmed(d)) break;
                end_ = start;
            }
        }
        unicode::emitRange(in, begin_, end_, ctx.out(spec::outputs::out));
        return true;
    }

private:
    bool trimmed(const unicode::Decoded& d) const {
        if (!d.valid) return false;
        if (!these_) return unicode::whiteSpace(d.cp);
        return std::binary_search(set_.begin(), set_.end(), d.cp);
    }

    bool started_ = false, frontDone_ = false, these_ = false, front_ = true, back_ = true;
    std::vector<uint32_t> set_;
    std::unique_ptr<unicode::Reader> reader_;
    uint64_t begin_ = 0, end_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_trim_trim, Trim)
