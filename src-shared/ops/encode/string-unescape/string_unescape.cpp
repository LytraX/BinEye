// Unescape string: a string literal's body read by one language's escapes, written as UTF-8 (C's
// hex and octal escapes as the bytes they name). No quotes are expected around the body, and a
// character that isn't an escape is kept as written.
// - JSON (RFC 8259 section 7): \" \\ \/ \b \f \n \r \t and \uXXXX; a high surrogate's \uXXXX
//   must be followed by a low one's, and the pair is one character.
// - JavaScript (ECMA-262, "String Literals", strict mode): \' \" \\ \b \f \n \r \t \v, \0 not
//   before a digit, \xHH, \uXXXX, \u{...} (any count of hex digits, up to U+10FFFF), a backslash
//   before a line terminator (LF, CR, CRLF, U+2028, U+2029) as nothing, and a backslash before any
//   other character as that character (NonEscapeCharacter). Surrogates pair as JSON's. A legacy
//   octal escape (\1 to \9, \0 before a digit) isn't in strict mode, so it's refused.
// - C (C11 6.4.4.4): the simple escapes \' \" \? \\ \a \b \f \n \r \t \v; octal, one to three
//   digits, and \x with every hex digit after it, each a byte up to 0xFF; \uXXXX and \UXXXXXXXX,
//   a universal character name (6.4.3: not a surrogate, nor under U+00A0 but $ @ `), as UTF-8; a
//   backslash before a line break as nothing (translation phase 2's line splicing). C reads bytes:
//   any byte that isn't in an escape is kept.
// - Python (the str literal): \\ \' \" \a \b \f \n \r \t \v, octal (one to three digits, up to
//   \377), \xHH, \uXXXX, \UXXXXXXXX, and a backslash before a line break as nothing. \N{name}
//   needs Unicode's character names, which the engine doesn't hold, so it's refused in words.
//   Python reads \ud83d\ude00 as two code points, which have no UTF-8: a surrogate is refused.
// Every other escape, and one cut short, is refused at its backslash, never guessed. JSON,
// JavaScript and Python read the text as UTF-8; bytes that aren't are refused at their first byte.
//
// Streaming: the escape being read (its kind, digits so far, value) and a high surrogate waiting
// for its pair cross pieces. Not seekable.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/codec.h"
#include "text/utf8_reader.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_string_unescape;

constexpr uint32_t kMax = 0x10FFFF;

int hexValue(uint8_t c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

bool surrogate(uint32_t v) {
    return v >= 0xD800 && v <= 0xDFFF;
}

class StringUnescape : public StreamingOp {
public:
    void begin(OpContext& ctx) override { style_ = spec::readParams(ctx.params).style; }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            while (step(w, piece.data[i])) {
            }
        }
        w.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        switch (st_) {
        case St::Text:
        case St::AfterCr:
            if (utf8_.pending()) badUtf8(utf8_.start());
            break;
        case St::Zero:
            codePoint(w, 0);
            break;
        case St::Octal:
            endOctal(w);
            break;
        case St::Hex:
            if (need_ != 0 || count_ == 0) cutShort();
            endHex(w);
            break;
        case St::CharAfter:
            badUtf8(utf8_.start());
        case St::Backslash:
        case St::UStart:
        case St::Brace:
            cutShort();
        }
        if (highWaiting_) lone(highAt_);
        w.flush();
    }

