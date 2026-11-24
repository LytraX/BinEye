// Base58 decode, written from draft-msporny-base58-03 section 4 (the decoding) with section 2's
// Bitcoin alphabet: each leading "1" is a zero byte; the rest of the text is one number in base
// 58, the most significant digit first, written out as big-endian bytes with no leading zeros.
// Spaces and line breaks are skipped (Base58 has none of its own).
//
// Whole: the first byte depends on every character. The base change is quadratic, so the input is
// limited (op.json's maxInput, 128 KiB) and the work runs in steps (WholeOp::step): the number
// is multiplied by 58^5 and the next five digits added, once per pass.
#include "bm_ops_gen.h"
#include "core/alphabet.h"
#include "engine/op.h"

#include <string>

#include <array>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_base58_decode;

// The alphabet's letters; a custom one is checked first (core/alphabet.h), its problem thrown as
// the op's own error
std::string lettersOf(const spec::Params& p) {
    switch (p.alphabet) {
    case spec::Alphabet::bitcoin:
        return alphabet::kBase58Bitcoin;
    case spec::Alphabet::ripple:
        return alphabet::kBase58Ripple;
    case spec::Alphabet::flickr:
        return alphabet::kBase58Flickr;
    case spec::Alphabet::custom:
        break;
    }
    alphabet::Problem e = alphabet::check(p.custom, 58, "");
    switch (e.kind) {
    case alphabet::Problem::Kind::None:
        return p.custom;
    case alphabet::Problem::Kind::Length:
        throw InputError(spec::errors::alphabetLength,
                         {{"length", std::to_string(p.custom.size())}, {"size", "58"}});
    case alphabet::Problem::Kind::Repeat:
    case alphabet::Problem::Kind::Pad:
        throw InputError(spec::errors::alphabetRepeat, {{"char", e.ch}});
    case alphabet::Problem::Kind::Ascii:
        throw InputError(spec::errors::alphabetAscii, {{"char", e.ch}});
    }
    return p.custom;
}

std::array<int8_t, 256> makeTable(const std::string& a) {
    std::array<int8_t, 256> t{};
    t.fill(-1);
    for (int i = 0; i < 58; ++i) t[static_cast<uint8_t>(a[i])] = static_cast<int8_t>(i);
    for (char c : {' ', '\t', '\r', '\n', '\f', '\v'}) t[static_cast<uint8_t>(c)] = -2;
    return t;
}

class Base58Decode : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!started_) start(ctx);
        uint64_t work = 0;
        while (next_ < digits_.size() && work < bytes) {
            ctx.checkCancel();
            work += limbs_.size() * 4 + 1;
            // One pass: up to five digits, as number = number * 58^k + their value
            uint32_t mul = 1, add = 0;
            for (int k = 0; k < 5 && next_ < digits_.size(); ++k, ++next_) {
                mul *= 58;
                add = add * 58 + digits_[next_];
            }
            uint64_t carry = add;
            for (auto& limb : limbs_) {
                uint64_t cur = static_cast<uint64_t>(limb) * mul + carry;
                limb = static_cast<uint32_t>(cur);
                carry = cur >> 32;
            }
            if (carry) limbs_.push_back(static_cast<uint32_t>(carry));
            ctx.progress.set(next_, digits_.size());
        }
        if (next_ < digits_.size()) return false;
        // The number as big-endian bytes, its leading zeros dropped, after the zero bytes
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < zeros_; ++i) w.put(0);
        bool lead = true;
        for (size_t i = limbs_.size(); i-- > 0;) {
            for (int s = 24; s >= 0; s -= 8) {
                auto b = static_cast<uint8_t>(limbs_[i] >> s);
                if (lead && b == 0) continue;
                lead = false;
                w.put(b);
            }
        }
        w.flush();
        return true;
    }

private:
    void start(OpContext& ctx) {
        started_ = true;
        const std::array<int8_t, 256> table = makeTable(lettersOf(spec::readParams(ctx.params)));
        const Value& in = ctx.input(spec::inputs::in);
        std::vector<uint8_t> text(static_cast<size_t>(in.size()));
        in.read(0, text.size(), text.data());
        bool leading = true;
        for (size_t i = 0; i < text.size(); ++i) {
            int8_t v = table[text[i]];
            if (v == -2) continue;
            if (v < 0) {
                static const char* hex = "0123456789abcdef";
                uint8_t c = text[i];
                throw InputError(spec::errors::invalidCharacter,
                                 {{"offset", std::to_string(i)},
                                  {"byte", std::string{hex[c >> 4], hex[c & 15]}}});
            }
            if (leading && v == 0) {
                ++zeros_;
                continue;
            }
            leading = false;
            digits_.push_back(static_cast<uint8_t>(v));
        }
    }

    bool started_ = false;
    size_t zeros_ = 0;
    std::vector<uint8_t> digits_; // after the leading 1s, the most significant first
    size_t next_ = 0;
    std::vector<uint32_t> limbs_; // the number so far, little-endian 32-bit limbs
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_base58_decode, Base58Decode)
