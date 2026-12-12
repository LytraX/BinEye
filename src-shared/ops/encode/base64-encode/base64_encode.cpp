// Base64 encode, written from RFC 4648 section 4 (the alphabet, the 24-bit groups and the
// padding), section 5 (the URL and file name safe alphabet) and section 3.2 (padding left out
// when the reader knows the length).
//
// Streaming: up to two bytes of a group wait between pieces. Seekable: output group g is input
// bytes [3g, 3g + 3), so a window at offset X starts at the input's byte 3 * (X / 4).
#include "bm_ops_gen.h"
#include "core/alphabet.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_base64_encode;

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
        // IMAP's and crypt's alphabets have no padding; Padding is for the others
        pad_ = p_.padding;
        switch (p_.alphabet) {
        case spec::Alphabet::standard:
            letters_ = alphabet::kBase64;
            break;
        case spec::Alphabet::url:
            letters_ = alphabet::kBase64Url;
            break;
        case spec::Alphabet::imap:
            letters_ = alphabet::kBase64Imap;
            pad_ = false;
            break;
        case spec::Alphabet::crypt:
            letters_ = alphabet::kBase64Crypt;
            pad_ = false;
            break;
        case spec::Alphabet::custom:
            checkCustom(p_.custom, 64, "=");
            letters_ = p_.custom.c_str();
            break;
        }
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
        if (pad_) {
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
    bool pad_ = true;
    uint8_t group_[3]{};
    int held_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_base64_encode, Base64Encode)
