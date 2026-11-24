// Bitwise (task 133; ENGINE.md, "The Math ops"): AND, OR or XOR of two integers' bits, at the
// widest input's width; a narrower input is widened by zeros, and the result is unsigned, as the
// calculator's gates. The semantics are core/numeric.h's (the calculator's, OPERATION.md and
// FLOAT_OPERATION.md); the vectors are made by running Words' calculation code under Jest
// (scripts/bitsmixer/math-oracle.test.ts) and Python's fractions for what Words hasn't.
#include "bm_ops_gen.h"
#include "core/numeric_op.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
using namespace bineye::numeric;
namespace spec = bineye::bitsmixer::ops::math_bits_bitwise;

class BitwiseMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        Num a = readInput(ctx.input(spec::inputs::a)), b = readInput(ctx.input(spec::inputs::b));
        if (a.kind != number::Kind::Integer)
            throw InputError(spec::errors::notInteger, {{"name", "a"}});
        if (b.kind != number::Kind::Integer)
            throw InputError(spec::errors::notInteger, {{"name", "b"}});
        static const IntOp ops[] = {IntOp::And, IntOp::Or, IntOp::Xor};
        Num r;
        integerOp(ops[static_cast<size_t>(p.operation)], a, b, r);
        writeOutput(ctx.out(spec::outputs::out), r);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_bits_bitwise, BitwiseMath)
