// Logic (task 133; ENGINE.md, "The Math ops"): AND, OR or XOR of two bools, so Filter's conditions
// combine (Contains error AND NOT Contains debug). The semantics are core/numeric.h's (the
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
namespace spec = bineye::bitsmixer::ops::math_logic_two;

class LogicMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        auto bit = [&](size_t i) {
            const Value& v = ctx.input(i);
            uint8_t b = 0;
            if (v.size()) v.read(0, 1, &b);
            return b != 0;
        };
        bool a = bit(spec::inputs::a), b = bit(spec::inputs::b);
        bool r = p.operation == spec::Operation::and_  ? (a && b)
                 : p.operation == spec::Operation::or_ ? (a || b)
                                                       : (a != b);
        ctx.out(spec::outputs::out).put(r ? 1 : 0);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_logic_two, LogicMath)
