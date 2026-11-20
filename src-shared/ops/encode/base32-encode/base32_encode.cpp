// Base32 encode, written from RFC 4648 section 6 (the alphabet, the 40-bit groups and the
// padding), section 7 (the extended hex alphabet) and section 3.2 (padding left out).
//
// Streaming: up to four bytes of a group wait between pieces. Seekable: output group g is input
// bytes [5g, 5g + 5), so a window at offset X starts at the input's byte 5 * (X / 8).
#include "bm_ops_gen.h"
#include "core/op.h"

namespace {

using namespace bm;
namespace spec = bm::ops::encode_base32_encode;

class Base32Encode : public StreamingOp {
public:
    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        (void)ctx;
        return SeekPoint{outputOffset / 8 * 5, outputOffset % 8};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        (void)inputOffset; // a group boundary: nothing carries over
        p_ = spec::readParams(ctx.params);
        letters_ = p_.alphabet == spec::Alphabet::hex ? "0123456789ABCDEFGHIJKLMNOPQRSTUV"
                                                      : "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        const uint8_t* p = piece.data;
        size_t n = piece.size;
        while (held_ && n) {
            group_[held_++] = *p++;
            --n;
            if (held_ == 5) {
                emit(w, group_, 8);
                held_ = 0;
            }
        }
        for (; n >= 5; p += 5, n -= 5) emit(w, p, 8);
        for (; n; --n) group_[held_++] = *p++;
        w.flush();
    }

    void end(OpContext& ctx) override {
        if (!held_) return;
        SinkWriter w(ctx.out(spec::outputs::out));
        // 1, 2, 3 or 4 bytes left: 2, 4, 5 or 7 characters (RFC 4648 6, cases 2 to 5), the spare
        // bits zero, then the padding to 8
        static const int kChars[5] = {0, 2, 4, 5, 7};
        int chars = kChars[held_];
        for (int i = held_; i < 5; ++i) group_[i] = 0;
        emit(w, group_, chars);
        if (p_.padding) {
            for (int i = chars; i < 8; ++i) w.put('=');
        }
        held_ = 0;
        w.flush();
    }

private:
    // The first `chars` characters of the group of five bytes at p
    void emit(SinkWriter& w, const uint8_t* p, int chars) {
        uint64_t v = 0;
        for (int i = 0; i < 5; ++i) v = v << 8 | p[i];
        for (int i = 0; i < chars; ++i) {
            w.put(static_cast<uint8_t>(letters_[(v >> (35 - 5 * i)) & 31]));
        }
    }

    spec::Params p_;
    const char* letters_ = nullptr;
    uint8_t group_[5]{};
    int held_ = 0;
};

} // namespace

BM_OP(encode_base32_encode, Base32Encode)
