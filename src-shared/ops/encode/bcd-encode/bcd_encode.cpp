// BCD encode: decimal digits in four bits each. No single standard; packed decimal's signs are
// IEEE Std 1003.1's and COBOL's C, D and F, and the F after an odd number of digits is 3GPP
// TS 24.008's.
//
// A whole op: a zero in front of an odd number of digits has to be known before the first one. The
// text's size says the number: any character that isn't one byte is refused.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"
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
        if (!started_) start(ctx.params, in, w);
        const uint64_t stop = bytes >= size - at_ ? size : at_ + std::max<uint64_t>(bytes, 1);
        while (at_ < stop) {
            ctx.checkCancel();
            SpanPin span = in.span(at_);
            const uint8_t* p = span.data() + (at_ - span.start());
            const uint64_t end = std::min(stop, span.start() + span.size());
            for (; at_ < end; ++at_, ++p) {
                if (*p < '0' || *p > '9') refuse(in);
                put(w, static_cast<uint8_t>(*p - '0'));
            }
            ctx.progress.set(at_, size);
        }
        if (at_ == size) {
            if (p_.format == spec::Format::signed_) put(w, sign_);
            if (half_) put(w, p_.odd == spec::Odd::fLast ? 0xF : 0);
        }
        w.flush();
        return at_ == size;
    }

private:
    void start(const ParamSet& params, const Value& in, SinkWriter& w) {
        p_ = spec::readParams(params);
        started_ = true;
        bool sign = p_.format == spec::Format::signed_;
        if (sign) {
            uint8_t c = 0;
            if (in.size()) in.read(0, 1, &c);
            if (c == '+' || c == '-') at_ = 1;
            sign_ = c == '-' ? 0xD : c == '+' || p_.plain == spec::Plain::c ? 0xC : 0xF;
            if (at_ == in.size()) throw InputError(spec::errors::noDigits);
        }
        const bool oddHalves = ((in.size() - at_) % 2 != 0) != sign;
        const bool zeroFirst =
            sign || (p_.format == spec::Format::packed && p_.odd == spec::Odd::zeroFirst);
        if (oddHalves && zeroFirst) put(w, 0);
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

    [[noreturn]] void refuse(const Value& in) const {
        text::Utf8Reader reader;
        for (uint64_t i = at_; i < in.size(); ++i) {
            uint8_t b;
            in.read(i, 1, &b);
            if (reader.push(b, i) != text::Utf8Reader::Step::More) break;
        }
        throw InputError(spec::errors::notDigit, {{"found", number::charText(reader.cp())},
                                                  {"position", std::to_string(at_ + 1)}});
    }

    spec::Params p_;
    bool started_ = false;
    uint64_t at_ = 0;
    bool half_ = false; // the first half of a byte waits for the other
    uint8_t first_ = 0;
    uint8_t sign_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_bcd_encode, BcdEncode)