private:
    enum class St : uint8_t {
        Text,
        Backslash,
        CharAfter, // a non-ASCII character after a backslash
        Zero,      // JavaScript's \0: refused before a digit
        Octal,
        Hex,     // a fixed count of digits (need_), or C's \x (need_ 0)
        UStart,  // JavaScript's \u: four digits or a brace
        Brace,   // JavaScript's \u{
        AfterCr, // a line continuation's CR: an LF after it is part of it
    };

    // Reads one byte; true to read the same byte again in the new state
    bool step(SinkWriter& w, uint8_t b) {
        bool c = style_ == spec::Style::c;
        switch (st_) {
        case St::AfterCr:
            st_ = St::Text;
            if (b == '\n') return false;
            return true;
        case St::Text: {
            if (!c) {
                auto s = utf8_.push(b, offset_);
                if (s == text::Utf8Reader::Step::Bad) badUtf8(utf8_.start());
            }
            if (b == '\\' && !utf8_.pending()) {
                st_ = St::Backslash;
                escAt_ = offset_;
                escText_ = "\\";
                return false;
            }
            if (highWaiting_) lone(highAt_);
            w.put(b);
            return false;
        }
        case St::Backslash:
            // A high surrogate's pair can only be the next \u escape
            if (highWaiting_ && b != 'u') lone(highAt_);
            if (b >= 0x80) {
                if (c) unknown(std::string("\\") + hexText(b));
                st_ = St::CharAfter;
                escText_.clear();
                return charAfter(w, b);
            }
            return backslash(w, b);
        case St::CharAfter:
            return charAfter(w, b);
        case St::Zero:
            if (b >= '0' && b <= '9') legacyOctal();
            codePoint(w, 0);
            st_ = St::Text;
            return true;
        case St::Octal:
            if (b >= '0' && b <= '7' && count_ < 3) {
                value_ = value_ * 8 + (b - '0');
                if (++count_ == 3) endOctal(w);
                return false;
            }
            endOctal(w);
            return true;
        case St::UStart:
            if (b == '{') {
                st_ = St::Brace;
                escText_ = "\\u{";
                count_ = 0;
                value_ = 0;
                over_ = false;
                return false;
            }
            beginHex(4, 'u');
            return true;
        case St::Brace: {
            if (b == '}') {
                if (count_ == 0) cutShort();
                st_ = St::Text;
                if (over_) pastMax();
                codePoint(w, value_);
                return false;
            }
            int v = hexValue(b);
            if (v < 0) cutShort();
            addDigit(16, static_cast<uint32_t>(v));
            return false;
        }
        case St::Hex: {
            int v = hexValue(b);
            if (v < 0) {
                if (need_ == 0 && count_ > 0) {
                    endHex(w);
                    return true;
                }
                cutShort();
            }
            addDigit(16, static_cast<uint32_t>(v));
            if (need_ && count_ == need_) endHex(w);
            return false;
        }
        }
        return false;
    }

    // The character after a backslash, ASCII
    bool backslash(SinkWriter& w, uint8_t b) {
        st_ = St::Text;
        escText_ = std::string("\\") + static_cast<char>(b);
        switch (style_) {
        case spec::Style::json:
            return json(w, b);
        case spec::Style::javascript:
            return javascript(w, b);
        case spec::Style::c:
            return cStyle(w, b);
        case spec::Style::python:
            return python(w, b);
        }
        return false;
    }

    // The escapes several styles share: \b \f \n \r \t (all four), \v (all but JSON), \a
    // (C and Python); false when b isn't one of them
    bool simple(SinkWriter& w, uint8_t b) {
        uint8_t out = 0;
        switch (b) {
        case 'b':
            out = '\b';
            break;
        case 'f':
            out = '\f';
            break;
        case 'n':
            out = '\n';
            break;
        case 'r':
            out = '\r';
            break;
        case 't':
            out = '\t';
            break;
        case 'v':
            if (style_ == spec::Style::json) return false;
            out = '\v';
            break;
        case 'a':
            if (style_ == spec::Style::json || style_ == spec::Style::javascript) return false;
            out = '\a';
            break;
        default:
            return false;
        }
        w.put(out);
        return true;
    }

    // A backslash before a line break: nothing, and an LF after a CR is part of it
    bool continuation(uint8_t b) {
        if (b == '\r') st_ = St::AfterCr;
        return b == '\n' || b == '\r';
    }

    bool json(SinkWriter& w, uint8_t b) {
        if (simple(w, b)) return false;
        if (b == '"' || b == '\\' || b == '/') return put(w, b);
        if (b != 'u') unknown(escText_);
        beginHex(4, 'u');
        return false;
    }

    bool javascript(SinkWriter& w, uint8_t b) {
        if (simple(w, b) || continuation(b)) return false;
        switch (b) {
        case '0':
            st_ = St::Zero;
            return false;
        case 'x':
            beginHex(2, 'x');
            return false;
        case 'u':
            st_ = St::UStart;
            return false;
        default:
            break;
        }
        if (b >= '1' && b <= '9') legacyOctal();
        // NonEscapeCharacter, ' " and \ among them: the character itself
        return put(w, b);
    }

    bool cStyle(SinkWriter& w, uint8_t b) {
        if (simple(w, b) || continuation(b)) return false;
        switch (b) {
        case '\'':
        case '"':
        case '?':
        case '\\':
            return put(w, b);
        case 'x':
            beginHex(0, 'x');
            return false;
        case 'u':
            beginHex(4, 'u');
            return false;
        case 'U':
            beginHex(8, 'U');
            return false;
        default:
            break;
        }
        if (b < '0' || b > '7') unknown(escText_);
        return beginOctal(b);
    }

    bool python(SinkWriter& w, uint8_t b) {
        if (simple(w, b) || continuation(b)) return false;
        switch (b) {
        case '\\':
        case '\'':
        case '"':
            return put(w, b);
        case 'x':
            beginHex(2, 'x');
            return false;
        case 'u':
            beginHex(4, 'u');
            return false;
        case 'U':
            beginHex(8, 'U');
            return false;
        case 'N':
            throw InputError(spec::errors::pythonName, {{"offset", std::to_string(escAt_)}});
        default:
            break;
        }
        if (b < '0' || b > '7') unknown(escText_);
        return beginOctal(b);
    }

    // A non-ASCII character after a backslash: JavaScript's NonEscapeCharacter or line
    // terminator; any other style's unknown escape
    bool charAfter(SinkWriter& w, uint8_t b) {
        escText_.push_back(static_cast<char>(b));
        auto s = utf8_.push(b, offset_);
        if (s == text::Utf8Reader::Step::Bad) badUtf8(utf8_.start());
        if (s == text::Utf8Reader::Step::More) return false;
        st_ = St::Text;
        if (style_ != spec::Style::javascript) unknown("\\" + escText_);
        uint32_t cp = utf8_.cp();
        if (cp == 0x2028 || cp == 0x2029) return false;
        w.write(reinterpret_cast<const uint8_t*>(escText_.data()), escText_.size());
        return false;
    }

    static std::string hexText(uint8_t b) {
        static const char* d = "0123456789abcdef";
        return std::string("\\x") + d[b >> 4] + d[b & 15];
    }

    static bool put(SinkWriter& w, uint8_t b) {
        w.put(b);
        return false;
    }

    void beginHex(int need, char kind) {
        st_ = St::Hex;
        need_ = need;
        kind_ = kind;
        count_ = 0;
        value_ = 0;
        over_ = false;
        escText_ = std::string("\\") + kind;
    }

    bool beginOctal(uint8_t first) {
        st_ = St::Octal;
        count_ = 1;
        value_ = static_cast<uint32_t>(first - '0');
        return false;
    }

    void addDigit(uint32_t base, uint32_t d) {
        ++count_;
        if (over_) return;
        value_ = value_ * base + d;
        if (value_ > kMax) over_ = true;
    }

    void endOctal(SinkWriter& w) {
        st_ = St::Text;
        if (value_ > 0xFF) {
            throw InputError(spec::errors::octalRange, {{"offset", std::to_string(escAt_)}});
        }
        if (style_ == spec::Style::c) {
            w.put(static_cast<uint8_t>(value_));
        } else {
            codePoint(w, value_);
        }
    }

    void endHex(SinkWriter& w) {
        st_ = St::Text;
        if (style_ == spec::Style::c) {
            if (kind_ == 'x') {
                if (over_ || value_ > 0xFF) {
                    throw InputError(spec::errors::hexRange, {{"offset", std::to_string(escAt_)}});
                }
                w.put(static_cast<uint8_t>(value_));
                return;
            }
            if (over_) pastMax();
            // C11 6.4.3p2: a universal character name never names a surrogate, nor a character
            // under U+00A0 other than $, @ and `
            if (surrogate(value_) ||
                (value_ < 0xA0 && value_ != 0x24 && value_ != 0x40 && value_ != 0x60)) {
                throw InputError(spec::errors::cUniversal, {{"offset", std::to_string(escAt_)}});
            }
        }
        if (over_) pastMax();
        codePoint(w, value_);
    }

    // A code point (JSON's and JavaScript's \u a UTF-16 code unit, paired here)
    void codePoint(SinkWriter& w, uint32_t v) {
        if (v > kMax) pastMax();
        if (surrogate(v)) {
            if (style_ == spec::Style::python) {
                throw InputError(spec::errors::pythonSurrogate,
                                 {{"offset", std::to_string(escAt_)}});
            }
            if (style_ == spec::Style::json || style_ == spec::Style::javascript) {
                if (v < 0xDC00) {
                    if (highWaiting_) lone(highAt_);
                    highWaiting_ = true;
                    high_ = v;
                    highAt_ = escAt_;
                    return;
                }
                if (!highWaiting_) lone(escAt_);
                highWaiting_ = false;
                v = 0x10000 + ((high_ - 0xD800) << 10) + (v - 0xDC00);
            }
        } else if (highWaiting_) {
            lone(highAt_);
        }
        uint8_t buf[4];
        w.write(buf, text::utf8Of(v, buf));
    }

    [[noreturn]] static void badUtf8(uint64_t at) {
        throw InputError(spec::errors::badUtf8, {{"offset", std::to_string(at)}});
    }
    [[noreturn]] void cutShort() const {
        throw InputError(spec::errors::cutShort,
                         {{"offset", std::to_string(escAt_)}, {"escape", escText_}});
    }
    [[noreturn]] void unknown(const std::string& esc) const {
        throw InputError(spec::errors::unknownEscape,
                         {{"offset", std::to_string(escAt_)}, {"escape", esc}});
    }
    [[noreturn]] void pastMax() const {
        throw InputError(spec::errors::pastMax, {{"offset", std::to_string(escAt_)}});
    }
    [[noreturn]] void legacyOctal() const {
        throw InputError(spec::errors::legacyOctal, {{"offset", std::to_string(escAt_)}});
    }
    [[noreturn]] static void lone(uint64_t at) {
        throw InputError(spec::errors::loneSurrogate, {{"offset", std::to_string(at)}});
    }

    spec::Style style_ = spec::Style::json;
    St st_ = St::Text;
    text::Utf8Reader utf8_;
    std::string escText_;
    int need_ = 0, count_ = 0;
    char kind_ = 0;
    uint32_t value_ = 0;
    bool over_ = false;
    bool highWaiting_ = false;
    uint32_t high_ = 0;
    uint64_t escAt_ = 0, highAt_ = 0, offset_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_string_unescape, StringUnescape)
