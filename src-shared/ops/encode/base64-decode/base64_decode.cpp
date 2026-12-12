// Base64 decode, written from RFC 4648 section 4 (the alphabet and the padding) and section 5 (the
// URL and file name safe alphabet); section 3.5 for the canonical encoding Strict asks for.
//
// Streaming: up to three 6-bit groups wait between pieces, so where the input is cut doesn't
// matter. Not seekable: skipped characters make an output offset unknowable without the prefix.
#include "bm_ops_gen.h"
#include "core/alphabet.h"
#include "engine/op.h"

#include <string>

#include <array>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_base64_decode;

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

// What a byte is, for one alphabet
enum : int8_t { kInvalid = -1, kPad = -2, kSpace = -3 };

std::array<int8_t, 256> makeTable(const spec::Params& p) {
    std::array<int8_t, 256> t{};
    t.fill(kInvalid);
    const char* letters = alphabet::kBase64;
    switch (p.alphabet) {
    case spec::Alphabet::standard:
        break;
    case spec::Alphabet::url:
        letters = alphabet::kBase64Url;
        break;
    case spec::Alphabet::imap:
        letters = alphabet::kBase64Imap;
        break;
    case spec::Alphabet::crypt:
        letters = alphabet::kBase64Crypt;
        break;
    case spec::Alphabet::custom:
        checkCustom(p.custom, 64, "=");
        letters = p.custom.c_str();
        break;
    }
    for (int i = 0; i < 64; ++i) t[static_cast<uint8_t>(letters[i])] = static_cast<int8_t>(i);
    t['='] = kPad;
    for (char c : {' ', '\t', '\r', '\n', '\f', '\v'}) t[static_cast<uint8_t>(c)] = kSpace;
    return t;
}

class Base64Decode : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        table_ = makeTable(p_);
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            uint8_t c = piece.data[i];
            int8_t v = table_[c];
            if (v >= 0) {
                if (pads_ || ended_) fail(spec::errors::dataAfterPadding, offset_);
                acc_ = (acc_ << 6) | static_cast<uint32_t>(v);
                lastData_ = offset_;
                if (++count_ == 4) {
                    emit(out, static_cast<uint8_t>(acc_ >> 16));
                    emit(out, static_cast<uint8_t>(acc_ >> 8));
                    emit(out, static_cast<uint8_t>(acc_));
                    count_ = 0;
                    acc_ = 0;
                }
            } else if (v == kPad) {
                // '=' only ends a group of two or three characters
                if (ended_ || count_ < 2) fail(spec::errors::badPadding, offset_);
                if (++pads_ + count_ == 4) finishPadded(out);
            } else if (v == kSpace && p_.ignore != spec::Ignore::nothing) {
                continue;
            } else if (p_.ignore == spec::Ignore::nonAlphabet) {
                continue;
            } else {
                static const char* hex = "0123456789abcdef";
                throw InputError(spec::errors::invalidCharacter,
                                 {{"offset", std::to_string(offset_)},
                                  {"byte", std::string{hex[c >> 4], hex[c & 15]}}});
            }
        }
        flush(out);
    }

    void end(OpContext& ctx) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (pads_) fail(spec::errors::badPadding, offset_); // "Zg=": the group's padding is short
        if (count_ == 1) fail(spec::errors::truncated, lastData_);
        if (count_ >= 2) {
            // The padding is left out: allowed unless Strict
            if (p_.strict) throw InputError(spec::errors::missingPadding);
            finishGroup(out);
        }
        flush(out);
    }

private:
    [[noreturn]] static void fail(ErrorId id, uint64_t offset) {
        throw InputError(id, {{"offset", std::to_string(offset)}});
    }

    // A group of two or three characters: one or two bytes, and bits left over that a canonical
    // encoding sets to zero (RFC 4648 3.5)
    void finishGroup(ChunkSink& out) {
        uint32_t spare = count_ == 2 ? (acc_ & 0xF) : (acc_ & 0x3);
        if (p_.strict && spare) fail(spec::errors::nonZeroBits, lastData_);
        if (count_ == 2) {
            emit(out, static_cast<uint8_t>(acc_ >> 4));
        } else {
            emit(out, static_cast<uint8_t>(acc_ >> 10));
            emit(out, static_cast<uint8_t>(acc_ >> 2));
        }
        count_ = 0;
        acc_ = 0;
    }

    void finishPadded(ChunkSink& out) {
        finishGroup(out);
        pads_ = 0;
        ended_ = true;
    }

    // Writes straight into the sink's chunk; commits what's written when the room runs out and at
    // the end of each piece
    void emit(ChunkSink& out, uint8_t b) {
        if (!room_) {
            flush(out);
            dst_ = out.space(room_);
        }
        *dst_++ = b;
        --room_;
        ++pending_;
    }

    void flush(ChunkSink& out) {
        if (pending_) out.commit(pending_);
        pending_ = 0;
        room_ = 0;
    }

    spec::Params p_;
    std::array<int8_t, 256> table_{};
    uint32_t acc_ = 0;
    int count_ = 0; // characters in the current group
    int pads_ = 0;  // '=' in the current group
    bool ended_ = false;
    uint64_t offset_ = 0;
    uint64_t lastData_ = 0;
    uint8_t* dst_ = nullptr;
    size_t room_ = 0, pending_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_base64_decode, Base64Decode)
