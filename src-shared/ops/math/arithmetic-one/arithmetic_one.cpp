// Negate, absolute, root (task 133; ENGINE.md, "The Math ops"): −A, |A| or √A.
// The semantics are core/numeric.h's (the calculator's, OPERATION.md and FLOAT_OPERATION.md); the
// vectors are made by running Words' calculation code under Jest
// (scripts/bitsmixer/math-oracle.test.ts) and Python's fractions for what Words hasn't.
#include "bm_ops_gen.h"
#include "core/numeric_op.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
using namespace bineye::numeric;
namespace spec = bineye::bitsmixer::ops::math_arithmetic_one;

class ArithmeticOneMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        Num a = readInput(ctx.input(spec::inputs::a));
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (p.operation == spec::Operation::sqrt) {
            writeOutput(out, floatNum(floatUnary(FloatUnary::Sqrt, toFloat(a))));
            return;
        }
        if (a.kind == number::Kind::Float) {
            auto op =
                p.operation == spec::Operation::negate ? FloatUnary::Negate : FloatUnary::Absolute;
            writeOutput(out, floatNum(floatUnary(op, a.f)));
            return;
        }
        Num r;
        integerUnary(p.operation == spec::Operation::negate ? UnaryOp::Negate : UnaryOp::Absolute,
                     a, r);
        writeOutput(out, r);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_arithmetic_one, ArithmeticOneMath)
