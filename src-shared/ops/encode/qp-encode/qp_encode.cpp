// Quoted-printable encode, written from RFC 2045 section 6.7:
// - rule 1: any byte may be "=" and two upper-case hex digits; rule 2: 33 to 60 and 62 to 126 stay
//   as they are; everything else is encoded;
// - rule 3: a space or tab stays, except at the end of an encoded line (before a line break, or at
//   the end of the data), where it is encoded;
// - rule 4: in text, a line break is CRLF; here a CRLF, a lone LF or a lone CR is a line break,
//   written as CRLF (the canonical form). In binary data CR and LF are encoded like other bytes;
// - rule 5: an encoded line is at most 76 characters; a soft line break "=" CRLF continues it, so a
//   line that continues holds 75 characters and the "=". An "=XX" is never split.
//
// Streaming: the token of the last byte waits until the next byte says whether it ends its line
// (a space's form and whether the line can reach 76 depend on that), and a CR waits for an LF.
// Not seekable: an output offset depends on everything before it.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_qp_encode;

constexpr int kMaxLine = 76;

class QpEncode : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        text_ = spec::readParams(ctx.params).mode == spec::Mode::text;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i) {
            uint8_t b = piece.data[i];
            if (afterCr_) {
                afterCr_ = false;
                if (b == '\n') continue; // the LF of a CRLF: the break is written
            }
            if (text_ && (b == '\r' || b == '\n')) {
                lineBreak(w);
                afterCr_ = b == '\r';
                continue;
            }
            flushPending(w, false);
            pending_ = b;
            hasPending_ = true;
        }
        w.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        flushPending(w, true);
        w.flush();
    }

private:
    void lineBreak(SinkWriter& w) {
        flushPending(w, true);
        w.put('\r');
        w.put('\n');
        line_ = 0;
    }

    // Writes the waiting byte's token; `last`: nothing follows it on its line, so a space is
    // encoded and the line may reach 76 characters
    void flushPending(SinkWriter& w, bool last) {
        if (!hasPending_) return;
        hasPending_ = false;
        uint8_t b = pending_;
        bool literal =
            (b >= 33 && b <= 60) || (b >= 62 && b <= 126) || ((b == ' ' || b == '\t') && !last);
        int k = literal ? 1 : 3;
        if (line_ + k > (last ? kMaxLine : kMaxLine - 1)) {
            w.put('=');
            w.put('\r');
            w.put('\n');
            line_ = 0;
        }
        if (literal) {
            w.put(b);
        } else {
            static const char* hex = "0123456789ABCDEF";
            w.put('=');
            w.put(static_cast<uint8_t>(hex[b >> 4]));
            w.put(static_cast<uint8_t>(hex[b & 15]));
        }
        line_ += k;
    }

    bool text_ = true;
    bool afterCr_ = false;
    bool hasPending_ = false;
    uint8_t pending_ = 0;
    int line_ = 0; // characters on the current encoded line
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_qp_encode, QpEncode)
