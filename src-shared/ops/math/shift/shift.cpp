// Shift (task 133; ENGINE.md, "The Math ops"): Shifts or rotates an integer's bits by an amount, at
// its width, as the calculator: << and >> keep A's sign (>> fills with the sign bit when A is
// signed), >>> fills with zeros and is unsigned, a rotate is unsigned. The semantics are
// core/numeric.h's (the calculator's, OPERATION.md and FLOAT_OPERATION.md); the vectors are made by
// running Words' calculation code under Jest (scripts/bitsmixer/math-oracle.test.ts) and Python's
// fractions for what Words hasn't.
#include "bm_ops_gen.h"
#include "core/numeric_op.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
using namespace bineye::numeric;
namespace spec = bineye::bitsmixer::ops::math_bits_shift;

class ShiftMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        Num a = readInput(ctx.input(spec::inputs::a));
        if (a.kind != number::Kind::Integer)
            throw InputError(spec::errors::notInteger, {{"name", "a"}});
        static const ShiftOp ops[] = {ShiftOp::Left, ShiftOp::Right, ShiftOp::RightUnsigned,
                                      ShiftOp::RotateLeft, ShiftOp::RotateRight};
        writeOutput(ctx.out(spec::outputs::out), integerShift(ops[static_cast<size_t>(p.operation)],
                                                              a, static_cast<uint64_t>(p.amount)));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_bits_shift, ShiftMath)
