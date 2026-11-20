// Base32 decode, written from RFC 4648 section 6 (the alphabet and the padding) and section 7 (the
// extended hex alphabet); section 3.5 for the canonical encoding Strict asks for. The alphabets
// are upper case; lower case is read too unless Strict is on.
//
// A group is 8 characters, 5 bytes. A short last group has 2, 4, 5 or 7 characters (1 to 4
// bytes), padded with = to 8; 1, 3 or 6 characters can't be whole bytes.
//
// Streaming: up to seven 5-bit values wait between pieces. Not seekable: skipped characters make
// an output offset unknowable without the prefix.
#include "bm_ops_gen.h"
#include "core/op.h"

#include <array>

namespace {

using namespace bm;
namespace spec = bm::ops::encode_base32_decode;

enum : int8_t { kInvalid = -1, kPad = -2, kSpace = -3 };

std::array<int8_t, 256> makeTable(spec::Alphabet alphabet, bool lower) {
    std::array<int8_t, 256> t{};
    t.fill(kInvalid);
    const char* letters = alphabet == spec::Alphabet::hex ? "0123456789ABCDEFGHIJKLMNOPQRSTUV"
                                                          : "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    for (int i = 0; i < 32; ++i) {
        auto c = static_cast<uint8_t>(letters[i]);
        t[c] = static_cast<int8_t>(i);
        if (lower && c >= 'A' && c <= 'Z') t[c + 32] = static_cast<int8_t>(i);
    }
    t['='] = kPad;
    for (char c : {' ', '\t', '\r', '\n', '\f', '\v'}) t[static_cast<uint8_t>(c)] = kSpace;
    return t;
}

// The bytes a short group of n characters makes (0: n can't end a group)
constexpr int kBytes[8] = {0, 0, 1, 0, 2, 3, 0, 4};

class Base32Decode : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        table_ = makeTable(p_.alphabet, !p_.strict);
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            uint8_t c = piece.data[i];
            int8_t v = table_[c];
            if (v >= 0) {
                if (pads_ || ended_) fail(spec::errors::dataAfterPadding, offset_);
                acc_ = acc_ << 5 | static_cast<uint64_t>(v);
                if (count_ == 0) groupAt_ = offset_;
                lastData_ = offset_;
                if (++count_ == 8) {
                    for (int k = 4; k >= 0; --k) w.put(static_cast<uint8_t>(acc_ >> (8 * k)));
                    count_ = 0;
                    acc_ = 0;
                }
            } else if (v == kPad) {
                // = only ends a group of 2, 4, 5 or 7 characters, and only up to 8
                if (ended_ || kBytes[count_] == 0) fail(spec::errors::badPadding, offset_);
                if (++pads_ + count_ == 8) {
                    finishGroup(w);
                    pads_ = 0;
                    ended_ = true;
                }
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
        w.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        if (pads_) fail(spec::errors::badPadding, offset_); // the padding stops short of 8
        if (count_ && kBytes[count_] == 0) {
            throw InputError(spec::errors::truncated, {{"count", std::to_string(count_)},
                                                       {"offset", std::to_string(groupAt_)}});
        }
        if (count_) {
            if (p_.strict) throw InputError(spec::errors::missingPadding);
            finishGroup(w);
        }
        w.flush();
    }

private:
    [[noreturn]] static void fail(ErrorId id, uint64_t offset) {
        throw InputError(id, {{"offset", std::to_string(offset)}});
    }

    // A short group: its bytes, and the bits left over that a canonical encoding sets to zero
    // (RFC 4648 3.5): 2 for 2 characters, 4 for 4, 1 for 5 and 3 for 7
    void finishGroup(SinkWriter& w) {
        int bytes = kBytes[count_];
        int spare = count_ * 5 - bytes * 8;
        if (p_.strict && (acc_ & ((uint64_t{1} << spare) - 1))) {
            fail(spec::errors::nonZeroBits, lastData_);
        }
        uint64_t v = acc_ >> spare;
        for (int k = bytes - 1; k >= 0; --k) w.put(static_cast<uint8_t>(v >> (8 * k)));
        count_ = 0;
        acc_ = 0;
    }

    spec::Params p_;
    std::array<int8_t, 256> table_{};
    uint64_t acc_ = 0;
    int count_ = 0; // characters in the current group
    int pads_ = 0;  // '=' in the current group
    bool ended_ = false;
    uint64_t offset_ = 0, lastData_ = 0, groupAt_ = 0;
};

} // namespace

BM_OP(encode_base32_decode, Base32Decode)
