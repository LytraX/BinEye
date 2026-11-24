// Not (task 133; ENGINE.md, "The Math ops"): True for false and false for true.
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
namespace spec = bineye::bitsmixer::ops::math_logic_not;

class LogicNotMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        (void)p;
        const Value& v = ctx.input(spec::inputs::a);
        uint8_t b = 0;
        if (v.size()) v.read(0, 1, &b);
        ctx.out(spec::outputs::out).put(b ? 0 : 1);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_logic_not, LogicNotMath)
