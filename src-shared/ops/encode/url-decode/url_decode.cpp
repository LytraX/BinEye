// URL decode: percent-decoding, RFC 3986 section 2.1 ("%" and two hex digits, either case, is
// the byte they name), as the WHATWG URL Standard's percent-decode (section 1.3) reads it: a "%"
// not followed by two hex digits stays as it is. Strict makes that an error instead. "+" as a
// space is the form data reading (application/x-www-form-urlencoded).
//
// Streaming: a "%" and up to one digit wait between pieces. Not seekable: an output offset
// depends on how many escapes come before it.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_url_decode;

int hexValue(uint8_t c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

class UrlDecode : public StreamingOp {
public:
    void begin(OpContext& ctx) override { p_ = spec::readParams(ctx.params); }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            uint8_t c = piece.data[i];
            if (held_ == 0) {
                if (c == '%') {
                    held_ = 1;
                    escAt_ = offset_;
                } else {
                    w.put(p_.plus && c == '+' ? ' ' : c);
                }
                continue;
            }
            int v = hexValue(c);
            if (v < 0) {
                // Not an escape: what was held goes out as it is, and c is read afresh
                notEscape(w);
                --i;
                --offset_;
                continue;
            }
            if (held_ == 1) {
                digit_ = static_cast<uint8_t>(c);
                nibble_ = v;
                held_ = 2;
            } else {
                w.put(static_cast<uint8_t>(nibble_ << 4 | v));
                held_ = 0;
            }
        }
        w.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        if (held_) notEscape(w);
        w.flush();
    }

private:
    void notEscape(SinkWriter& w) {
        if (p_.strict) {
            throw InputError(spec::errors::badEscape, {{"offset", std::to_string(escAt_)}});
        }
        w.put('%');
        if (held_ == 2) w.put(digit_);
        held_ = 0;
    }

    spec::Params p_;
    int held_ = 0; // 0, or 1 ("%") or 2 ("%" and a digit) waiting
    int nibble_ = 0;
    uint8_t digit_ = 0;
    uint64_t offset_ = 0, escAt_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_url_decode, UrlDecode)
