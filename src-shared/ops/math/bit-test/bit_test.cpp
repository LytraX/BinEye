// Bit test (ENGINE.md, "The Math ops"): Whether one bit of an integer is set, or whether
// it has an odd count of set bits (parity): true or false, for Filter. The semantics are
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
namespace spec = bineye::bitsmixer::ops::math_bits_test;

class BitTestMath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        Num a = readInput(ctx.input(spec::inputs::a));
        if (a.kind != number::Kind::Integer)
            throw InputError(spec::errors::notInteger, {{"name", "a"}});
        bool yes;
        if (p.operation == spec::Operation::parity) {
            yes = parity(a);
        } else {
            if (a.widthChosen && static_cast<uint64_t>(p.bit) >= a.width)
                throw InputError(spec::errors::bitPastWidth, {{"bit", std::to_string(p.bit)},
                                                              {"width", std::to_string(a.width)}});
            yes = testBit(a, static_cast<uint64_t>(p.bit));
        }
        ctx.out(spec::outputs::out).put(yes ? 1 : 0);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_bits_test, BitTestMath)
