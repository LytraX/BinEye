// Change case (task 132; ENGINE.md, "Case mapping"): Upper, Lower, Title, Upper first or Lower
// first by Unicode's full default mappings (unicode_tables.inc, the UCD's version there), with no
// locale.
//
// - Upper and Lower: each code point's full mapping (SpecialCasing's unconditional rows first, then
//   UnicodeData's simple ones), so ß is SS and the text may get longer.
// - Final sigma (the standard's Final_Sigma, 3.13): a capital sigma lowers to ς when the code
//   point before it, past any Case_Ignorable ones, is Cased, and the one after it, past any
//   Case_Ignorable ones, isn't (or there's none); else to σ. The same test as CPython's, whose
//   str.lower() is case-oracle.py's oracle.
// - Title: a word is a run of letters (L*), marks (M*), decimal digits (Nd) and the apostrophes '
//   and ’. A word's first Cased code point takes its titlecase mapping, the rest of the word is
//   lowered (final sigma too). Anything else isn't changed and ends the word. Simpler than UAX
//   #29's word boundaries on purpose: don't stays one word.
// - Upper first and Lower first (task 133): the text's first letter (the first code point of
//   general category L*) to its full titlecase mapping, everything else lowered (final sigma too);
//   or the first letter to its full lowercase mapping (final sigma's test too), everything else
//   uppered. The first letter of the whole text: a list of lines does it per line by the lifting
//   rule. A text with no letter is all lowered or all uppered.
// - A byte that isn't UTF-8 is kept as it is.
//
// A whole op in steps, about `bytes` of the input a step.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/unicode.h"

#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_case_change;
using unicode::Case;

constexpr uint32_t kCapitalSigma = 0x3A3;

class ChangeCase : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        if (!reader_) {
            auto p = spec::readParams(ctx.params);
            to_ = p.to;
            reader_ = std::make_unique<unicode::Reader>(in);
        }
        SinkWriter w(ctx.out(spec::outputs::out));
        uint64_t stop = bytes == UINT64_MAX ? UINT64_MAX : reader_->position() + bytes;
        unicode::Decoded d;
        uint64_t at = 0;
        uint32_t m[3];
        uint8_t b[4];
        while (reader_->position() < stop) {
            if (!reader_->next(d, at)) {
                w.flush();
                return true;
            }
            if (!d.valid) {
                // Not UTF-8: kept, and it's neither cased nor ignorable
                w.put(static_cast<uint8_t>(d.cp));
                lastCased_ = false;
                seen_ = true;
                inWord_ = false;
                continue;
            }
            uint32_t cp = d.cp;
            int n;
            if (to_ == spec::To::upper) {
                // No final sigma to look back for
                if (cp < 0x80) {
                    w.put(static_cast<uint8_t>(cp >= 'a' && cp <= 'z' ? cp - 32 : cp));
                    continue;
                }
                n = unicode::map(cp, Case::Upper, m);
                for (int i = 0; i < n; ++i) {
                    int k = unicode::encode(m[i], b);
                    w.write(b, static_cast<size_t>(k));
                }
                continue;
            } else if (to_ == spec::To::lower) {
                if (cp < 0x80) {
                    // ASCII, without a lookup of its mapping: a letter is Cased, and the table
                    // says which others are Case_Ignorable (' . : ^ `)
                    bool letter = (cp | 0x20) >= 'a' && (cp | 0x20) <= 'z';
                    w.put(static_cast<uint8_t>(cp >= 'A' && cp <= 'Z' ? cp + 32 : cp));
                    if (!unicode::caseIgnorable(cp)) {
                        lastCased_ = letter;
                        seen_ = true;
                    }
                    continue;
                }
                n = lower(in, cp, at + static_cast<uint64_t>(d.len), m);
            } else if (to_ == spec::To::upperFirst || to_ == spec::To::lowerFirst) {
                uint64_t after = at + static_cast<uint64_t>(d.len);
                bool up = to_ == spec::To::upperFirst;
                if (!first_ && unicode::letter(cp)) {
                    first_ = true;
                    n = up ? unicode::map(cp, Case::Title, m) : lower(in, cp, after, m);
                } else {
                    n = up ? lower(in, cp, after, m) : unicode::map(cp, Case::Upper, m);
                }
            } else if (!unicode::wordChar(cp)) {
                inWord_ = false;
                m[0] = cp;
                n = 1;
            } else {
                if (!inWord_) titled_ = false;
                inWord_ = true;
                if (!titled_ && unicode::cased(cp)) {
                    titled_ = true;
                    n = unicode::map(cp, Case::Title, m);
                } else {
                    n = lower(in, cp, at + static_cast<uint64_t>(d.len), m);
                }
            }
            // Final sigma's look back: the last code point that isn't Case_Ignorable
            if (!unicode::caseIgnorable(cp)) {
                lastCased_ = unicode::cased(cp);
                seen_ = true;
            }
            for (int i = 0; i < n; ++i) {
                int k = unicode::encode(m[i], b);
                w.write(b, static_cast<size_t>(k));
            }
        }
        w.flush();
        ctx.checkCancel();
        return false;
    }

private:
    int lower(const Value& in, uint32_t cp, uint64_t after, uint32_t m[3]) {
        if (cp != kCapitalSigma) return unicode::map(cp, Case::Lower, m);
        m[0] = seen_ && lastCased_ && !casedAfter(in, after) ? 0x3C2 : 0x3C3;
        return 1;
    }

    // Whether the first code point at or after `pos` that isn't Case_Ignorable is Cased
    static bool casedAfter(const Value& in, uint64_t pos) {
        uint8_t buf[64];
        for (;;) {
            size_t n = in.read(pos, sizeof buf, buf);
            if (n == 0) return false;
            size_t i = 0;
            while (i < n) {
                // A sequence cut by the block: read again from its start
                if (i > 0 && i + 4 > n && pos + n < in.size()) break;
                unicode::Decoded d = unicode::decode(buf + i, n - i);
                if (!d.valid) return false;
                if (!unicode::caseIgnorable(d.cp)) return unicode::cased(d.cp);
                i += static_cast<size_t>(d.len);
            }
            pos += i;
        }
    }

    spec::To to_ = spec::To::upper;
    std::unique_ptr<unicode::Reader> reader_;
    bool lastCased_ = false, seen_ = false, inWord_ = false, titled_ = false, first_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_case_change, ChangeCase)
