// LEB128 encode (DWARF 5 section 7.6; Protobuf's varint and its ZigZag): one integer, or a list of
// them into one output, each in as few bytes as it takes. Protobuf writes an int32 as an int64: its
// 64 bits of two's complement as an unsigned number, so one below zero takes ten bytes.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "core/numeric.h"
#include "engine/list.h"
#include "engine/op.h"

#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bridge_leb128_encode;

constexpr size_t kNumberBytes = 4 + number::kMaxWidth / 8;

uint64_t low64(const wide::Int& x) {
    return x.w[0] | uint64_t{x.w[1]} << 32;
}

class Leb128Encode : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Rope& in = ctx.input(spec::inputs::in).rope();
        SinkWriter w(ctx.out(spec::outputs::out));
        if (!started_) {
            started_ = true;
            form_ = spec::readParams(ctx.params).form;
            if (ctx.inputType(spec::inputs::in) == ValueType::List) {
                list_ = std::make_unique<list::Reader>(in);
                if (list_->count() && list_->itemType() != ValueType::Number)
                    throw InputError(
                        spec::errors::itemType,
                        {{"position", "1"}, {"type", valueTypeName(list_->itemType())}});
            }
        }
        if (!list_) {
            encode(w, in, 0, in.size());
            w.flush();
            return true;
        }
        for (uint64_t spent = 0; at_ < list_->count() && spent < bytes; ++at_) {
            if ((at_ & 4095) == 4095) ctx.checkCancel();
            list::Item item = list_->item(at_);
            encode(w, in, item.offset, item.length);
            spent += item.length + 16;
        }
        w.flush();
        return at_ == list_->count();
    }

private:
    void encode(SinkWriter& w, const Rope& from, uint64_t offset, uint64_t length) {
        uint8_t buf[kNumberBytes];
        if (length > sizeof buf) throw InputError(engine_errors::numberInvalid, {});
        const size_t n = static_cast<size_t>(length);
        from.read(offset, n, buf);
        numeric::Num v;
        unsigned kind = 0;
        const std::string why = numeric::read(buf, n, v, kind);
        if (why == "numberKind")
            throw InputError(engine_errors::numberKind, {{"kind", std::to_string(kind)}});
        if (!why.empty()) throw InputError(engine_errors::numberInvalid, {});
        if (v.kind == number::Kind::Float)
            refuse(spec::errors::isFloat, spec::errors::isFloatItem, buf, n);

        wide::Int x = v.i;
        const bool negative = wide::isNegative(x);
        if (form_ == spec::Form::unsigned_ && negative)
            refuse(spec::errors::negative, spec::errors::negativeItem, buf, n);
        if (form_ == spec::Form::zigzag) {
            x = wide::shiftLeft(x, 1);
            if (negative) x = wide::bitNot(x);
        }
        if (form_ == spec::Form::int64) {
            if (!wide::fits(x, 64, true))
                refuse(spec::errors::notInt64, spec::errors::notInt64Item, buf, n);
            x = wide::fromU64(low64(x));
        }
        // Signed, a last byte's bit 6 is the sign, so the rest must be its copies
        const bool isSigned = form_ == spec::Form::signed_;
        for (;;) {
            const uint8_t low = x.w[0] & 0x7F;
            x = wide::shiftRightArithmetic(x, 7);
            const bool minus = isSigned && (low & 0x40);
            const bool last = minus ? wide::isZero(wide::bitNot(x)) : wide::isZero(x);
            w.put(last ? low : low | 0x80);
            if (last) return;
        }
    }

    [[noreturn]] void refuse(ErrorId one, ErrorId item, const uint8_t* p, size_t n) const {
        const std::string value = number::text(std::vector<uint8_t>(p, p + n));
        if (!list_) throw InputError(one, {{"value", value}});
        throw InputError(item, {{"position", std::to_string(at_ + 1)}, {"value", value}});
    }

    bool started_ = false;
    spec::Form form_ = spec::Form::unsigned_;
    std::unique_ptr<list::Reader> list_;
    uint64_t at_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bridge_leb128_encode, Leb128Encode)
