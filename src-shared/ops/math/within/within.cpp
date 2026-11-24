// Within (task 134; the Check monitor's ≈): |A − B| ≤ Tolerance, by the kind table
// (core/numeric.h):
// - two integers: the difference exactly (wide integers), compared exactly with the tolerance (an
//   integer, or a float: an integer and a float are compared exactly, as Compare does);
// - a float among A and B: both in binary64 (an integer converted by Words' ITOF), the difference
//   and its absolute value in binary64, then compared exactly with the tolerance. A NaN is within
//   nothing (false); ∞ − ∞ is a NaN, so two infinities are never within anything either.
// The tolerance is a text read by the one number reader (Range's way, so a typed 0.005 is the
// binary64 nearest it and a typed 2 an integer); a wired number arrives as its text. A negative
// one, or one that isn't finite, is the node's error. The vectors are made by
// scripts/bitsmixer/check-oracle.py (Python's fractions.Fraction for the exact cases, its floats
// for binary64).
#include "bm_ops_gen.h"
#include "core/number.h"
#include "core/numeric_op.h"
#include "engine/op.h"

#include <cmath>
#include <string>

namespace bineye::bitsmixer {
namespace {
using namespace bineye::numeric;
namespace spec = bineye::bitsmixer::ops::math_compare_within;

Num readTolerance(const std::string& text) {
    number::Options o;
    number::TextResult r = number::fromText(text, o);
    if (!r.why.empty())
        throw InputError(spec::errors::notNumber, {{"text", number::quoteForMessage(text)}});
    Num n;
    unsigned kind = 0;
    numeric::read(r.value.data(), r.value.size(), n, kind);
    std::string shown = number::text(r.value);
    if (n.kind == number::Kind::Float) {
        double d = asDouble(n.f);
        if (!std::isfinite(d)) throw InputError(spec::errors::notFinite, {{"value", shown}});
        if (d < 0) throw InputError(spec::errors::negative, {{"value", shown}});
    } else if (wide::isNegative(n.i)) {
        throw InputError(spec::errors::negative, {{"value", shown}});
    }
    return n;
}

class Within : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        Num a = readInput(ctx.input(spec::inputs::a)), b = readInput(ctx.input(spec::inputs::b));
        Kinds k = kindsOf(a.kind, b.kind);
        if (k == Kinds::NotYet) refuseNotYet();
        Num tol = readTolerance(p.tolerance);
        Num diff;
        if (k == Kinds::Integers) {
            diff.kind = number::Kind::Integer;
            diff.i = wide::absolute(wide::sub(a.i, b.i));
            diff.width = 1024;
            diff.isSigned = false;
        } else {
            uint64_t d = floatOp(FloatOp::Sub, toFloat(a), toFloat(b));
            diff = floatNum(floatUnary(FloatUnary::Absolute, d));
        }
        Order o = compare(diff, tol);
        bool yes = o == Order::Less || o == Order::Equal;
        ctx.out(spec::outputs::out).put(yes ? 1 : 0);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_compare_within, Within)
