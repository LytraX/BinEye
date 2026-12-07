#include "bm_ops_gen.h"
#include "core/byte_units.h"
#include "core/radix.h"
#include "engine/op.h"

#include <charconv>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::encode_radix_encode;

class RadixEncode : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        base_ = radix::bases[static_cast<size_t>(p.base)];
        group_ = size_t{1} << static_cast<unsigned>(p.group);
        little_ = p.order == spec::Order::little;
        upper_ = p.letterCase == spec::LetterCase::upper;
        delimiter_ = radix::separators[static_cast<size_t>(p.delimiter)];
        if (p.padding || !delimiter_) {
            width_ = radix::digitWidth(radix::maxValue(group_), static_cast<unsigned>(base_));
        }
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter out(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i) {
            bytes_[held_++] = piece.data[i];
            if (held_ == group_) {
                emit(out);
                held_ = 0;
            }
        }
        out.flush();
    }

    void end(OpContext&) override {
        if (held_) {
            throw InputError(spec::errors::partialGroup, {{"group", std::to_string(group_)},
                                                          {"remaining", std::to_string(held_)}});
        }
    }

private:
    void emit(SinkWriter& out) {
        if (delimiter_ && !first_) out.put(delimiter_);
        first_ = false;
        char buf[64];
        auto value = byteUnits::read(bytes_, group_, little_);
        auto result = std::to_chars(buf, buf + sizeof buf, value, base_); // an integer (floats.h)
        auto length = static_cast<size_t>(result.ptr - buf);
        for (size_t i = length; i < width_; ++i) out.put('0');
        for (char* digit = buf; digit != result.ptr; ++digit) {
            char c = *digit;
            out.put(static_cast<uint8_t>(upper_ && c >= 'a' ? c - 'a' + 'A' : c));
        }
    }

    int base_ = 10;
    size_t group_ = 1, width_ = 0, held_ = 0;
    uint8_t delimiter_ = ' ';
    uint8_t bytes_[8]{};
    bool little_ = false, upper_ = false, first_ = true;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_radix_encode, RadixEncode)
