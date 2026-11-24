// Split (task 131; bitsmixer-lists.md 3): a text or bytes into a list, at each line break or at a
// separator. No standard; the vectors are made by scripts/bitsmixer/list-oracle.py from Python's
// str.splitlines() and bytes.split().
//
// - The list shares its input as its payload (list::kSource): each item is a slice of the input,
//   nothing copied, and its offset is the input's, so the page shows an item where it is.
// - Lines: LF, CRLF and CR each end a line; a break at the very end ends the last line and makes
//   no empty item after it, as bytes.splitlines() does. A CRLF cut across two pieces is one break:
//   the LF is read from the next piece.
// - A separator: every occurrence, left to right, not overlapping; the items between them, the
//   first and the last too (empty when the input starts or ends with one), as split() does.
// - Keep empty items off: the empty ones are left out. Most items: at most that many, the last one
//   holding the rest of the input as it is (a separator or line breaks in it), so nothing is lost.
// - A text's list is a list of texts: its separator must be valid UTF-8, so each item is too.
// - A pattern (task 132; bytes too since task 135): the items between the matches of a regular
// expression
//   (RE2, text/regex.h), the empty matches by the regex ops' rule, so a pattern that can match
//   nothing splits between characters, with an empty item at each end, as Python's re.split()
//   does. The text is read in one piece (RE2 matches a contiguous string).
//
// A whole op in steps (WholeOp::step): about `bytes` of the input a step.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "text/regex.h"

#include <algorithm>
#include <cstring>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_split_split;

#include "text/regex_errors.inc"

class Split : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        if (!started_) start(ctx, in);
        if (view_) return stepPattern(ctx, bytes);
        uint64_t stop = size_ - pos_ > bytes ? pos_ + bytes : size_;
        while (pos_ < stop && !rest_) {
            ctx.checkCancel();
            SpanPin span = in.span(pos_);
            const uint8_t* d = span.data();
            uint64_t s0 = span.start();
            uint64_t end = std::min<uint64_t>(stop, s0 + span.size());
            if (lines_) {
                for (uint64_t at = pos_; at < end && !rest_; ++at) {
                    uint8_t c = d[at - s0];
                    pos_ = at + 1;
                    if (c == '\n') {
                        item(at, at + 1);
                    } else if (c == '\r') {
                        // A CRLF is one break, its LF read from the next piece when it's there
                        uint64_t e = at + 1;
                        if (e < size_) {
                            uint8_t next = 0;
                            if (e < s0 + span.size())
                                next = d[e - s0];
                            else
                                in.read(e, 1, &next);
                            if (next == '\n') ++e;
                        }
                        item(at, e);
                        at = e - 1;
                        pos_ = e;
                    }
                }
            } else {
                size_t n = sep_.size();
                for (uint64_t at = pos_; at < end && !rest_;) {
                    const uint8_t* hit = static_cast<const uint8_t*>(
                        std::memchr(d + (at - s0), sep_[0], static_cast<size_t>(end - at)));
                    if (!hit) {
                        at = end;
                        pos_ = at;
                        break;
                    }
                    at = s0 + static_cast<uint64_t>(hit - d);
                    if (matches(in, d, s0, span.size(), at)) {
                        item(at, at + n);
                        at += n;
                    } else {
                        ++at;
                    }
                    pos_ = at;
                    if (at >= s0 + span.size()) break; // past this piece: take the next one
                }
            }
            ctx.progress.set(pos_, size_);
        }
        if (pos_ < size_ && !rest_) return false;
        // The last item: what's after the last break (none after a final line break), or the
        // rest when the limit is reached
        if (!lines_ || start_ < size_) emit(start_, size_);
        builder_->finish();
        return true;
    }

private:
    void start(OpContext& ctx, const Value& in) {
        p_ = spec::readParams(ctx.params);
        size_ = in.size();
        lines_ = p_.by == spec::By::lines;
        sep_ = p_.separator;
        bool text = ctx.outputType(spec::outputs::out).base == ValueType::Text;
        if (p_.by == spec::By::pattern) {
            // On bytes (task 135), each byte a character (RE2's Latin-1 mode, regex.h)
            try {
                re_ = std::make_unique<regex::Regex>(
                    p_.pattern, regex::Flags{p_.ignoreCase, p_.multiLine, p_.dotAll, !text});
            } catch (const regex::RegexError& e) {
                throwRegex(e);
            }
            view_ = std::make_unique<regex::Contiguous>(in);
            lines_ = false;
        }
        if (!lines_ && text && !list::validUtf8(sep_.data(), sep_.size()))
            throw InputError(spec::errors::separatorNotText);
        ChunkSink& out = ctx.out(spec::outputs::out);
        out.appendShared(in.rope());
        builder_ = std::make_unique<list::Builder>(
            ctx.store(), out, text ? ValueType::Text : ValueType::Bytes, list::kSource);
        rest_ = p_.limit == 1;
        started_ = true;
    }

    // A pattern's matches: the items between them, about `bytes` of the text a step
    bool stepPattern(OpContext& ctx, uint64_t bytes) {
        // The text in one piece first, about `bytes` a step
        if (!view_->fill(bytes)) {
            ctx.checkCancel();
            return false;
        }
        if (!matcher_) matcher_ = std::make_unique<regex::Matcher>(*re_, view_->view());
        uint64_t stop = bytes == UINT64_MAX ? UINT64_MAX : matcher_->position() + bytes;
        std::vector<regex::Span> m;
        bool more = true;
        while (!rest_ && matcher_->position() < stop) {
            if (!matcher_->next(m)) {
                more = false;
                break;
            }
            item(m[0].begin, m[0].end);
            ctx.checkCancel();
        }
        if (!rest_ && more) {
            ctx.progress.set(matcher_->position(), size_);
            return false;
        }
        emit(start_, size_);
        builder_->finish();
        return true;
    }

    // The separator at `at` (its first byte matched), read across pieces when it straddles them
    bool matches(const Value& in, const uint8_t* d, uint64_t s0, size_t len, uint64_t at) {
        size_t n = sep_.size();
        if (n == 1) return true;
        if (at + n > size_) return false;
        if (at - s0 + n <= len) return std::memcmp(d + (at - s0), sep_.data(), n) == 0;
        buf_.resize(n);
        in.read(at, n, buf_.data());
        return std::memcmp(buf_.data(), sep_.data(), n) == 0;
    }

    // A break [b, e): the item before it ends at b, the next starts at e
    void item(uint64_t b, uint64_t e) {
        emit(start_, b);
        start_ = e;
    }

    void emit(uint64_t b, uint64_t e) {
        if (rest_ && e != size_) return; // past the limit: the rest comes at the end
        if (!p_.keepEmpty && b == e) return;
        builder_->add(b, e - b);
        if (p_.limit > 0 && builder_->count() + 1 >= static_cast<uint64_t>(p_.limit)) rest_ = true;
    }

    spec::Params p_;
    bool started_ = false, lines_ = true, rest_ = false;
    uint64_t size_ = 0, pos_ = 0, start_ = 0;
    std::vector<uint8_t> sep_, buf_;
    std::unique_ptr<list::Builder> builder_;
    std::unique_ptr<regex::Regex> re_;
    std::unique_ptr<regex::Contiguous> view_;
    std::unique_ptr<regex::Matcher> matcher_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_split_split, Split)
