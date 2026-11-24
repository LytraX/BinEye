// Bits of one integer (task 133; ENGINE.md, "The Math ops"): NOT (the bits flipped), or a count of
// A's bits: set ones, leading zeros, trailing zeros, or the highest set bit's index. The semantics
// are core/numeric.h's (the calculator's, OPERATION.md and FLOAT_OPERATION.md); the vectors are
// made by running Words' calculation code under Jest (scripts/bitsmixer/math-oracle.test.ts) and
// Python's fractions for what Words hasn't.
#include "bm_ops_gen.h"
#include "core/numeric_op.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
using namespace bineye::numeric;
namespace spec = bineye::bitsmixer::ops::math_bits_one;

class BitsOneMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        Num a = readInput(ctx.input(spec::inputs::a));
        if (a.kind != number::Kind::Integer)
            throw InputError(spec::errors::notInteger, {{"name", "a"}});
        static const UnaryOp ops[] = {UnaryOp::Not, UnaryOp::Popcount, UnaryOp::LeadingZeros,
                                      UnaryOp::TrailingZeros, UnaryOp::HighestBit};
        Num r;
        if (!integerUnary(ops[static_cast<size_t>(p.operation)], a, r))
            throw InputError(spec::errors::noBitSet);
        writeOutput(ctx.out(spec::outputs::out), r);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_bits_one, BitsOneMath)
