// LEB128 decode: LEB128 encode's inverse. A number may be longer than it has to be, as the formats
// that use it allow (a linker leaves room this way), but never longer than its width can need, and
// its value must fit the width: bits past it are refused, not dropped.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "core/numeric.h"
#include "engine/list.h"
#include "engine/op.h"

#include <algorithm>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bridge_leb128_decode;

unsigned bitsOf(spec::Width w) {
    switch (w) {
    case spec::Width::w32:
        return 32;
    case spec::Width::w64:
        return 64;
    case spec::Width::w128:
        return 128;
    case spec::Width::any:
        return number::kMaxWidth;
    }
    return number::kMaxWidth;
}

class Leb128Decode : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Rope& in = ctx.input(spec::inputs::in).rope();
        const uint64_t size = in.size();
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (!builder_) {
            p_ = spec::readParams(ctx.params);
            bits_ = bitsOf(p_.width);
            most_ = (bits_ + 6) / 7;
            count_ = static_cast<uint64_t>(p_.count);
            builder_ = std::make_unique<list::Builder>(ctx.store(), out, ValueType::Number);
        }
        const uint64_t stop = bytes >= size - at_ ? size : at_ + std::max<uint64_t>(bytes, 1);
        while (at_ < stop && !(count_ && builder_->count() == count_)) {
            if ((builder_->count() & 4095) == 4095) ctx.checkCancel();
            const std::vector<uint8_t> v = next(in, size);
            if (!builder_->count()) ctx.out(spec::outputs::first).write(v.data(), v.size());
            out.write(v.data(), v.size());
            builder_->add(written_, v.size());
            written_ += v.size();
        }
        ctx.progress.set(at_, size);
        const uint64_t found = builder_->count();
        if (at_ < size && !(count_ && found == count_)) return false;
        if (found < count_)
            throw InputError(spec::errors::tooFew,
                             {{"found", std::to_string(found)}, {"count", std::to_string(count_)}});
        if (!found) ctx.failOutput(spec::outputs::first, InputError(spec::errors::noNumbers));
        builder_->finish();
        if (at_ < size) ctx.out(spec::outputs::rest).appendShared(in.slice(at_, size));
        return true;
    }

private:
    // The number at at_, which moves past it
    std::vector<uint8_t> next(const Rope& in, uint64_t size) {
        const uint64_t start = at_;
        wide::Int x;
        uint8_t b;
        for (unsigned n = 0;; ++n) {
            if (at_ == size)
                throw InputError(spec::errors::cut, {{"offset", std::to_string(start)}});
            if (n == most_)
                throw InputError(spec::errors::tooLong, {{"offset", std::to_string(start)},
                                                         {"bytes", std::to_string(most_)},
                                                         {"bits", std::to_string(bits_)}});
            b = byteAt(in, at_++);
            x = wide::bitOr(x, wide::shiftLeft(wide::fromU64(b & 0x7F), 7 * n));
            if (b & 0x80) continue;
            if (p_.form == spec::Form::signed_ && (b & 0x40))
                x = wide::sub(x, wide::shiftLeft(wide::fromU64(1), 7 * (n + 1)));
            break;
        }
        const bool any = p_.width == spec::Width::any;
        const bool isSigned = p_.form != spec::Form::unsigned_;
        // ZigZag's numbers are unsigned ones of the width, before the sign is taken out of them
        const bool fits =
            any ? wide::narrowest(x) != 0 : wide::fits(x, bits_, p_.form == spec::Form::signed_);
        if (!fits)
            throw InputError(spec::errors::tooWide,
                             {{"offset", std::to_string(start)}, {"bits", std::to_string(bits_)}});
        if (p_.form == spec::Form::zigzag) {
            const bool minus = x.w[0] & 1;
            x = wide::shiftRight(x, 1);
            if (minus) x = wide::bitNot(x);
        }
        return any ? numeric::write(numeric::exactInteger(x))
                   : numeric::integerValue(x, bits_, isSigned, true);
    }

    uint8_t byteAt(const Rope& in, uint64_t i) {
        if (!span_.size() || i < span_.start() || i >= span_.start() + span_.size())
            span_ = SpanPin(in, i);
        return span_.data()[i - span_.start()];
    }

    spec::Params p_;
    unsigned bits_ = 0;
    unsigned most_ = 0; // a number's bytes, at the most
    uint64_t count_ = 0;
    std::unique_ptr<list::Builder> builder_;
    SpanPin span_;
    uint64_t at_ = 0, written_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bridge_leb128_decode, Leb128Decode)
