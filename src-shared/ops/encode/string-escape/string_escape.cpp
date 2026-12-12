// Escape string: text as the body of a string literal in one language's own escapes.
// - JSON (RFC 8259 section 7): " and \ as \" and \\, the controls U+0000 to U+001F as \b \f \n
//   \r \t or \u00XX. Non-ASCII too: every character from U+007F as \uXXXX, a character past U+FFFF
//   as its UTF-16 surrogate pair, as Python's json.dumps writes them with ensure_ascii. JSON has
//   one quote.
// - JavaScript (ECMA-262, "String Literals"): the quote and \ escaped, the controls U+0000 to
//   U+001F and U+007F as \b \t \n \v \f \r or \xHH. Non-ASCII too: U+0080 to U+00FF as \xHH, the
//   rest of the BMP as \uXXXX, past U+FFFF as \u{...}.
// - C (C11 6.4.4.4): on bytes, not characters. The quote and \ escaped, the controls 0x00 to 0x1F
//   and 0x7F as \a \b \f \n \r \t \v or \xHH. Non-ASCII too: every byte from 0x80 as \xHH (a
//   UTF-8 character's bytes each). A hex escape reads every hex digit after it, so a hex digit
//   written right after one is written as a three-digit octal escape instead. A ? right after a ?
//   is written \?, since ?? begins a trigraph (5.2.1.1) where a compiler still reads them.
// - Python (the str literal): the quote and \ escaped, the controls U+0000 to U+001F and U+007F as
//   \t \n \r or \xHH, as repr() writes them. Non-ASCII too: U+0080 to U+00FF as \xHH, the rest of
//   the BMP as \uXXXX, past U+FFFF as \UXXXXXXXX, as ascii() writes them.
// Hex is lower case. Only the chosen quote is escaped. The input is read as UTF-8 (except in C,
// which takes any bytes); bytes that aren't are refused at their first byte.
//
// Streaming: a character cut between pieces waits in the UTF-8 reader, and C remembers whether
// the last thing written was a hex escape and whether the last byte was a ?. Not seekable.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/utf8_reader.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_string_escape;

const char* const kHex = "0123456789abcdef";

bool hexDigit(uint32_t c) {
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

class StringEscape : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        nonAscii_ = p_.what == spec::What::nonAscii;
        quote_ = p_.style == spec::Style::json || p_.quote == spec::Quote::double_ ? '"' : '\'';
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        if (p_.style == spec::Style::c) {
            for (size_t i = 0; i < piece.size; ++i) cByte(w, piece.data[i]);
        } else {
            for (size_t i = 0; i < piece.size; ++i, ++offset_) {
                auto s = utf8_.push(piece.data[i], offset_);
                if (s == text::Utf8Reader::Step::Bad) badUtf8(utf8_.start());
                if (s == text::Utf8Reader::Step::Char) character(w, utf8_.cp());
            }
        }
        w.flush();
    }

    void end(OpContext& ctx) override {
        (void)ctx;
        if (utf8_.pending()) badUtf8(utf8_.start());
    }

