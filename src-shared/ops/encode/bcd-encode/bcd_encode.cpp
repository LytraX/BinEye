// BCD encode: decimal digits in four bits each. No single standard; packed decimal's signs are
// IEEE Std 1003.1's and COBOL's C, D and F, and the F after an odd number of digits is 3GPP
// TS 24.008's.
//
// A whole op: a zero in front of an odd number of digits has to be known before the first one, so
// the text is read twice, first to count its digits and refuse what is none.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/char_name.h"
#include "text/utf8_reader.h"

#include <algorithm>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_bcd_encode;

class BcdEncode : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        const uint64_t size = in.size();
        SinkWriter w(ctx.out(spec::outputs::out));
        if (!started_) {
            started_ = true;
            p_ = spec::readParams(ctx.params);
            sign_ = p_.plain == spec::Plain::c ? 0xC : 0xF;
        }
        const uint64_t stop = bytes >= size - at_ ? size : at_ + std::max<uint64_t>(bytes, 1);
        while (at_ < stop) {
            ctx.checkCancel();
            SpanPin span = in.span(at_);
            const uint8_t* p = span.data() + (at_ - span.start());
            const uint64_t end = std::min(stop, span.start() + span.size());
            for (; at_ < end; ++at_, ++p) {
                if (*p == ' ') continue;
                const bool digit = *p >= '0' && *p <= '9';
                if (!counted_)
                    count(in, *p, digit);
                else if (digit)
                    put(w, static_cast<uint8_t>(*p - '0'));
            }
            ctx.progress.set(at_ / 2 + (counted_ ? size / 2 : 0), size);
        }
        if (at_ < size) {
            w.flush();
            return false;
        }
        const bool isSigned = p_.format == spec::Format::signed_;
        if (!counted_) {
            if (isSigned && !digits_) throw InputError(spec::errors::noDigits);
            const bool zeroFirst =
                isSigned || (p_.format == spec::Format::packed && p_.odd == spec::Odd::zeroFirst);
            if (zeroFirst && (digits_ + isSigned) % 2) put(w, 0);
            w.flush();
            counted_ = true;
            at_ = 0;
            return false;
        }
        if (isSigned) put(w, sign_);
        if (half_) put(w, p_.odd == spec::Odd::fLast ? 0xF : 0);
        w.flush();
        return true;
    }

private:
    void count(const Value& in, uint8_t c, bool digit) {
        if (digit) {
            ++digits_;
            return;
        }
        if ((c == '+' || c == '-') && !digits_ && !signed_) {
            if (p_.format != spec::Format::signed_)
                throw InputError(spec::errors::sign, {{"found", text::charName(c)}});
            signed_ = true;
            sign_ = c == '-' ? 0xD : 0xC;
            return;
        }
        refuse(in);
    }

    // Four bits: a byte alone when unpacked, else half of one
    void put(SinkWriter& w, uint8_t v) {
        if (p_.format == spec::Format::unpacked) {
            w.put(v);
            return;
        }
        half_ = !half_;
        if (half_) {
            first_ = v;
            return;
        }
        const bool high = p_.order == spec::Order::high;
        w.put(static_cast<uint8_t>(high ? first_ << 4 | v : v << 4 | first_));
    }

    // The character at at_: every one before it is a byte long
    [[noreturn]] void refuse(const Value& in) const {
        text::Utf8Reader reader;
        auto step = text::Utf8Reader::Step::More;
        uint8_t first;
        in.read(at_, 1, &first);
        for (uint64_t i = at_; i < in.size() && step == text::Utf8Reader::Step::More; ++i) {
            uint8_t b;
            in.read(i, 1, &b);
            step = reader.push(b, i);
        }
        const bool whole = step == text::Utf8Reader::Step::Char;
        throw InputError(spec::errors::notDigit,
                         {{"found", whole ? text::charName(reader.cp()) : text::byteName(first)},
                          {"position", std::to_string(at_ + 1)}});
    }

    spec::Params p_;
    bool started_ = false;
    bool counted_ = false; // the first reading is done
    bool signed_ = false;  // a sign was read
    uint64_t digits_ = 0;
    uint64_t at_ = 0;
    bool half_ = false; // the first half of a byte waits for the other
    uint8_t first_ = 0;
    uint8_t sign_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_bcd_encode, BcdEncode)
