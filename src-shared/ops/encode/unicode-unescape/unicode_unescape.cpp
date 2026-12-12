// Unescape Unicode: one form of code point escapes in ordinary text turned into their characters;
// everything else, a form that doesn't match among it, stays as written.
// - \u: \u and four hex digits, a UTF-16 code unit: a high surrogate's escape followed by a low
//   one's is one character; also \u{ with 1 to 6 hex digits and }, a code point (JavaScript's
//   form), where a surrogate is refused;
// - %u: the same with %u;
// - U+: U+ and four to six hex digits, as many as there are (a code point);
// - HTML/XML: &#x (or &#X) and hex digits, or &# and decimal digits, then ";" (XML 1.0 section
//   4.1; the value is the code point as written, as XML reads it, so &#x80; is U+0080).
// Hex digits are read in either case, and a reference's digits with their leading zeros, as many
// as written. A \u{ with no } after its digits, or with more than six, stays as written. Refused
// at its place: a lone surrogate (a high one not followed by a low one's escape, a low one alone,
// or any surrogate in \u{...}, U+ and HTML/XML), and a value past U+10FFFF. The
// text is read as UTF-8; bytes that aren't are refused at their first byte.
//
// Streaming: the escape being read waits, as written, until it matches or doesn't, and a high
// surrogate waits for its pair. Not seekable.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/codec.h"
#include "text/utf8_reader.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_unicode_unescape;

constexpr uint32_t kMax = 0x10FFFF;

int hexValue(uint8_t c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

class UnicodeUnescape : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        style_ = spec::readParams(ctx.params).style;
        switch (style_) {
        case spec::Style::backslash:
            lead_ = '\\';
            break;
        case spec::Style::percent:
            lead_ = '%';
            break;
        case spec::Style::uPlus:
            lead_ = 'U';
            break;
        case spec::Style::html:
            lead_ = '&';
            break;
        }
    }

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
        if (st_ == St::Digits && style_ == spec::Style::uPlus && count_ >= 4) {
            finish(w);
        } else if (st_ != St::Text) {
            asWritten(w);
        }
        if (utf8_.pending()) badUtf8(utf8_.start());
        if (highWaiting_) lone(highAt_);
        w.flush();
    }

