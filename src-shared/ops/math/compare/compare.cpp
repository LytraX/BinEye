// Compare (task 133; ENGINE.md, "The Math ops"): Compares two numbers by value: true or false, for
// Filter. The semantics are core/numeric.h's (the calculator's, OPERATION.md and
// FLOAT_OPERATION.md); the vectors are made by running Words' calculation code under Jest
// (scripts/bitsmixer/math-oracle.test.ts) and Python's fractions for what Words hasn't.
#include "bm_ops_gen.h"
#include "core/numeric_op.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
using namespace bineye::numeric;
namespace spec = bineye::bitsmixer::ops::math_compare_compare;

class CompareMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        Num a = readInput(ctx.input(spec::inputs::a)), b = readInput(ctx.input(spec::inputs::b));
        if (kindsOf(a.kind, b.kind) == Kinds::NotYet) refuseNotYet();
        Order o = compare(a, b);
        bool yes = false;
        switch (p.operation) {
        case spec::Operation::eq:
            yes = o == Order::Equal;
            break;
        case spec::Operation::ne:
            yes = o != Order::Equal;
            break;
        case spec::Operation::lt:
            yes = o == Order::Less;
            break;
        case spec::Operation::le:
            yes = o == Order::Less || o == Order::Equal;
            break;
        case spec::Operation::gt:
            yes = o == Order::Greater;
            break;
        case spec::Operation::ge:
            yes = o == Order::Greater || o == Order::Equal;
            break;
        }
        ctx.out(spec::outputs::out).put(yes ? 1 : 0);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_compare_compare, CompareMath)
