// Float conversions (task 133; ENGINE.md, "The Math ops"): An integer to a 64-bit float (rounded to
// nearest past 2^53), or a float to an integer of a width, truncated toward zero and clamped as the
// calculator's FTOI (NaN is 0; past the range, the nearest end). The semantics are core/numeric.h's
// (the calculator's, OPERATION.md and FLOAT_OPERATION.md); the vectors are made by running Words'
// calculation code under Jest (scripts/bitsmixer/math-oracle.test.ts) and Python's fractions for
// what Words hasn't.
#include "bm_ops_gen.h"
#include "core/numeric_op.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
using namespace bineye::numeric;
namespace spec = bineye::bitsmixer::ops::math_float_convert;

class FloatConvertMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        Num a = readInput(ctx.input(spec::inputs::a));
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (p.operation == spec::Operation::toFloat) {
            writeOutput(out, floatNum(toFloat(a)));
            return;
        }
        unsigned width = 8u << static_cast<unsigned>(p.target);
        if (a.kind == number::Kind::Float) {
            writeOutput(out, floatToInteger(a.f, width, p.isSigned));
            return;
        }
        // An integer: its value, clamped to the range, as FTOI would leave it
        wide::Int lo =
            p.isSigned ? wide::negate(wide::shiftLeft(wide::fromU64(1), width - 1)) : wide::Int{};
        wide::Int hi = wide::sub(wide::shiftLeft(wide::fromU64(1), p.isSigned ? width - 1 : width),
                                 wide::fromU64(1));
        wide::Int v = a.i;
        if (wide::compare(v, hi) > 0) v = hi;
        if (wide::compare(v, lo) < 0) v = lo;
        writeOutput(out, Num{number::Kind::Integer, v, width, p.isSigned, 0});
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_float_convert, FloatConvertMath)