private:
    enum class St : uint8_t {
        Text,
        Lead,   // \ % U or & read
        Second, // \u %u U+ or &# read
        X,      // &#x read: a hex digit next
        Brace,  // \u{ read: hex digits, then }
        Digits, // digits read (count_)
    };

    // Reads one byte; true to read it again (an escape that didn't match went out as written)
    bool step(SinkWriter& w, uint8_t b) {
        switch (st_) {
        case St::Text: {
            auto s = utf8_.push(b, offset_);
            if (s == text::Utf8Reader::Step::Bad) badUtf8(utf8_.start());
            if (s == text::Utf8Reader::Step::Char && b == lead_) {
                st_ = St::Lead;
                escAt_ = offset_;
                held_.assign(1, static_cast<char>(b));
                return false;
            }
            if (highWaiting_) lone(highAt_);
            w.put(b);
            return false;
        }
        case St::Lead: {
            uint8_t second = style_ == spec::Style::uPlus  ? '+'
                             : style_ == spec::Style::html ? '#'
                                                           : 'u';
            if (b != second) return mismatch(w);
            hold(b);
            st_ = St::Second;
            count_ = 0;
            value_ = 0;
            over_ = false;
            decimal_ = false;
            return false;
        }
        case St::Second:
            if (style_ == spec::Style::backslash && b == '{') {
                hold(b);
                st_ = St::Brace;
                return false;
            }
            if (style_ == spec::Style::html) {
                if (b == 'x' || b == 'X') {
                    hold(b);
                    st_ = St::X;
                    return false;
                }
                if (b < '0' || b > '9') return mismatch(w);
                decimal_ = true;
            } else if (hexValue(b) < 0) {
                return mismatch(w);
            }
            st_ = St::Digits;
            return digit(w, b);
        case St::X:
            if (hexValue(b) < 0) return mismatch(w);
            st_ = St::Digits;
            return digit(w, b);
        case St::Digits:
            return digit(w, b);
        case St::Brace:
            if (b == '}' && count_ > 0) {
                held_.clear();
                st_ = St::Text;
                codePoint(w);
                return false;
            }
            if (hexValue(b) < 0 || count_ == 6) return mismatch(w);
            hold(b);
            ++count_;
            value_ = value_ * 16 + static_cast<uint32_t>(hexValue(b));
            return false;
        }
        return false;
    }

    // A byte after an escape's digits began
    bool digit(SinkWriter& w, uint8_t b) {
        if (style_ == spec::Style::html && count_ > 0 && b == ';') {
            finish(w);
            return false;
        }
        int v = decimal_ ? (b >= '0' && b <= '9' ? b - '0' : -1) : hexValue(b);
        if (v < 0) {
            if (style_ == spec::Style::uPlus && count_ >= 4) {
                finish(w);
                return true;
            }
            return mismatch(w);
        }
        hold(b);
        ++count_;
        if (!over_) {
            value_ = value_ * (decimal_ ? 10 : 16) + static_cast<uint32_t>(v);
            if (value_ > kMax) over_ = true;
        }
        bool fixed = style_ == spec::Style::backslash || style_ == spec::Style::percent;
        if ((fixed && count_ == 4) || (style_ == spec::Style::uPlus && count_ == 6)) finish(w);
        return false;
    }

    void hold(uint8_t b) { held_.push_back(static_cast<char>(b)); }

    // The escape read so far isn't one: it goes out as written, and b is read again as text
    bool mismatch(SinkWriter& w) {
        asWritten(w);
        return true;
    }

    void asWritten(SinkWriter& w) {
        if (highWaiting_) lone(highAt_);
        st_ = St::Text;
        w.write(reinterpret_cast<const uint8_t*>(held_.data()), held_.size());
        held_.clear();
    }

    void finish(SinkWriter& w) {
        st_ = St::Text;
        held_.clear();
        if (over_) throw InputError(spec::errors::pastMax, {{"offset", std::to_string(escAt_)}});
        uint32_t v = value_;
        bool units = style_ == spec::Style::backslash || style_ == spec::Style::percent;
        if (v >= 0xD800 && v <= 0xDFFF) {
            if (!units || v >= 0xDC00) {
                if (!units || !highWaiting_) lone(escAt_);
                highWaiting_ = false;
                v = 0x10000 + ((high_ - 0xD800) << 10) + (v - 0xDC00);
            } else {
                if (highWaiting_) lone(highAt_);
                highWaiting_ = true;
                high_ = v;
                highAt_ = escAt_;
                return;
            }
        } else if (highWaiting_) {
            lone(highAt_);
        }
        uint8_t buf[4];
        w.write(buf, text::utf8Of(v, buf));
    }

    // A \u{...} escape's value: a code point, never half of a pair
    void codePoint(SinkWriter& w) {
        if (value_ > kMax)
            throw InputError(spec::errors::pastMax, {{"offset", std::to_string(escAt_)}});
        if (highWaiting_) lone(highAt_);
        if (value_ >= 0xD800 && value_ <= 0xDFFF) lone(escAt_);
        uint8_t buf[4];
        w.write(buf, text::utf8Of(value_, buf));
    }

    [[noreturn]] static void badUtf8(uint64_t at) {
        throw InputError(spec::errors::badUtf8, {{"offset", std::to_string(at)}});
    }
    [[noreturn]] static void lone(uint64_t at) {
        throw InputError(spec::errors::loneSurrogate, {{"offset", std::to_string(at)}});
    }

    spec::Style style_ = spec::Style::backslash;
    uint8_t lead_ = '\\';
    St st_ = St::Text;
    text::Utf8Reader utf8_;
    std::string held_;
    int count_ = 0;
    uint32_t value_ = 0;
    bool over_ = false, decimal_ = false;
    bool highWaiting_ = false;
    uint32_t high_ = 0;
    uint64_t escAt_ = 0, highAt_ = 0, offset_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_unicode_unescape, UnicodeUnescape)
