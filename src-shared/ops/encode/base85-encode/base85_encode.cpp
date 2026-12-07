#include "bm_ops_gen.h"
#include "core/base85.h"
#include "core/byte_units.h"
#include "engine/op.h"

#include <algorithm>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::encode_base85_encode;

class Base85Encode : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        variant_ = p.variant;
        switch (variant_) {
        case spec::Variant::ascii85:
            alphabet_ = base85::ascii;
            adobe_ = p.adobe;
            foldSpaces_ = !adobe_ && p.foldSpaces;
            if (p.wrap) wrap_ = static_cast<uint64_t>(std::max<int64_t>(p.wrap, adobe_ ? 2 : 1));
            if (adobe_) {
                SinkWriter out(ctx.out(spec::outputs::out));
                put(out, '<');
                put(out, '~');
                out.flush();
            }
            break;
        case spec::Variant::z85:
            alphabet_ = base85::z85;
            break;
        case spec::Variant::rfc1924:
            alphabet_ = base85::rfc1924;
            pad_ = p.padding;
            break;
        }
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter out(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i) {
            bytes_[held_++] = piece.data[i];
            if (held_ == 4) {
                emit(out);
                held_ = 0;
            }
        }
        out.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter out(ctx.out(spec::outputs::out));
        if (held_) {
            if (variant_ == spec::Variant::z85) {
                throw InputError(spec::errors::partialGroup,
                                 {{"remaining", std::to_string(held_)}});
            }
            std::fill(bytes_ + held_, bytes_ + 4, uint8_t{0});
            emit(out);
        }
        if (adobe_) {
            // The ending marker stays together even when the data is wrapped.
            if (wrap_ && wrap_ - column_ < 2) out.put('\n');
            out.put('~');
            out.put('>');
        }
        out.flush();
    }

private:
    void emit(SinkWriter& out) {
        uint64_t value = byteUnits::read(bytes_, 4, false);
        if (variant_ == spec::Variant::ascii85 && held_ == 4 && !value) {
            put(out, 'z');
        } else if (foldSpaces_ && held_ == 4 && value == 0x20202020) {
            put(out, 'y');
        } else {
            uint8_t digits[5];
            for (size_t i = 5; i; --i) {
                digits[i - 1] = static_cast<uint8_t>(alphabet_[value % 85]);
                value /= 85;
            }
            size_t length = pad_ ? 5 : held_ + 1;
            for (size_t i = 0; i < length; ++i) put(out, digits[i]);
        }
    }

    void put(SinkWriter& out, uint8_t c) {
        if (wrap_ && column_ == wrap_) {
            out.put('\n');
            column_ = 0;
        }
        out.put(c);
        if (wrap_) ++column_;
    }

    spec::Variant variant_ = spec::Variant::ascii85;
    std::string_view alphabet_;
    uint8_t bytes_[4]{};
    size_t held_ = 0;
    uint64_t wrap_ = 0, column_ = 0;
    bool adobe_ = false, foldSpaces_ = false, pad_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_base85_encode, Base85Encode)
