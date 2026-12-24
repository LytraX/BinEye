// LEB128 decode: LEB128 encode's inverse. A number may be longer than it has to be, as the formats
// that use it allow (a linker leaves room this way), but never longer than its width can need, and
// its value must fit the width: bits past it are refused, not dropped.
//
// A fault after the first number fails Numbers and Rest alone: First is right without them.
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
            codeBits_ = p_.form == spec::Form::int64 ? 64 : bits_;
            most_ = (codeBits_ + 6) / 7;
            count_ = static_cast<uint64_t>(p_.count);
            builder_ = std::make_unique<list::Builder>(ctx.store(), out, ValueType::Number);
        }
        SinkWriter w(out);
        const uint64_t stop = bytes >= size - at_ ? size : at_ + std::max<uint64_t>(bytes, 1);
        while (at_ < stop && !(count_ && builder_->count() == count_)) {
            if ((builder_->count() & 4095) == 4095) ctx.checkCancel();
            uint8_t v[4 + number::kMaxWidth / 8];
            size_t n = nextShort(in, size, v);
            if (!n) {
                try {
                    const std::vector<uint8_t> wide = next(in, size);
                    n = wide.size();
                    std::copy(wide.begin(), wide.end(), v);
                } catch (const InputError& e) {
                    if (!builder_->count()) throw;
                    failLater(ctx, e);
                    return true;
                }
            }
            if (!builder_->count()) ctx.out(spec::outputs::first).write(v, n);
            w.write(v, n);
            builder_->add(written_, n);
            written_ += n;
        }
        w.flush();
        ctx.progress.set(at_, size);
        const uint64_t found = builder_->count();
        if (at_ < size && !(count_ && found == count_)) return false;
        if (found < count_) {
            if (!found) throw InputError(spec::errors::noNumbers);
            failLater(ctx,
                      InputError(spec::errors::tooFew, {{"count", std::to_string(found)},
                                                        {"expected", std::to_string(count_)}}));
            return true;
        }
        if (!found) ctx.failOutput(spec::outputs::first, InputError(spec::errors::noNumbers));
        builder_->finish();
        if (at_ < size) ctx.out(spec::outputs::rest).appendShared(in.slice(at_, size));
        return true;
    }

private:
    static void failLater(OpContext& ctx, const InputError& e) {
        ctx.failOutput(spec::outputs::out, e);
        ctx.failOutput(spec::outputs::rest, e);
    }

    // A fault of the number at `start`: after the first number, with the Count that stops before it
    [[noreturn]] void refuse(ErrorId first, ErrorId later, uint64_t start,
                             std::vector<ErrorValue> more = {}) const {
        std::vector<ErrorValue> values{{"offset", std::to_string(start)}};
        values.insert(values.end(), more.begin(), more.end());
        const uint64_t before = builder_->count();
        if (before) values.push_back({"before", std::to_string(before)});
        throw InputError(before ? later : first, std::move(values));
    }

    // The number at at_ written to `v` when 64 bits are enough to read it, and at_ moved past it:
    // its size, or 0 for next(), which reads any number and says what is wrong with one. Nearly
    // every number is short, and next()'s integers of 1152 bits take many times longer
    size_t nextShort(const Rope& in, uint64_t size, uint8_t* v) {
        uint64_t x = 0, at = at_;
        const uint64_t end = std::min<uint64_t>(size, at + most_);
        for (unsigned shift = 0; at < end; shift += 7) {
            const uint8_t b = byteAt(in, at++);
            if (shift == 63 && (b > 1 || p_.form == spec::Form::signed_)) return 0;
            x |= uint64_t{b & 0x7Fu} << shift;
            if (b & 0x80) continue;
            if (p_.form == spec::Form::signed_ && (b & 0x40)) x |= ~uint64_t{0} << (shift + 7);
            return write(x, at, v);
        }
        return 0;
    }

    // `x` as its form reads it, at the width chosen; 0 when it doesn't fit
    size_t write(uint64_t x, uint64_t after, uint8_t* v) {
        const bool isSigned = p_.form != spec::Form::unsigned_;
        if (p_.form == spec::Form::zigzag) {
            if (bits_ == 32 && x >> 32) return 0;
            x = x & 1 ? ~(x >> 1) : x >> 1;
        }
        const bool minus = isSigned && x >> 63;
        unsigned width = bits_;
        if (p_.width == spec::Width::any) {
            width = 8;
            while (width < 64 && (minus ? ~x >> (width - 1) : x >> width)) width *= 2;
        } else if (bits_ == 32 && (isSigned ? (minus ? ~x : x) >> 31 : x >> 32)) {
            return 0;
        }
        at_ = after;
        v[0] = static_cast<uint8_t>(number::Kind::Integer);
        v[1] = p_.width == spec::Width::any
                   ? (minus ? number::kSigned : 0)
                   : static_cast<uint8_t>((isSigned ? number::kSigned : 0) | number::kWidthChosen);
        v[2] = static_cast<uint8_t>(width);
        v[3] = static_cast<uint8_t>(width >> 8);
        for (unsigned i = 0; i < width / 8; ++i)
            v[4 + i] = i < 8 ? static_cast<uint8_t>(x >> (8 * i)) : minus ? 0xFF : 0;
        return 4 + width / 8;
    }

    // The number at at_, which moves past it
    std::vector<uint8_t> next(const Rope& in, uint64_t size) {
        const uint64_t start = at_;
        wide::Int x;
        uint8_t b;
        for (unsigned n = 0;; ++n) {
            if (at_ == size) refuse(spec::errors::cut, spec::errors::cutLater, start);
            if (n == most_)
                refuse(spec::errors::tooLong, spec::errors::tooLongLater, start,
                       {{"bytes", std::to_string(most_)}, {"bits", std::to_string(codeBits_)}});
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
        if (any && p_.form != spec::Form::int64
                ? !wide::narrowest(x)
                : !wide::fits(x, codeBits_, p_.form == spec::Form::signed_))
            tooWide(start, codeBits_);
        if (p_.form == spec::Form::int64) {
            x = wide::wrap(x, 64, true);
            if (!wide::fits(x, bits_, true)) tooWide(start, bits_);
        }
        if (p_.form == spec::Form::zigzag) {
            const bool minus = x.w[0] & 1;
            x = wide::shiftRight(x, 1);
            if (minus) x = wide::bitNot(x);
        }
        return any ? numeric::write(numeric::exactInteger(x))
                   : numeric::integerValue(x, bits_, isSigned, true);
    }

    [[noreturn]] void tooWide(uint64_t start, unsigned bits) const {
        refuse(spec::errors::tooWide, spec::errors::tooWideLater, start,
               {{"bits", std::to_string(bits)}});
    }

    uint8_t byteAt(const Rope& in, uint64_t i) {
        if (!span_.size() || i < span_.start() || i >= span_.start() + span_.size())
            span_ = SpanPin(in, i);
        return span_.data()[i - span_.start()];
    }

    spec::Params p_;
    unsigned bits_ = 0;
    unsigned codeBits_ = 0; // the bits a number is written with: more than bits_ for an int32
    unsigned most_ = 0;     // a number's bytes, at the most
    uint64_t count_ = 0;
    std::unique_ptr<list::Builder> builder_;
    SpanPin span_;
    uint64_t at_ = 0, written_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bridge_leb128_decode, Leb128Decode)