private:
    [[noreturn]] static void badUtf8(uint64_t at) {
        throw InputError(spec::errors::badUtf8, {{"offset", std::to_string(at)}});
    }

    static void put(SinkWriter& w, const char* s) {
        while (*s) w.put(static_cast<uint8_t>(*s++));
    }

    static void hex(SinkWriter& w, uint32_t v, int digits) {
        for (int k = digits - 1; k >= 0; --k)
            w.put(static_cast<uint8_t>(kHex[(v >> (4 * k)) & 15]));
    }

    // \x and two hex digits
    static void hexByte(SinkWriter& w, uint32_t b) {
        put(w, "\\x");
        hex(w, b, 2);
    }

    static void u4(SinkWriter& w, uint32_t u) {
        put(w, "\\u");
        hex(w, u, 4);
    }

    void character(SinkWriter& w, uint32_t cp) {
        if (cp == static_cast<uint32_t>(quote_) || cp == '\\') {
            w.put('\\');
            w.put(static_cast<uint8_t>(cp));
            return;
        }
        switch (p_.style) {
        case spec::Style::json:
            json(w, cp);
            return;
        case spec::Style::javascript:
            javascript(w, cp);
            return;
        case spec::Style::python:
            python(w, cp);
            return;
        case spec::Style::c:
            return;
        }
    }

    void literal(SinkWriter& w, uint32_t cp) {
        uint8_t buf[4];
        int n = 0;
        if (cp < 0x80) {
            buf[n++] = static_cast<uint8_t>(cp);
        } else if (cp < 0x800) {
            buf[n++] = static_cast<uint8_t>(0xC0 | (cp >> 6));
            buf[n++] = static_cast<uint8_t>(0x80 | (cp & 0x3F));
        } else if (cp < 0x10000) {
            buf[n++] = static_cast<uint8_t>(0xE0 | (cp >> 12));
            buf[n++] = static_cast<uint8_t>(0x80 | ((cp >> 6) & 0x3F));
            buf[n++] = static_cast<uint8_t>(0x80 | (cp & 0x3F));
        } else {
            buf[n++] = static_cast<uint8_t>(0xF0 | (cp >> 18));
            buf[n++] = static_cast<uint8_t>(0x80 | ((cp >> 12) & 0x3F));
            buf[n++] = static_cast<uint8_t>(0x80 | ((cp >> 6) & 0x3F));
            buf[n++] = static_cast<uint8_t>(0x80 | (cp & 0x3F));
        }
        w.write(buf, static_cast<size_t>(n));
    }

    void json(SinkWriter& w, uint32_t cp) {
        if (cp < 0x20) {
            switch (cp) {
            case '\b':
                put(w, "\\b");
                return;
            case '\f':
                put(w, "\\f");
                return;
            case '\n':
                put(w, "\\n");
                return;
            case '\r':
                put(w, "\\r");
                return;
            case '\t':
                put(w, "\\t");
                return;
            default:
                u4(w, cp);
                return;
            }
        }
        if (!nonAscii_ || cp < 0x7F) return literal(w, cp);
        if (cp < 0x10000) return u4(w, cp);
        uint32_t v = cp - 0x10000;
        u4(w, 0xD800 + (v >> 10));
        u4(w, 0xDC00 + (v & 0x3FF));
    }

    void javascript(SinkWriter& w, uint32_t cp) {
        if (cp < 0x20 || cp == 0x7F) {
            switch (cp) {
            case '\b':
                put(w, "\\b");
                return;
            case '\t':
                put(w, "\\t");
                return;
            case '\n':
                put(w, "\\n");
                return;
            case '\v':
                put(w, "\\v");
                return;
            case '\f':
                put(w, "\\f");
                return;
            case '\r':
                put(w, "\\r");
                return;
            default:
                hexByte(w, cp);
                return;
            }
        }
        if (!nonAscii_ || cp < 0x80) return literal(w, cp);
        if (cp < 0x100) return hexByte(w, cp);
        if (cp < 0x10000) return u4(w, cp);
        put(w, "\\u{");
        hex(w, cp, cp < 0x100000 ? 5 : 6);
        w.put('}');
    }

    void python(SinkWriter& w, uint32_t cp) {
        if (cp < 0x20 || cp == 0x7F) {
            switch (cp) {
            case '\t':
                put(w, "\\t");
                return;
            case '\n':
                put(w, "\\n");
                return;
            case '\r':
                put(w, "\\r");
                return;
            default:
                hexByte(w, cp);
                return;
            }
        }
        if (!nonAscii_ || cp < 0x80) return literal(w, cp);
        if (cp < 0x100) return hexByte(w, cp);
        if (cp < 0x10000) return u4(w, cp);
        put(w, "\\U");
        hex(w, cp, 8);
    }

    void cByte(SinkWriter& w, uint8_t b) {
        bool afterHex = afterHex_;
        afterHex_ = false;
        bool afterQuestion = afterQuestion_;
        afterQuestion_ = b == '?';
        if (b == static_cast<uint8_t>(quote_) || b == '\\') {
            w.put('\\');
            w.put(b);
            return;
        }
        const char* simple = nullptr;
        switch (b) {
        case '\a':
            simple = "\\a";
            break;
        case '\b':
            simple = "\\b";
            break;
        case '\f':
            simple = "\\f";
            break;
        case '\n':
            simple = "\\n";
            break;
        case '\r':
            simple = "\\r";
            break;
        case '\t':
            simple = "\\t";
            break;
        case '\v':
            simple = "\\v";
            break;
        default:
            break;
        }
        if (simple) return put(w, simple);
        if (b == '?' && afterQuestion) return put(w, "\\?");
        if (b < 0x20 || b == 0x7F || (nonAscii_ && b >= 0x80)) {
            hexByte(w, b);
            afterHex_ = true;
            return;
        }
        if (afterHex && hexDigit(b)) {
            // A hex escape would read this digit too: three octal digits end where they end
            w.put('\\');
            w.put(static_cast<uint8_t>('0' + (b >> 6)));
            w.put(static_cast<uint8_t>('0' + ((b >> 3) & 7)));
            w.put(static_cast<uint8_t>('0' + (b & 7)));
            return;
        }
        w.put(b);
    }

    spec::Params p_;
    text::Utf8Reader utf8_;
    bool nonAscii_ = false;
    char quote_ = '"';
    bool afterHex_ = false;
    bool afterQuestion_ = false;
    uint64_t offset_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_string_escape, StringEscape)
