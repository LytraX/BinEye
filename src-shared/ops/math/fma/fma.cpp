// Fused multiply-add (task 133; ENGINE.md, "The Math ops"): A × B + C rounded once, as a 64-bit
// float: exact where MUL then ADD rounds twice. The semantics are core/numeric.h's (the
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
namespace spec = bineye::bitsmixer::ops::math_arithmetic_fma;

class FmaMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        (void)p;
        Num a = readInput(ctx.input(spec::inputs::a)), b = readInput(ctx.input(spec::inputs::b)),
            c = readInput(ctx.input(spec::inputs::c));
        writeOutput(ctx.out(spec::outputs::out),
                    floatNum(fusedMultiplyAdd(toFloat(a), toFloat(b), toFloat(c))));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_arithmetic_fma, FmaMath)
