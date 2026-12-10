// The Math ops' semantics: numeric.h says what's here.
#include "core/numeric.h"
#include "core/errors.h"

#include <cmath>
#include <cstring>
#include <initializer_list>

namespace bineye::numeric {

namespace {

constexpr uint64_t kSign = 0x8000000000000000ull;
constexpr uint64_t kQuiet = 0x0008000000000000ull;

bool isSignaling(uint64_t b) {
    return isNaN(b) && !(b & kQuiet);
}

// FLOAT_OPERATION.md, "NaN, zeros and infinities": the first signaling NaN in port order, else the
// first quiet one, made quiet, its sign and payload kept
bool propagate(std::initializer_list<uint64_t> in, uint64_t& out) {
    for (uint64_t b : in) {
        if (isSignaling(b)) {
            out = b | kQuiet;
            return true;
        }
    }
    for (uint64_t b : in) {
        if (isNaN(b)) {
            out = b;
            return true;
        }
    }
    return false;
}

// A result computed by the platform: a NaN there is an invalid operation's (no NaN came in), so
// it's the canonical one whatever the platform made
uint64_t result(double r) {
    return std::isnan(r) ? kCanonicalNaN : bitsOf(r);
}

wide::Int patternOf(const Num& a) {
    return wide::wrap(a.i, a.width, false);
}

Num wrappedInteger(const wide::Int& v, unsigned width, bool isSigned) {
    Num n;
    n.widthChosen = true;
    n.width = width;
    n.isSigned = isSigned;
    n.i = wide::wrap(v, width, isSigned);
    return n;
}

wide::Int exactProduct(const wide::Int& a, const wide::Int& b) {
    unsigned aBits = wide::bitLength(wide::absolute(a));
    unsigned bBits = wide::bitLength(wide::absolute(b));
    // A nonzero product needs at least aBits + bBits - 1 magnitude bits.
    if (aBits && bBits && aBits + bBits > number::kMaxWidth + 1)
        throw InputError(engine_errors::integerResultTooWide);
    return wide::mul(a, b);
}

wide::Int maskOf(unsigned width) {
    return wide::sub(wide::shiftLeft(wide::fromU64(1), width), wide::fromU64(1));
}

// An integer and a float, exactly: the integer against the float's value
Order compareMixed(const wide::Int& i, uint64_t fb) {
    if (isNaN(fb)) return Order::Unordered;
    double d = asDouble(fb);
    if (std::isinf(d)) return d > 0 ? Order::Less : Order::Greater;
    wide::Int whole;
    if (wide::fromDouble(d, whole)) {
        int c = wide::compare(i, whole);
        return c < 0 ? Order::Less : c > 0 ? Order::Greater : Order::Equal;
    }
    // A fraction: |d| < 2^52, so its floor is an int64, and i <= floor(d) < d or i > d
    auto fl = static_cast<int64_t>(std::floor(d));
    return wide::compare(i, wide::fromI64(fl)) <= 0 ? Order::Less : Order::Greater;
}

Order flip(Order o) {
    return o == Order::Less ? Order::Greater : o == Order::Greater ? Order::Less : o;
}

} // namespace

Num exactInteger(const wide::Int& v) {
    Num n;
    n.width = wide::narrowest(v);
    if (!n.width) throw InputError(engine_errors::integerResultTooWide);
    n.isSigned = wide::isNegative(v);
    n.i = v;
    return n;
}

double asDouble(uint64_t bits) {
    double d;
    std::memcpy(&d, &bits, 8);
    return d;
}

uint64_t bitsOf(double d) {
    uint64_t b;
    std::memcpy(&b, &d, 8);
    return b;
}

bool isNaN(uint64_t b) {
    return (b & ~kSign) > 0x7FF0000000000000ull;
}

const char* read(const uint8_t* p, size_t n, Num& out, unsigned& kind) {
    number::ReadResult r = number::read(p, n);
    kind = r.kind;
    if (!r.why.empty()) return r.why == "numberKind" ? "numberKind" : "numberInvalid";
    out = Num{};
    out.kind = r.value.kind;
    if (r.value.kind == number::Kind::Float) {
        for (int k = 0; k < 8; ++k) out.f |= uint64_t{p[4 + k]} << (8 * k);
        out.width = 64;
        return "";
    }
    out.width = r.value.width;
    out.isSigned = r.value.negative;
    out.widthChosen = r.value.widthChosen;
    out.i = wide::fromPattern(r.value.bits.data(), out.width, out.isSigned);
    return "";
}

std::vector<uint8_t> integerValue(const wide::Int& v, unsigned width, bool isSigned,
                                  bool widthChosen) {
    uint8_t buf[wide::kBits / 8];
    wide::toPattern(v, width, buf);
    return number::integerAt(buf, width, isSigned, widthChosen);
}

std::vector<uint8_t> floatValue(uint64_t bits) {
    return number::writeFloatBits(bits);
}

std::vector<uint8_t> write(const Num& n) {
    return n.kind == number::Kind::Float ? floatValue(n.f)
                                         : integerValue(n.i, n.width, n.isSigned, n.widthChosen);
}

// ---- the kind table -----------------------------------------------------------------------------

Kinds kindsOf(number::Kind a, number::Kind b) {
    // Rows a, columns b: integer, float, decimal (bitsmixer-lists.md 5.1b: a decimal's rows are
    // "not yet"; a decimal meeting a float is open, as Python and C# refuse it)
    static constexpr Kinds table[3][3] = {
        {Kinds::Integers, Kinds::Floats, Kinds::NotYet},
        {Kinds::Floats, Kinds::Floats, Kinds::NotYet},
        {Kinds::NotYet, Kinds::NotYet, Kinds::NotYet},
    };
    auto ia = static_cast<unsigned>(a), ib = static_cast<unsigned>(b);
    if (ia > 2 || ib > 2) return Kinds::NotYet;
    return table[ia][ib];
}

uint64_t toFloat(const Num& n) {
    if (n.kind == number::Kind::Float) return n.f;
    bool overflow = false;
    return bitsOf(wide::toDouble(n.i, overflow));
}

// ---- integers -----------------------------------------------------------------------------------

bool integerOp(IntOp op, const Num& a, const Num& b, Num& out) {
    bool chosen = a.widthChosen || b.widthChosen;
    unsigned width = a.width > b.width ? a.width : b.width;
    bool isSigned = (a.widthChosen && a.isSigned) || (b.widthChosen && b.isSigned);
    wide::Int result;
    switch (op) {
    case IntOp::Add:
        result = wide::add(a.i, b.i);
        break;
    case IntOp::Sub:
        result = wide::sub(a.i, b.i);
        break;
    case IntOp::Mul:
        result = chosen ? wide::mul(a.i, b.i) : exactProduct(a.i, b.i);
        break;
    case IntOp::Div:
    case IntOp::Mod: {
        wide::Int q, r;
        if (!wide::divide(a.i, b.i, q, r)) return false;
        result = op == IntOp::Div ? q : r;
        break;
    }
    case IntOp::Min:
    case IntOp::Max: {
        int c = wide::compare(a.i, b.i);
        bool first = op == IntOp::Min ? c <= 0 : c >= 0;
        result = first ? a.i : b.i;
        break;
    }
    case IntOp::And:
    case IntOp::Or:
    case IntOp::Xor: {
        // A chosen operand supplies its pattern. An adapted operand supplies its exact
        // two's complement, whose low bits are the pattern at the result width.
        wide::Int pa = a.widthChosen ? patternOf(a) : a.i;
        wide::Int pb = b.widthChosen ? patternOf(b) : b.i;
        result = op == IntOp::And  ? wide::bitAnd(pa, pb)
                 : op == IntOp::Or ? wide::bitOr(pa, pb)
                                   : wide::bitXor(pa, pb);
        isSigned = false;
        break;
    }
    }
    out = chosen ? wrappedInteger(result, width, isSigned) : exactInteger(result);
    return true;
}

bool integerUnary(UnaryOp op, const Num& a, Num& out) {
    wide::Int p = a.widthChosen ? patternOf(a) : a.i;
    wide::Int result;
    bool isSigned = false;
    switch (op) {
    case UnaryOp::Negate:
        result = wide::negate(a.i);
        isSigned = a.isSigned;
        break;
    case UnaryOp::Absolute:
        result = wide::absolute(a.i);
        isSigned = a.isSigned;
        break;
    case UnaryOp::Not:
        result = wide::bitNot(p);
        break;
    case UnaryOp::Popcount:
        if (!a.widthChosen && wide::isNegative(p))
            throw InputError(engine_errors::chooseIntegerWidth);
        result = wide::fromU64(wide::popcount(p));
        break;
    case UnaryOp::LeadingZeros:
        if (!a.widthChosen) throw InputError(engine_errors::chooseIntegerWidth);
        result = wide::fromU64(a.width - wide::bitLength(p));
        break;
    case UnaryOp::TrailingZeros: {
        unsigned n = 0;
        if (wide::isZero(p)) {
            if (!a.widthChosen) throw InputError(engine_errors::chooseIntegerWidth);
            n = a.width;
        } else {
            while (!wide::bit(p, n)) ++n;
        }
        result = wide::fromU64(n);
        break;
    }
    case UnaryOp::HighestBit:
        if (wide::isZero(p)) return false;
        result = wide::fromU64(wide::bitLength(wide::absolute(p)) - 1);
        break;
    }
    out = a.widthChosen ? wrappedInteger(result, a.width, isSigned) : exactInteger(result);
    return true;
}

Num integerShift(ShiftOp op, const Num& a, uint64_t amount) {
    if (!a.widthChosen) {
        bool negative = wide::isNegative(a.i);
        if (op == ShiftOp::RotateLeft || op == ShiftOp::RotateRight ||
            (op == ShiftOp::RightUnsigned && negative))
            throw InputError(engine_errors::chooseIntegerWidth);
        if (op == ShiftOp::Left) {
            unsigned bits = wide::bitLength(wide::absolute(a.i));
            if (bits == 0) return exactInteger(wide::Int{});
            if (amount > number::kMaxWidth - bits)
                throw InputError(engine_errors::integerResultTooWide);
            return exactInteger(wide::shiftLeft(a.i, static_cast<unsigned>(amount)));
        }
        return exactInteger(wide::shiftRightArithmetic(
            a.i, static_cast<unsigned>(amount < wide::kBits ? amount : wide::kBits - 1)));
    }
    wide::Int p = patternOf(a);
    unsigned w = a.width;
    wide::Int mask = maskOf(w);
    if (op == ShiftOp::RotateLeft || op == ShiftOp::RotateRight) {
        auto k = static_cast<unsigned>(amount % w);
        if (k == 0) return wrappedInteger(p, w, false);
        unsigned l = op == ShiftOp::RotateLeft ? k : w - k;
        wide::Int r = wide::bitOr(wide::shiftLeft(p, l), wide::shiftRight(p, w - l));
        return wrappedInteger(wide::bitAnd(r, mask), w, false);
    }
    unsigned used = amount > w ? w : static_cast<unsigned>(amount);
    bool negative = op == ShiftOp::Right && a.isSigned && wide::bit(p, w - 1);
    bool keepsSign = op != ShiftOp::RightUnsigned && a.isSigned;
    if (used >= w) return wrappedInteger(negative ? mask : wide::Int{}, w, keepsSign);
    switch (op) {
    case ShiftOp::Left:
        return wrappedInteger(wide::bitAnd(wide::shiftLeft(p, used), mask), w, keepsSign);
    case ShiftOp::RightUnsigned:
        return wrappedInteger(wide::shiftRight(p, used), w, false);
    default: {
        wide::Int r = wide::shiftRight(p, used);
        if (negative) r = wide::bitOr(r, wide::bitXor(mask, wide::shiftRight(mask, used)));
        return wrappedInteger(r, w, keepsSign);
    }
    }
}

Num integerWidth(WidthOp op, const Num& a, unsigned target) {
    if (!a.widthChosen) {
        bool isSigned = op == WidthOp::SignExtend || op == WidthOp::AsSigned ||
                        ((op == WidthOp::Resize || op == WidthOp::Truncate) && a.isSigned);
        if ((op == WidthOp::SignExtend || op == WidthOp::ZeroExtend || op == WidthOp::Resize) &&
            !wide::fits(a.i, target, isSigned))
            throw InputError(engine_errors::integerWidthRange,
                             {{"value", wide::toDecimal(a.i)},
                              {"bits", std::to_string(target)},
                              {"reading", isSigned ? "signed" : "unsigned"}});
        return wrappedInteger(a.i, target, isSigned);
    }
    wide::Int p = patternOf(a);
    switch (op) {
    case WidthOp::SignExtend:
        // The top bit is the sign whatever A's reading
        return wrappedInteger(wide::wrap(p, a.width, true), target, true);
    case WidthOp::ZeroExtend:
        return wrappedInteger(p, target, false);
    case WidthOp::Truncate:
        return wrappedInteger(p, target, a.isSigned);
    case WidthOp::Resize:
        return wrappedInteger(a.i, target, a.isSigned);
    case WidthOp::AsSigned:
        return wrappedInteger(p, a.width, true);
    case WidthOp::AsUnsigned:
        return wrappedInteger(p, a.width, false);
    }
    return a;
}

bool parity(const Num& a) {
    if (!a.widthChosen && wide::isNegative(a.i))
        throw InputError(engine_errors::chooseIntegerWidth);
    return (wide::popcount(a.widthChosen ? patternOf(a) : a.i) & 1) != 0;
}

bool testBit(const Num& a, uint64_t index) {
    if (index >= a.width) return !a.widthChosen && wide::isNegative(a.i);
    return wide::bit(a.i, static_cast<unsigned>(index));
}

// ---- floats -------------------------------------------------------------------------------------

uint64_t floatOp(FloatOp op, uint64_t a, uint64_t b) {
    uint64_t nan;
    if (propagate({a, b}, nan)) return nan;
    double x = asDouble(a), y = asDouble(b);
    switch (op) {
    case FloatOp::Add:
        return result(x + y);
    case FloatOp::Sub:
        return result(x - y);
    case FloatOp::Mul:
        return result(x * y);
    case FloatOp::Div:
        return result(x / y);
    case FloatOp::Min:
    case FloatOp::Max: {
        // IEEE 754-2019 minimum and maximum: -0 below +0
        if (x == 0 && y == 0) {
            bool neg = op == FloatOp::Min ? ((a | b) & kSign) != 0 : ((a & b) & kSign) != 0;
            return neg ? kSign : 0;
        }
        if (op == FloatOp::Min) return x <= y ? a : b;
        return x >= y ? a : b;
    }
    }
    return kCanonicalNaN;
}

uint64_t floatUnary(FloatUnary op, uint64_t a) {
    switch (op) {
    case FloatUnary::Negate:
        return a ^ kSign;
    case FloatUnary::Absolute:
        return a & ~kSign;
    case FloatUnary::Sqrt: {
        uint64_t nan;
        if (propagate({a}, nan)) return nan;
        return result(std::sqrt(asDouble(a)));
    }
    }
    return kCanonicalNaN;
}

uint64_t fusedMultiplyAdd(uint64_t a, uint64_t b, uint64_t c) {
    uint64_t nan;
    if (propagate({a, b, c}, nan)) return nan;
    return result(std::fma(asDouble(a), asDouble(b), asDouble(c)));
}

Num floatToInteger(uint64_t a, unsigned width, bool isSigned) {
    wide::Int lo =
        isSigned ? wide::negate(wide::shiftLeft(wide::fromU64(1), width - 1)) : wide::Int{};
    wide::Int hi = wide::sub(wide::shiftLeft(wide::fromU64(1), isSigned ? width - 1 : width),
                             wide::fromU64(1));
    if (isNaN(a)) return wrappedInteger(wide::Int{}, width, isSigned);
    double d = asDouble(a);
    if (std::isinf(d)) return wrappedInteger(d > 0 ? hi : lo, width, isSigned);
    wide::Int v;
    wide::fromDouble(std::trunc(d), v);
    if (wide::compare(v, hi) > 0) v = hi;
    if (wide::compare(v, lo) < 0) v = lo;
    return wrappedInteger(v, width, isSigned);
}

// ---- compare ------------------------------------------------------------------------------------

Order compare(const Num& a, const Num& b) {
    bool fa = a.kind == number::Kind::Float, fb = b.kind == number::Kind::Float;
    if (!fa && !fb) {
        int c = wide::compare(a.i, b.i);
        return c < 0 ? Order::Less : c > 0 ? Order::Greater : Order::Equal;
    }
    if (fa && fb) {
        if (isNaN(a.f) || isNaN(b.f)) return Order::Unordered;
        double x = asDouble(a.f), y = asDouble(b.f);
        return x < y ? Order::Less : x > y ? Order::Greater : Order::Equal;
    }
    return fa ? flip(compareMixed(b.i, a.f)) : compareMixed(a.i, b.f);
}

int sortOrder(const Num& a, const Num& b) {
    bool na = a.kind == number::Kind::Float && isNaN(a.f);
    bool nb = b.kind == number::Kind::Float && isNaN(b.f);
    if (na || nb) return na == nb ? 0 : na ? 1 : -1;
    Order o = compare(a, b);
    return o == Order::Less ? -1 : o == Order::Greater ? 1 : 0;
}

} // namespace bineye::numeric
