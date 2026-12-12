// Base32 encode, written from RFC 4648 section 6 (the alphabet, the 40-bit groups and the
// padding), section 7 (the extended hex alphabet) and section 3.2 (padding left out).
//
// Streaming: up to four bytes of a group wait between pieces. Seekable: output group g is input
// bytes [5g, 5g + 5), so a window at offset X starts at the input's byte 5 * (X / 8).
#include "bm_ops_gen.h"
#include "core/alphabet.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_base32_encode;

// A custom alphabet's problem, thrown as the op's own error (core/alphabet.h)
void checkCustom(const std::string& a, size_t size, const char* exclude) {
    alphabet::Problem p = alphabet::check(a, size, exclude);
    switch (p.kind) {
    case alphabet::Problem::Kind::None:
        return;
    case alphabet::Problem::Kind::Length:
        throw InputError(spec::errors::alphabetLength,
                         {{"length", std::to_string(a.size())}, {"size", std::to_string(size)}});
    case alphabet::Problem::Kind::Repeat:
        throw InputError(spec::errors::alphabetRepeat, {{"char", p.ch}});
    case alphabet::Problem::Kind::Pad:
        throw InputError(spec::errors::alphabetPad, {{"char", p.ch}});
    case alphabet::Problem::Kind::Ascii:
        throw InputError(spec::errors::alphabetAscii, {{"char", p.ch}});
    }
}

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
        // Crockford's, z-base-32 and Geohash's alphabets have no padding; Padding is for the others
        pad_ = p_.padding;
        switch (p_.alphabet) {
        case spec::Alphabet::standard:
            letters_ = alphabet::kBase32;
            break;
        case spec::Alphabet::hex:
            letters_ = alphabet::kBase32Hex;
            break;
        case spec::Alphabet::crockford:
            letters_ = alphabet::kBase32Crockford;
            pad_ = false;
            break;
        case spec::Alphabet::zbase32:
            letters_ = alphabet::kBase32Z;
            pad_ = false;
            break;
        case spec::Alphabet::geohash:
            letters_ = alphabet::kBase32Geohash;
            pad_ = false;
            break;
        case spec::Alphabet::custom:
            checkCustom(p_.custom, 32, "=");
            letters_ = p_.custom.c_str();
            break;
        }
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
        if (pad_) {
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
    bool pad_ = true;
    uint8_t group_[5]{};
    int held_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_base32_encode, Base32Encode)
