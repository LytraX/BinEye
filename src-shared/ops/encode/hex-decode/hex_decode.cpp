// Hex decode: Base16 of RFC 4648 section 8, read the way the Input's hex paste reads text
// (src-app/features/tools/bitsmixer/input-editor/paste.ts, parseHexPaste; UI.md, "The Input
// node's editor"), so text that pastes as hex decodes to the same bytes:
// - groups of digits are split by spaces, line breaks, commas, colons and semicolons;
// - a group is digit pairs (either case), after an optional h; or 0x / 0X and digit pairs, where
//   one digit alone is a byte (0x1 is 01); or \x escapes of one or two digits each (\xde\xad);
// - one bracket of [ { ( may open the text and one of ] } ) close it, then an optional ;.
// Anything else is an error, typed with its offset. An empty text is empty bytes.
//
// Streaming: a few scalars of state (the group's form, a pending nibble), so pieces can be cut
// anywhere. Not seekable: separators make an output offset unknowable without the prefix.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_hex_decode;

int hexValue(uint8_t c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

bool isSeparator(uint8_t c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v' || c == ',' ||
           c == ';' || c == ':';
}

class HexDecode : public StreamingOp {
public:
    void begin(OpContext& ctx) override { (void)ctx; }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++offset_) step(w, piece.data[i]);
        w.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        endGroup(w);
        w.flush();
    }

private:
    // The form of the group being read
    enum class Form : uint8_t {
        None,     // between groups
        Plain,    // digit pairs (after an optional h)
        Prefixed, // 0x and digits
        EscStart, // \ read, x expected
        EscX,     // \x read, a first digit expected
        Esc1,     // \x and one digit
        Esc2,     // \x and two digits
    };

    void step(SinkWriter& w, uint8_t c) {
        bool space = c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v';
        if (closed_) {
            // After the closing bracket: spaces, and one ;
            if (space) return;
            if (c == ';' && !semicolon_) {
                semicolon_ = true;
                return;
            }
            invalid(c);
        }
        if (isSeparator(c)) {
            endGroup(w);
            if (!space) seen_ = true;
            return;
        }
        if (form_ == Form::None) {
            if (!seen_ && !opened_ && (c == '[' || c == '{' || c == '(')) {
                opened_ = seen_ = true;
                return;
            }
            if (c == ']' || c == '}' || c == ')') {
                closed_ = seen_ = true;
                return;
            }
            seen_ = true;
            startGroup(w, c);
            return;
        }
        if (c == ']' || c == '}' || c == ')') {
            endGroup(w);
            closed_ = true;
            return;
        }
        int v = hexValue(c);
        switch (form_) {
        case Form::Plain:
            // 0x as the group's start turns it into a prefixed group
            if ((c == 'x' || c == 'X') && digits_ == 1 && zeroFirst_) {
                form_ = Form::Prefixed;
                digits_ = 0;
                return;
            }
            [[fallthrough]];
        case Form::Prefixed:
            if (v < 0) invalid(c);
            digit(w, v);
            return;
        case Form::EscStart:
            if (c != 'x') invalid(c);
            form_ = Form::EscX;
            escAt_ = offset_ - 1;
            return;
        case Form::EscX:
            if (c == '\\') fail(spec::errors::emptyGroup, escAt_);
            if (v < 0) invalid(c);
            nibble_ = v;
            form_ = Form::Esc1;
            return;
        case Form::Esc1:
            if (c == '\\') {
                w.put(static_cast<uint8_t>(nibble_));
                form_ = Form::EscStart;
                return;
            }
            if (v < 0) invalid(c);
            w.put(static_cast<uint8_t>(nibble_ << 4 | v));
            form_ = Form::Esc2;
            return;
        case Form::Esc2:
            if (c != '\\') invalid(c); // a third digit, or anything else
            form_ = Form::EscStart;
            return;
        case Form::None:
            break;
        }
    }

    void startGroup(SinkWriter& w, uint8_t c) {
        groupAt_ = offset_;
        digits_ = 0;
        zeroFirst_ = false;
        if (c == '\\') {
            form_ = Form::EscStart;
            return;
        }
        form_ = Form::Plain;
        if (c == 'h' || c == 'H') return; // an h before the digits
        int v = hexValue(c);
        if (v < 0) invalid(c);
        zeroFirst_ = c == '0';
        digit(w, v);
    }

    void digit(SinkWriter& w, int v) {
        if (digits_++ % 2 == 0) {
            nibble_ = v;
        } else {
            w.put(static_cast<uint8_t>(nibble_ << 4 | v));
        }
    }

    void endGroup(SinkWriter& w) {
        switch (form_) {
        case Form::None:
            return;
        case Form::Plain:
            if (digits_ == 0) fail(spec::errors::emptyGroup, groupAt_); // h alone
            if (digits_ % 2) fail(spec::errors::oddDigits, groupAt_);
            break;
        case Form::Prefixed:
            if (digits_ == 0) fail(spec::errors::emptyGroup, groupAt_);
            if (digits_ == 1) {
                w.put(static_cast<uint8_t>(nibble_)); // 0x1 is the byte 01
            } else if (digits_ % 2) {
                fail(spec::errors::oddDigits, groupAt_);
            }
            break;
        case Form::EscStart:
        case Form::EscX:
            fail(spec::errors::emptyGroup, form_ == Form::EscX ? escAt_ : groupAt_);
        case Form::Esc1:
            w.put(static_cast<uint8_t>(nibble_));
            break;
        case Form::Esc2:
            break;
        }
        form_ = Form::None;
    }

    [[noreturn]] void invalid(uint8_t c) const {
        static const char* hex = "0123456789abcdef";
        throw InputError(
            spec::errors::invalidCharacter,
            {{"offset", std::to_string(offset_)}, {"byte", std::string{hex[c >> 4], hex[c & 15]}}});
    }

    [[noreturn]] static void fail(ErrorId id, uint64_t offset) {
        throw InputError(id, {{"offset", std::to_string(offset)}});
    }

    Form form_ = Form::None;
    int nibble_ = 0;
    uint64_t digits_ = 0; // in the current plain or prefixed group
    bool zeroFirst_ = false;
    bool seen_ = false; // anything but spaces so far
    bool opened_ = false, closed_ = false, semicolon_ = false;
    uint64_t offset_ = 0, groupAt_ = 0, escAt_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_hex_decode, HexDecode)
