// Remove ANSI: terminal escape sequences out of the bytes, on their 7-bit forms (ECMA-48, 5th
// edition, 5.3 to 5.6; ECMA-35, 6th edition, clause 13):
// - a control sequence (ECMA-48 5.4): ESC [, parameter bytes 30-3F, intermediate bytes 20-2F,
//   then one final byte 40-7E;
// - a control string (ECMA-48 5.6): OSC (ESC ]), DCS (ESC P), SOS (ESC X), PM (ESC ^) or APC
//   (ESC _), then anything up to ST (ESC \); an OSC also ends at BEL, as xterm and the terminals
//   after it take it;
// - any other escape sequence (ECMA-35 13.1, and ECMA-48 5.3's other C1 controls in their 7-bit
//   form): ESC, intermediate bytes 20-2F, then one final byte 30-7E.
// A byte the grammar has no room for ends the sequence before it: the sequence so far goes, and
// the byte is read again as if no sequence had begun (kept, or an ESC starting the next one).
// Inside a control string an ESC not followed by \ ends the string the same way. A sequence the
// input ends inside is removed. Bytes 80-9F aren't read as 8-bit C1 controls: in UTF-8 they're
// continuation bytes.
//
// Nothing in a sequence is ever kept, so nothing is held back: the state alone crosses pieces.
// Streaming, not seekable. The vectors are made by scripts/bitsmixer/filter-ansi-ip-mime-oracle.py,
// a state machine of its own written from the same sections.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_ansi_remove;

constexpr uint8_t kEsc = 0x1B;
constexpr uint8_t kBel = 0x07;

enum class State : uint8_t {
    Ground,
    Esc,       // after ESC
    EscInter,  // after ESC and intermediate bytes
    CsiParam,  // after ESC [ and parameter bytes
    CsiInter,  // after a control sequence's intermediate bytes
    String,    // inside a control string
    StringEsc, // an ESC inside a control string
};

bool intermediate(uint8_t c) {
    return c >= 0x20 && c <= 0x2F;
}

class RemoveAnsi : public StreamingOp {
public:
    void begin(OpContext&) override {}

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        const uint8_t* d = piece.data;
        size_t n = piece.size;
        size_t i = 0;
        while (i < n) {
            if (state_ == State::Ground) {
                // A run of plain bytes, written as one span
                size_t from = i;
                while (i < n && d[i] != kEsc) ++i;
                if (i > from) w.write(d + from, i - from);
                if (i < n) {
                    state_ = State::Esc;
                    ++i;
                }
                continue;
            }
            if (step(d[i])) ++i;
        }
        w.flush();
    }

    void end(OpContext&) override {}

private:
    // One byte inside a sequence; false when the sequence ended before it, so it's read again
    // from Ground
    bool step(uint8_t c) {
        switch (state_) {
        case State::Ground:
            return false;
        case State::Esc:
            return afterEsc(c);
        case State::EscInter:
            if (intermediate(c)) return true;
            state_ = State::Ground;
            return c >= 0x30 && c <= 0x7E;
        case State::CsiParam:
            if (c >= 0x30 && c <= 0x3F) return true;
            if (intermediate(c)) {
                state_ = State::CsiInter;
                return true;
            }
            state_ = State::Ground;
            return c >= 0x40 && c <= 0x7E;
        case State::CsiInter:
            if (intermediate(c)) return true;
            state_ = State::Ground;
            return c >= 0x40 && c <= 0x7E;
        case State::String:
            if (c == kEsc) {
                state_ = State::StringEsc;
            } else if (c == kBel && osc_) {
                state_ = State::Ground;
            }
            return true;
        case State::StringEsc:
            if (c == '\\') {
                state_ = State::Ground;
                return true;
            }
            // The string ended at that ESC, which starts a sequence of its own
            return afterEsc(c);
        }
        return true;
    }

    bool afterEsc(uint8_t c) {
        switch (c) {
        case '[':
            state_ = State::CsiParam;
            return true;
        case ']':
        case 'P':
        case 'X':
        case '^':
        case '_':
            state_ = State::String;
            osc_ = c == ']';
            return true;
        default:
            break;
        }
        if (intermediate(c)) {
            state_ = State::EscInter;
            return true;
        }
        state_ = State::Ground;
        // A final byte ends the sequence; anything else ends a lone ESC before it
        return c >= 0x30 && c <= 0x7E;
    }

    State state_ = State::Ground;
    bool osc_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_ansi_remove, RemoveAnsi)
