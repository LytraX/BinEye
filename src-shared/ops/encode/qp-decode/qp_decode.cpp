// Quoted-printable decode, written from RFC 2045 section 6.7:
// - "=" and two hex digits is the byte they name (rule 1; the RFC wants upper case, and lower case
//   is read too unless Strict is on);
// - "=" at the end of a line (before CRLF, or a lone LF) is a soft line break, and goes with its
//   line break (rule 5); spaces or tabs between the "=" and the line break are the transport's,
//   and go too;
// - spaces and tabs at the end of a line are deleted (rule 3: "it will necessarily have been
//   added by intermediate transport agents"), at the end of the data too;
// - line breaks (CRLF, or a lone LF or CR) stay as they are;
// - anything else is itself. The robust reading of the RFC's notes, unless Strict is on: an "="
//   followed by something else is kept with the character after it, which isn't read again (note
//   2: "include the "=" character and the following character in the decoded data without any
//   transformation"); an "=" that is the data's last or next-to-last character is kept (note 3,
//   "handled as in case (2)"); "=" and a CR that isn't part of a CRLF is note 2 too.
//
// Streaming: a run of spaces waits until the next byte says whether it ends its line (up to 64
// KiB of it; a longer run is written out as data), and an "=" and what follows it wait until
// they're known. Not seekable.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_qp_decode;

constexpr size_t kMaxSpaces = 64 * 1024;

class QpDecode : public StreamingOp {
public:
    void begin(OpContext& ctx) override { strict_ = spec::readParams(ctx.params).strict; }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            while (!step(w, piece.data[i])) {
            }
        }
        w.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        // Trailing spaces at the end are deleted; an "=" at the end (with a digit, spaces or a CR
        // after it) is kept (note 3)
        if (state_ != State::Normal) notEscape(w);
        w.flush();
    }

private:
    enum class State : uint8_t {
        Normal,
        Eq,      // "=" read
        Eq1,     // "=" and one hex digit
        EqSpace, // "=" and spaces or tabs
        EqCr,    // "=" (and spaces) and a CR: a soft line break if an LF follows
    };

    int hexValue(uint8_t c) const {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        if (!strict_ && c >= 'a' && c <= 'f') return c - 'a' + 10;
        return -1;
    }

    // One byte in the current state; false: the state went back to Normal and c is read again
    bool step(SinkWriter& w, uint8_t c) {
        bool space = c == ' ' || c == '\t';
        bool lineEnd = c == '\r' || c == '\n';
        switch (state_) {
        case State::Normal:
            if (space) {
                spaces_ += static_cast<char>(c);
                if (spaces_.size() > kMaxSpaces) flushSpaces(w);
            } else if (lineEnd) {
                spaces_.clear(); // trailing spaces: deleted
                w.put(c);
            } else if (c == '=') {
                flushSpaces(w);
                state_ = State::Eq;
                eqAt_ = offset_;
            } else {
                if (strict_ && !(c >= 33 && c <= 126)) invalid(c);
                flushSpaces(w);
                w.put(c);
            }
            return true;
        case State::Eq: {
            int v = hexValue(c);
            if (v >= 0) {
                digit_ = c;
                nibble_ = v;
                state_ = State::Eq1;
            } else if (space) {
                afterEq_ = static_cast<char>(c);
                state_ = State::EqSpace;
            } else if (lineEnd) {
                state_ = c == '\r' ? State::EqCr : State::Normal;
            } else {
                // Note 2: the "=" and this character, as they are
                notEscape(w);
                w.put(c);
            }
            return true;
        }
        case State::Eq1: {
            int v = hexValue(c);
            if (v < 0) {
                notEscape(w);
                return false;
            }
            w.put(static_cast<uint8_t>(nibble_ << 4 | v));
            state_ = State::Normal;
            return true;
        }
        case State::EqSpace:
            if (space && afterEq_.size() < kMaxSpaces) {
                afterEq_ += static_cast<char>(c);
            } else if (lineEnd) {
                afterEq_.clear(); // the transport's spaces before a line break
                state_ = c == '\r' ? State::EqCr : State::Normal;
            } else {
                // Not a soft break: the "=" is itself, and its spaces wait as any others do
                notEscape(w);
                return false;
            }
            return true;
        case State::EqCr:
            if (c == '\n') {
                state_ = State::Normal; // "=" CRLF: a soft line break
                return true;
            }
            notEscape(w); // "=" and a lone CR: both kept (note 2), and c is read afresh
            return false;
        }
        return true;
    }

    // The "=" and what followed it aren't an escape or a soft break: kept as they are
    void notEscape(SinkWriter& w) {
        if (strict_) throw InputError(spec::errors::badEscape, {{"offset", std::to_string(eqAt_)}});
        w.put('=');
        if (state_ == State::Eq1) w.put(digit_);
        if (state_ == State::EqCr) w.put('\r');
        // An "=" and spaces: the spaces wait as any others do (deleted if the line ends)
        if (state_ == State::EqSpace) spaces_ = std::move(afterEq_);
        afterEq_.clear();
        state_ = State::Normal;
    }

    void flushSpaces(SinkWriter& w) {
        for (char s : spaces_) w.put(static_cast<uint8_t>(s));
        spaces_.clear();
    }

    [[noreturn]] void invalid(uint8_t c) const {
        static const char* hex = "0123456789abcdef";
        throw InputError(
            spec::errors::invalidCharacter,
            {{"offset", std::to_string(offset_)}, {"byte", std::string{hex[c >> 4], hex[c & 15]}}});
    }

    bool strict_ = false;
    State state_ = State::Normal;
    std::string spaces_;  // spaces and tabs not yet known to be data
    std::string afterEq_; // the spaces after an "="
    uint8_t digit_ = 0;
    int nibble_ = 0;
    uint64_t offset_ = 0, eqAt_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_qp_decode, QpDecode)
