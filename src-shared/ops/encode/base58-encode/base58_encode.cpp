// Base58 encode, written from draft-msporny-base58-03 section 3 (the encoding) with section 2's
// Bitcoin alphabet: each leading zero byte is a "1"; the rest of the bytes, as one big-endian
// number, is written in base 58, the most significant digit first.
//
// Whole: the number's last digit depends on every byte. The base change is quadratic, so the
// input is limited (op.json's maxInput, 64 KiB) and the work runs in steps (WholeOp::step): the
// number is divided by 58^5 once per pass, each pass giving 5 digits, and a step does passes
// until its budget is spent.
#include "bm_ops_gen.h"
#include "core/alphabet.h"
#include "engine/op.h"

#include <string>

#include <algorithm>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_base58_encode;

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
constexpr uint32_t kBig = 58u * 58u * 58u * 58u * 58u; // 58^5, under 2^32

class Base58Encode : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!started_) start(ctx);
        // A pass costs about one limb's division per limb left; `bytes` is the step's budget
        uint64_t work = 0;
        while (used_ > 0 && work < bytes) {
            ctx.checkCancel();
            work += used_ * 4;
            // One pass: the number divided by 58^5, most significant limb first
            uint64_t rem = 0;
            for (size_t i = used_; i-- > 0;) {
                uint64_t cur = rem << 32 | limbs_[i];
                limbs_[i] = static_cast<uint32_t>(cur / kBig);
                rem = cur % kBig;
            }
            while (used_ > 0 && limbs_[used_ - 1] == 0) --used_;
            auto r = static_cast<uint32_t>(rem);
            // Five digits, the least significant first; the last pass's leading zeros go
            for (int k = 0; k < 5; ++k) {
                digits_.push_back(static_cast<uint8_t>(r % 58));
                r /= 58;
            }
            ctx.progress.set(total_ - used_, total_);
        }
        if (used_ > 0) return false;
        while (!digits_.empty() && digits_.back() == 0) digits_.pop_back();
        SinkWriter w(ctx.out(spec::outputs::out));
        // A leading zero byte is the alphabet's first letter (Bitcoin's 1, Ripple's r)
        for (size_t i = 0; i < zeros_; ++i) w.put(static_cast<uint8_t>(letters_[0]));
        for (size_t i = digits_.size(); i-- > 0;) w.put(static_cast<uint8_t>(letters_[digits_[i]]));
        w.flush();
        return true;
    }

private:
    void start(OpContext& ctx) {
        started_ = true;
        letters_ = lettersOf(spec::readParams(ctx.params));
        const Value& in = ctx.input(spec::inputs::in);
        std::vector<uint8_t> bytes(static_cast<size_t>(in.size()));
        in.read(0, bytes.size(), bytes.data());
        while (zeros_ < bytes.size() && bytes[zeros_] == 0) ++zeros_;
        // The rest as little-endian 32-bit limbs of a big-endian number
        size_t n = bytes.size() - zeros_;
        limbs_.assign((n + 3) / 4, 0);
        for (size_t i = 0; i < n; ++i) {
            size_t bit = (n - 1 - i) * 8; // the byte's place, from the number's low end
            limbs_[bit / 32] |= static_cast<uint32_t>(bytes[zeros_ + i]) << (bit % 32);
        }
        used_ = limbs_.size();
        while (used_ > 0 && limbs_[used_ - 1] == 0) --used_;
        total_ = used_;
        digits_.reserve(n * 138 / 100 + 5);
    }

    std::string letters_;
    bool started_ = false;
    size_t zeros_ = 0;
    std::vector<uint32_t> limbs_;
    size_t used_ = 0, total_ = 0;
    std::vector<uint8_t> digits_; // base-58 digits, the least significant first
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_base58_encode, Base58Encode)
