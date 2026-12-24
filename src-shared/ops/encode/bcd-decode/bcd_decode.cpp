// BCD decode: BCD encode's inverse. A half byte above 9 is never made a digit: only a sign, at the
// end of signed packed, and the F that fills the end, when *filler* says there can be one, are read
// as something else.
//
// A whole op: a minus goes before the digits, and is the last half byte.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <algorithm>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_bcd_decode;

constexpr char kHex[] = "0123456789ABCDEF";

class BcdDecode : public WholeOp {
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
            p_ = spec::readParams(ctx.params);
            started_ = true;
            if (p_.format == spec::Format::signed_) readSign(in, w);
        }
        const uint64_t stop = bytes >= size - at_ ? size : at_ + std::max<uint64_t>(bytes, 1);
        while (at_ < stop) {
            ctx.checkCancel();
            SpanPin span = in.span(at_);
            const uint8_t* p = span.data() + (at_ - span.start());
            const uint64_t end = std::min(stop, span.start() + span.size());
            for (; at_ < end; ++at_, ++p) read(in, w, *p);
            ctx.progress.set(at_, size);
        }
        w.flush();
        return at_ == size;
    }

private:
    void read(const Value& in, SinkWriter& w, uint8_t b) {
        if (p_.format == spec::Format::unpacked) {
            if (b > 9) refuse(spec::errors::notUnpacked, b, -1);
            w.put(static_cast<uint8_t>('0' + b));
            return;
        }
        const bool high = p_.order == spec::Order::high;
        const int first = high ? b >> 4 : b & 15, second = high ? b & 15 : b >> 4;
        const bool packed = p_.format == spec::Format::packed;
        // What isn't a digit, but would be with another choice, is said with that choice
        if (packed && !p_.filler && second == 15 && (b == 0xFF || first < 10) && endsInF(in))
            throw InputError(spec::errors::endF);
        digit(w, first, b);
        const bool last = at_ + 1 == in.size();
        if (packed && last && (second == 0xC || second == 0xD) && !filled_)
            throw InputError(spec::errors::signAtEnd, {{"nibble", std::string(1, kHex[second])}});
        if (packed || !last) digit(w, second, b);
    }

    // Whether the bytes after this one are F to the end
    bool endsInF(const Value& in) const {
        for (uint64_t i = at_ + 1; i < in.size();) {
            SpanPin span = in.span(i);
            for (size_t k = static_cast<size_t>(i - span.start()); k < span.size(); ++k)
                if (span.data()[k] != 0xFF) return false;
            i = span.start() + span.size();
        }
        return true;
    }

    void digit(SinkWriter& w, int v, uint8_t b) {
        if (p_.format == spec::Format::packed && p_.filler) {
            if (v == 15) {
                filled_ = true;
                return;
            }
            if (filled_) refuse(spec::errors::afterFiller, b, v);
        }
        if (v > 9) refuse(spec::errors::notDigit, b, v);
        w.put(static_cast<uint8_t>('0' + v));
    }

    void readSign(const Value& in, SinkWriter& w) {
        if (!in.size()) throw InputError(spec::errors::noSign);
        uint8_t b;
        in.read(in.size() - 1, 1, &b);
        const int v = p_.order == spec::Order::high ? b & 15 : b >> 4;
        if (v == 0xD) {
            w.put('-');
        } else if (v != 0xC && v != 0xF) {
            at_ = in.size() - 1;
            refuse(spec::errors::notSign, b, v);
        }
    }

    [[noreturn]] void refuse(ErrorId id, uint8_t b, int nibble) const {
        std::vector<ErrorValue> values{{"byte", std::string{kHex[b >> 4], kHex[b & 15]}},
                                       {"offset", std::to_string(at_)}};
        if (nibble >= 0) values.push_back({"nibble", std::string(1, kHex[nibble])});
        throw InputError(id, std::move(values));
    }

    spec::Params p_;
    bool started_ = false;
    bool filled_ = false;
    uint64_t at_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_bcd_decode, BcdDecode)
