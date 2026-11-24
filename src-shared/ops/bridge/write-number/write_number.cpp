// Write number (task 133; bitsmixer-nodes.md row 57): a number as bytes, an integer of 8, 16, 24,
// 32, 64 or 128 bits (signed or not) or an IEEE 754 float of 32 or 64 bits, little or big endian.
//
// - An integer that doesn't fit the type is the node's error (notFitSigned, notFitUnsigned),
//   never cut: the value read by its own sign must be in the type's range.
// - A float written as an integer type is refused (floatAsInteger): how a fraction is cut is a
//   choice, Float to integer's (Math).
// - An integer written as a float is rounded once to the format, to nearest, ties to even
//   (number::integerToBinary): exact in binary64 up to 2^53, in binary32 up to 2^24. Past the
//   format's largest it's the node's error (floatRange), as a float64 past binary32's is; a
//   rounding within the range is kept, and the hover says so.
// - A float written as float32 rounds to nearest, ties to even; a NaN keeps its sign and its
//   payload's top bits (number::float64To32), the same on every platform.
// The vectors are made by scripts/bitsmixer/bytes-number-oracle.py (Python's struct and
// int.to_bytes).
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bridge_number_write;

unsigned sizeOf(spec::Type t) {
    switch (t) {
    case spec::Type::int8:
        return 1;
    case spec::Type::int16:
        return 2;
    case spec::Type::int24:
        return 3;
    case spec::Type::int32:
    case spec::Type::float32:
        return 4;
    case spec::Type::int64:
    case spec::Type::float64:
        return 8;
    case spec::Type::int128:
        return 16;
    }
    return 1;
}

// 2^k - 1 or 2^k in decimal, for the messages (k up to 128)
std::string powerOfTwo(unsigned k, bool minusOne) {
    std::vector<uint8_t> mag(k / 8 + 1, 0);
    mag[k / 8] = static_cast<uint8_t>(1u << (k % 8));
    if (minusOne) {
        for (auto& b : mag) {
            if (b--) break;
        }
    }
    std::vector<uint8_t> v;
    number::writeInteger(mag, false, v);
    return number::text(v);
}

class WriteNumber : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
        std::vector<uint8_t> bytes(static_cast<size_t>(in.size()));
        if (!bytes.empty()) in.read(0, bytes.size(), bytes.data());
        number::ReadResult r = number::read(bytes);
        if (r.why == "numberKind")
            throw InputError(engine_errors::numberKind, {{"kind", std::to_string(r.kind)}});
        if (!r.why.empty()) throw InputError(engine_errors::numberInvalid, {});
        unsigned n = sizeOf(p.type);
        bool isFloat = p.type == spec::Type::float32 || p.type == spec::Type::float64;
        uint8_t le[16] = {};
        if (isFloat) {
            uint64_t bits = 0;
            bool single = p.type == spec::Type::float32, overflow = false;
            if (r.value.kind == number::Kind::Float) {
                for (int i = 0; i < 8; ++i) bits |= uint64_t{bytes[4 + i]} << (8 * i);
                if (single) bits = number::float64To32(bits, overflow);
            } else {
                bits = number::integerToBinary(r.value, single, overflow);
            }
            if (overflow)
                throw InputError(spec::errors::floatRange,
                                 {{"value", number::text(bytes)}, {"bits", single ? "32" : "64"}});
            for (unsigned i = 0; i < n; ++i) le[i] = static_cast<uint8_t>(bits >> (8 * i));
        } else {
            if (r.value.kind == number::Kind::Float)
                throw InputError(spec::errors::floatAsInteger, {{"value", number::text(bytes)}});
            const std::vector<uint8_t>& b = r.value.bits;
            bool negative = r.value.negative && !b.empty() && (b.back() & 0x80);
            // It fits when every byte past the type's is a sign extension, and the type's top bit
            // reads the same sign (or, unsigned, the value isn't negative and that's all)
            bool fits = !(negative && !p.isSigned);
            for (size_t i = n; i < b.size() && fits; ++i) fits = b[i] == (negative ? 0xFF : 0x00);
            uint8_t topByte = n <= b.size() ? b[n - 1] : (negative ? 0xFF : 0x00);
            if (fits && p.isSigned) fits = ((topByte & 0x80) != 0) == negative;
            if (!fits) {
                unsigned bits = n * 8;
                if (p.isSigned) {
                    throw InputError(spec::errors::notFitSigned,
                                     {{"value", number::text(bytes)},
                                      {"bits", std::to_string(bits)},
                                      {"min", "-" + powerOfTwo(bits - 1, false)},
                                      {"max", powerOfTwo(bits - 1, true)}});
                }
                throw InputError(spec::errors::notFitUnsigned, {{"value", number::text(bytes)},
                                                                {"bits", std::to_string(bits)},
                                                                {"max", powerOfTwo(bits, true)}});
            }
            for (unsigned i = 0; i < n; ++i) le[i] = i < b.size() ? b[i] : (negative ? 0xFF : 0x00);
        }
        uint8_t out[16];
        for (unsigned i = 0; i < n; ++i)
            out[i] = p.order == spec::Order::big ? le[n - 1 - i] : le[i];
        ctx.out(spec::outputs::out).write(out, n);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bridge_number_write, WriteNumber)
