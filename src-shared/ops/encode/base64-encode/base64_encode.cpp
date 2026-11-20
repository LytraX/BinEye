// Base64 encode, written from RFC 4648 section 4 (the alphabet, the 24-bit groups and the
// padding), section 5 (the URL and file name safe alphabet) and section 3.2 (padding left out
// when the reader knows the length).
//
// Streaming: up to two bytes of a group wait between pieces. Seekable: output group g is input
// bytes [3g, 3g + 3), so a window at offset X starts at the input's byte 3 * (X / 4).
#include "bm_ops_gen.h"
#include "core/op.h"

namespace {

using namespace bm;
namespace spec = bm::ops::encode_base64_encode;

class Base64Encode : public StreamingOp {
public:
    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        (void)ctx;
        return SeekPoint{outputOffset / 4 * 3, outputOffset % 4};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        (void)inputOffset; // a group boundary: nothing carries over
        p_ = spec::readParams(ctx.params);
        letters_ = p_.alphabet == spec::Alphabet::url
                       ? "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
                       : "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        const uint8_t* p = piece.data;
        size_t n = piece.size;
        // Complete a group left from the last piece
        while (held_ && n) {
            group_[held_++] = *p++;
            --n;
            if (held_ == 3) {
                emit(w, group_[0], group_[1], group_[2]);
                held_ = 0;
            }
        }
        for (; n >= 3; p += 3, n -= 3) emit(w, p[0], p[1], p[2]);
        for (; n; --n) group_[held_++] = *p++;
        w.flush();
    }

    void end(OpContext& ctx) override {
        if (!held_) return;
        SinkWriter w(ctx.out(spec::outputs::out));
        // One or two bytes left: two or three characters, then the padding (RFC 4648 4, cases 2
        // and 3), the spare bits zero
        uint32_t v = static_cast<uint32_t>(group_[0]) << 16;
        if (held_ == 2) v |= static_cast<uint32_t>(group_[1]) << 8;
        w.put(static_cast<uint8_t>(letters_[v >> 18]));
        w.put(static_cast<uint8_t>(letters_[(v >> 12) & 63]));
        if (held_ == 2) w.put(static_cast<uint8_t>(letters_[(v >> 6) & 63]));
        if (p_.padding) {
            w.put('=');
            if (held_ == 1) w.put('=');
        }
        held_ = 0;
        w.flush();
    }

private:
    void emit(SinkWriter& w, uint8_t a, uint8_t b, uint8_t c) {
        uint32_t v = static_cast<uint32_t>(a) << 16 | static_cast<uint32_t>(b) << 8 | c;
        w.put(static_cast<uint8_t>(letters_[v >> 18]));
        w.put(static_cast<uint8_t>(letters_[(v >> 12) & 63]));
        w.put(static_cast<uint8_t>(letters_[(v >> 6) & 63]));
        w.put(static_cast<uint8_t>(letters_[v & 63]));
    }

    spec::Params p_;
    const char* letters_ = nullptr;
    uint8_t group_[3]{};
    int held_ = 0;
};

} // namespace

BM_OP(encode_base64_encode, Base64Encode)
