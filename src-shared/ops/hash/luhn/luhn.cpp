// Luhn's check digit (ISO/IEC 7812-1), own code, streaming.
//
// Which digits are doubled is counted from the number's end, which isn't known until it comes. So
// two sums are kept, one for each way, and swapped at each digit.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"
#include "text/utf8_reader.h"

#include <string>
#include <utility>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_luhn_check_digit;

class Luhn : public StreamingOp {
public:
    void begin(OpContext&) override {}

    void push(OpContext&, ByteSpan piece) override {
        for (size_t i = 0; i < piece.size; ++i) {
            if (reader_.push(piece.data[i], 0) != text::Utf8Reader::Step::Char) continue;
            ++position_;
            uint32_t c = reader_.cp();
            if (c == ' ' || c == '-') continue;
            if (c < '0' || c > '9') {
                throw InputError(spec::errors::notDigit, {{"found", number::charText(c)},
                                                          {"position", std::to_string(position_)}});
            }
            unsigned digit = c - '0';
            unsigned twice = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
            std::swap(lastDoubled_, lastPlain_);
            lastDoubled_ = (lastDoubled_ + twice) % 10;
            lastPlain_ = (lastPlain_ + digit) % 10;
            any_ = true;
        }
    }

    void end(OpContext& ctx) override {
        if (!any_) throw InputError(spec::errors::noDigits);
        const uint8_t digit = static_cast<uint8_t>((10 - lastDoubled_) % 10);
        auto v = number::integerAt(&digit, 8, false);
        ctx.out(spec::outputs::out).write(v.data(), v.size());
        ctx.out(spec::outputs::valid).put(lastPlain_ == 0 ? 1 : 0);
    }

private:
    text::Utf8Reader reader_;
    uint64_t position_ = 0;
    // The sums modulo 10 with the last digit doubled (a check digit follows it) and with it as it
    // is (it's the check digit itself)
    unsigned lastDoubled_ = 0, lastPlain_ = 0;
    bool any_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_luhn_check_digit, Luhn)
