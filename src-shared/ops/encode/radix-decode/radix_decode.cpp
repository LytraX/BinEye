#include "bm_ops_gen.h"
#include "core/byte_units.h"
#include "core/radix.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::encode_radix_decode;

unsigned digitOf(uint8_t c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'Z') return c - 'A' + 10;
    if (c >= 'a' && c <= 'z') return c - 'a' + 10;
    return 36;
}

bool whiteSpace(uint8_t c) {
    return c == ' ' || (c >= '\t' && c <= '\r');
}

class RadixDecode : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        base_ = static_cast<unsigned>(radix::bases[static_cast<size_t>(p.base)]);
        group_ = size_t{1} << static_cast<unsigned>(p.group);
        little_ = p.order == spec::Order::little;
        delimiter_ = radix::separators[static_cast<size_t>(p.delimiter)];
        max_ = radix::maxValue(group_);
        width_ = radix::digitWidth(max_, base_);
        prefix_ = base_ == 16 ? 'x' : base_ == 8 ? 'o' : base_ == 2 ? 'b' : 0;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter out(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            uint8_t c = piece.data[i];
            if (whiteSpace(c) || (delimiter_ && c == delimiter_)) {
                separate(out, c);
            } else {
                numberByte(out, c);
            }
        }
        out.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter out(ctx.out(spec::outputs::out));
        if (reading_) {
            if (!delimiter_) cutShort();
            emit(out);
        }
        if (required_) fail(spec::errors::emptyNumber, offset_);
        out.flush();
    }

private:
    void separate(SinkWriter& out, uint8_t c) {
        if (!delimiter_) {
            if (reading_) cutShort();
            return;
        }
        if (reading_) emit(out);
        if (delimiter_ == ' ' || c == delimiter_) {
            if ((delimiter_ == ',' || delimiter_ == ';') && !field_) {
                fail(spec::errors::emptyNumber, offset_);
            }
            required_ = delimiter_ == ',' || delimiter_ == ';';
            field_ = false;
        }
    }

    void numberByte(SinkWriter& out, uint8_t c) {
        if (!reading_) {
            if (field_) fail(spec::errors::missingDelimiter, offset_);
            reading_ = true;
            required_ = false;
            start_ = offset_;
        }
        uint8_t lower = c >= 'A' && c <= 'Z' ? static_cast<uint8_t>(c - 'A' + 'a') : c;
        if (prefix_ && lower == prefix_ && !prefixed_ && digits_ == 1 && value_ == 0) {
            prefixed_ = true;
            digits_ = 0;
            return;
        }
        unsigned digit = digitOf(c);
        if (digit >= base_) {
            throw InputError(spec::errors::badDigit, {{"number", std::to_string(number_)},
                                                      {"offset", std::to_string(offset_)},
                                                      {"base", std::to_string(base_)}});
        }
        if (digit > max_ || value_ > (max_ - digit) / base_) {
            throw InputError(spec::errors::overflow, {{"number", std::to_string(number_)},
                                                      {"offset", std::to_string(start_)},
                                                      {"group", std::to_string(group_)}});
        }
        value_ = value_ * base_ + digit;
        ++digits_;
        if (!delimiter_ && digits_ == width_) emit(out);
    }

    void emit(SinkWriter& out) {
        if (!digits_) fail(spec::errors::emptyNumber, start_);
        uint8_t bytes[8];
        byteUnits::write(bytes, group_, little_, value_);
        out.write(bytes, group_);
        field_ = delimiter_ != 0;
        reading_ = prefixed_ = false;
        digits_ = 0;
        value_ = 0;
        ++number_;
    }

    [[noreturn]] void fail(ErrorId id, uint64_t at) const {
        throw InputError(id, {{"number", std::to_string(number_)}, {"offset", std::to_string(at)}});
    }

    [[noreturn]] void cutShort() const {
        throw InputError(spec::errors::partialNumber, {{"number", std::to_string(number_)},
                                                       {"offset", std::to_string(start_)},
                                                       {"width", std::to_string(width_)}});
    }

    unsigned base_ = 10;
    size_t group_ = 1, width_ = 0;
    uint8_t delimiter_ = ' ', prefix_ = 0;
    bool little_ = false, reading_ = false, prefixed_ = false, field_ = false, required_ = false;
    uint64_t max_ = 0, value_ = 0, digits_ = 0, number_ = 1, start_ = 0, offset_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_radix_decode, RadixDecode)
