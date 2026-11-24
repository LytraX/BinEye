// Width and sign (task 133; ENGINE.md, "The Math ops"): Changes an integer's width or how its bits
// are read, as the calculator: SEXT extends by copies of the top bit (signed), ZEXT by zeros
// (unsigned), TRUNC keeps the low bits, RESIZE grows by the value's own sign and shrinks to the low
// bits; SIGNED and UNSIGNED read the same bits the other way (FF: −1 or 255). The semantics are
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
namespace spec = bineye::bitsmixer::ops::math_width_change;

class WidthMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        Num a = readInput(ctx.input(spec::inputs::a));
        if (a.kind != number::Kind::Integer)
            throw InputError(spec::errors::notInteger, {{"name", "a"}});
        static const WidthOp ops[] = {WidthOp::SignExtend, WidthOp::ZeroExtend,
                                      WidthOp::Truncate,   WidthOp::Resize,
                                      WidthOp::AsSigned,   WidthOp::AsUnsigned};
        unsigned target = 8u << static_cast<unsigned>(p.target);
        writeOutput(ctx.out(spec::outputs::out),
                    integerWidth(ops[static_cast<size_t>(p.operation)], a, target));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_width_change, WidthMath)
