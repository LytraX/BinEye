// Read number (task 133; bitsmixer-nodes.md row 57): a number from bytes at an offset, an integer
// of 8, 16, 24, 32, 64 or 128 bits (signed or not) or an IEEE 754 float of 32 or 64 bits, little or
// big endian. Windowed: it reads only the bytes it needs, wherever they are in the input.
//
// - An integer is a number value at the type's width (24 bits at 32, sign-extended when signed),
//   read signed (byte 1) when Signed is on: a signed 0x0005 is a signed 5 (Words' signedness).
// - A float32 becomes the binary64 of the same value, exactly (number::float32To64: by its bits,
//   a NaN's sign and payload kept).
// - Too few bytes at the offset is the node's error, naming how many were there.
// The vectors are made by scripts/bitsmixer/bytes-number-oracle.py (Python's struct and
// int.from_bytes).
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bridge_number_read;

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

class ReadNumber : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
        unsigned n = sizeOf(p.type);
        auto offset = static_cast<uint64_t>(p.offset);
        uint64_t size = in.size();
        if (offset > size || size - offset < n) {
            throw InputError(spec::errors::tooFew,
                             {{"need", std::to_string(n)},
                              {"offset", std::to_string(offset)},
                              {"have", std::to_string(offset > size ? 0 : size - offset)}});
        }
        uint8_t raw[16];
        in.read(offset, n, raw);
        // Little-endian from here on
        uint8_t le[16];
        for (unsigned i = 0; i < n; ++i)
            le[i] = p.order == spec::Order::big ? raw[n - 1 - i] : raw[i];
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (p.type == spec::Type::float32 || p.type == spec::Type::float64) {
            uint64_t bits = 0;
            if (p.type == spec::Type::float32) {
                uint32_t f = 0;
                for (unsigned i = 0; i < 4; ++i) f |= uint32_t{le[i]} << (8 * i);
                bits = number::float32To64(f);
            } else {
                for (unsigned i = 0; i < 8; ++i) bits |= uint64_t{le[i]} << (8 * i);
            }
            std::vector<uint8_t> v = number::writeFloatBits(bits);
            out.write(v.data(), v.size());
            return;
        }
        unsigned width = n == 3 ? 32 : n * 8;
        uint8_t twos[16];
        bool negative = p.isSigned && (le[n - 1] & 0x80);
        for (unsigned i = 0; i < width / 8; ++i) twos[i] = i < n ? le[i] : (negative ? 0xFF : 0x00);
        std::vector<uint8_t> v = number::integerAt(twos, width, p.isSigned);
        out.write(v.data(), v.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bridge_number_read, ReadNumber)
