// Escape Unicode: characters as their code points in one of four forms, the rest kept as written.
// - \u: \uXXXX, a character past U+FFFF as its UTF-16 surrogate pair (two escapes);
// - U+: U+XXXX, four hex digits, or five or six past U+FFFF (The Unicode Standard's notation).
//   U+ has no end mark and is read with up to six digits, so an escape followed by a hex digit
//   that is kept as written gets six, zero-padded (U+0000E9 before "1"), and reads back;
// - %u: %uXXXX, surrogate pairs as \u's (the old JavaScript escape());
// - HTML/XML: &#xXXXX;, a hexadecimal character reference with no leading zeros (XML 1.0
//   section 4.1, the HTML Standard's "Character references").
// Which: every character from U+0080 (Non-ASCII only), or every character (Everything). Hex is
// upper case, or lower case with Lower case. The input is read as UTF-8; bytes that aren't are
// refused at their first byte.
//
// Streaming: a character cut between pieces waits in the UTF-8 reader, and a U+ escape waits for
// the character after it. Not seekable.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/utf8_reader.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_unicode_escape;

class UnicodeEscape : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        digits_ = p_.lowerCase ? "0123456789abcdef" : "0123456789ABCDEF";
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            uint8_t b = piece.data[i];
            auto s = utf8_.push(b, offset_);
            if (s == text::Utf8Reader::Step::Bad) badUtf8(utf8_.start());
            if (s != text::Utf8Reader::Step::Char) continue;
            uint32_t cp = utf8_.cp();
            bool kept = cp < 0x80 && p_.what == spec::What::nonAscii;
            if (waiting_) {
                // Six digits when a hex digit is written right after, which would extend it
                waiting_ = false;
                uPlus(w, waitingCp_, kept && hexDigit(cp));
            }
            if (kept) {
                w.put(b);
                continue;
            }
            if (p_.style == spec::Style::uPlus) {
                waiting_ = true;
                waitingCp_ = cp;
                continue;
            }
            escape(w, cp);
        }
        w.flush();
    }

    void end(OpContext& ctx) override {
        if (utf8_.pending()) badUtf8(utf8_.start());
        if (waiting_) {
            SinkWriter w(ctx.out(spec::outputs::out));
            uPlus(w, waitingCp_, false);
            w.flush();
        }
    }

private:
    static bool hexDigit(uint32_t c) {
        return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
    }

    void uPlus(SinkWriter& w, uint32_t cp, bool six) const {
        w.put('U');
        w.put('+');
        hex(w, cp, six ? 6 : cp < 0x10000 ? 4 : cp < 0x100000 ? 5 : 6);
    }

    [[noreturn]] static void badUtf8(uint64_t at) {
        throw InputError(spec::errors::badUtf8, {{"offset", std::to_string(at)}});
    }

    void hex(SinkWriter& w, uint32_t v, int digits) const {
        for (int k = digits - 1; k >= 0; --k) {
            w.put(static_cast<uint8_t>(digits_[(v >> (4 * k)) & 15]));
        }
    }

    // A UTF-16 code unit after its two-character prefix
    void unit(SinkWriter& w, char lead, uint32_t u) const {
        w.put(static_cast<uint8_t>(lead));
        w.put('u');
        hex(w, u, 4);
    }

    void escape(SinkWriter& w, uint32_t cp) const {
        switch (p_.style) {
        case spec::Style::backslash:
        case spec::Style::percent: {
            char lead = p_.style == spec::Style::backslash ? '\\' : '%';
            if (cp < 0x10000) return unit(w, lead, cp);
            uint32_t v = cp - 0x10000;
            unit(w, lead, 0xD800 + (v >> 10));
            unit(w, lead, 0xDC00 + (v & 0x3FF));
            return;
        }
        case spec::Style::uPlus:
            uPlus(w, cp, false);
            return;
        case spec::Style::html: {
            w.put('&');
            w.put('#');
            w.put('x');
            int n = 1;
            while (n < 6 && (cp >> (4 * n)) != 0) ++n;
            hex(w, cp, n);
            w.put(';');
            return;
        }
        }
    }

    spec::Params p_;
    text::Utf8Reader utf8_;
    const char* digits_ = "0123456789ABCDEF";
    // A U+ escape written once the next character shows its width
    bool waiting_ = false;
    uint32_t waitingCp_ = 0;
    uint64_t offset_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_unicode_escape, UnicodeEscape)
