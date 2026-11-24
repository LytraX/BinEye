// Arithmetic (task 133; ENGINE.md, "The Math ops"): Adds, subtracts, multiplies, divides two
// numbers, gives the remainder, the smaller or the larger. The semantics are core/numeric.h's (the
// calculator's, OPERATION.md and FLOAT_OPERATION.md); the vectors are made by running Words'
// calculation code under Jest (scripts/bitsmixer/math-oracle.test.ts) and Python's fractions for
// what Words hasn't.
#include "bm_ops_gen.h"
#include "core/numeric_op.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
using namespace bineye::numeric;
namespace spec = bineye::bitsmixer::ops::math_arithmetic_two;

class ArithmeticMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        Num a = readInput(ctx.input(spec::inputs::a)), b = readInput(ctx.input(spec::inputs::b));
        ChunkSink& out = ctx.out(spec::outputs::out);
        auto op = p.operation;
        switch (kindsOf(a.kind, b.kind)) {
        case Kinds::NotYet:
            refuseNotYet();
            break;
        case Kinds::Integers: {
            static const IntOp ops[] = {IntOp::Add, IntOp::Sub, IntOp::Mul, IntOp::Div,
                                        IntOp::Mod, IntOp::Min, IntOp::Max};
            Num r;
            if (!integerOp(ops[static_cast<size_t>(op)], a, b, r))
                throw InputError(spec::errors::divideByZero);
            writeOutput(out, r);
            break;
        }
        case Kinds::Floats: {
            if (op == spec::Operation::mod)
                throw InputError(spec::errors::modFloat,
                                 {{"name", a.kind == number::Kind::Float ? "a" : "b"}});
            static const FloatOp ops[] = {FloatOp::Add, FloatOp::Sub, FloatOp::Mul, FloatOp::Div,
                                          FloatOp::Add, FloatOp::Min, FloatOp::Max};
            writeOutput(out,
                        floatNum(floatOp(ops[static_cast<size_t>(op)], toFloat(a), toFloat(b))));
            break;
        }
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_arithmetic_two, ArithmeticMath)
