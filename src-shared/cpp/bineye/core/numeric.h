#pragma once
// The Math ops' semantics (ENGINE.md, "The kind table", "The Math ops"): the calculator's
// (docs/en/architecture/sheets/calculator/nodes/OPERATION.md and FLOAT_OPERATION.md, sections 3
// and 4), on BitsMixer's number value, as own C++ code. Words' TypeScript is the oracle
// (src-app/features/tools/bitsmixer/oracle/math-oracle.test.ts).
//
// - Integers with a chosen width wrap at the widest data operand's width. Arithmetic is signed
//   when a chosen operand is signed. Bitwise logic zero-extends chosen patterns, uses the exact
//   value of adapted operands and gives an unsigned result at that width.
// - With no chosen width, the exact result gets the narrowest width that holds it, signed when
//   negative. Logic uses sign-extended two's complement and width-dependent operations refuse it.
// - Integer MIN and MAX compare by exact value and keep the selected operand's reading. Ties
//   select the first operand.
// - Floats: binary64, rounded to nearest, ties to even (FLOAT_OPERATION.md with format binary64
//   and that rounding). NaNs follow its rule, by hand so every platform agrees: a NaN input
//   propagates (the first signaling one in port order, else the first quiet one), made quiet; an
//   invalid operation with no NaN input gives the positive quiet NaN with no payload. FNEG and
//   FABS change the sign bit only.
// - The kind table (bitsmixer-lists.md 5.1b): an op picks its behaviour by its operands' kinds
//   through kindsOf(), never by branches of its own. An integer meeting a float is converted to
//   binary64 (exact up to 2^53, rounded past it) and the op is the float one; a decimal (kind 2)
//   is "not yet".
// - Compare by value: two integers by the integers they stand for (Words' compare), two floats by
//   IEEE's predicates, an integer and a float exactly (not through a conversion: 2^53 + 1 is above
//   the float 2^53), so Sort, Unique and Compare share one "=" (ENGINE.md).
#include "core/number.h"
#include "core/wide.h"

#include <cstdint>
#include <vector>

namespace bineye::numeric {

// A number value read for the ops
struct Num {
    number::Kind kind = number::Kind::Integer;
    wide::Int i;              // an integer: the integer it stands for (by its own sign)
    unsigned width = 8;       // an integer's width
    bool isSigned = false;    // an integer's reading
    bool widthChosen = false; // whether the width participates in wrapping
    uint64_t f = 0;           // a float's bits
};

// The number value read; "" when it can be, else engine.errors' numberKind or numberInvalid (the
// kind byte in `kind`)
const char* read(const uint8_t* p, size_t n, Num& out, unsigned& kind);
// The number value of an integer result at its stored width and reading
std::vector<uint8_t> integerValue(const wide::Int& v, unsigned width, bool isSigned,
                                  bool widthChosen = false);
std::vector<uint8_t> floatValue(uint64_t bits);
std::vector<uint8_t> write(const Num& n);

double asDouble(uint64_t bits);
uint64_t bitsOf(double d);
inline constexpr uint64_t kCanonicalNaN = 0x7FF8000000000000ull;
bool isNaN(uint64_t bits);

// ---- the kind table -----------------------------------------------------------------------------

// How an op with two operands computes: integers, floats (an integer among them converted), or
// not yet (a decimal)
enum class Kinds : uint8_t { Integers, Floats, NotYet };
Kinds kindsOf(number::Kind a, number::Kind b);
// An operand as binary64: a float's bits, an integer rounded once to nearest (Words' ITOF)
uint64_t toFloat(const Num& n);

// ---- integers -----------------------------------------------------------------------------------

// A value at its narrowest width, signed when negative. Throws when the width limit is exceeded.
Num exactInteger(const wide::Int& v);

enum class IntOp : uint8_t { Add, Sub, Mul, Div, Mod, Min, Max, And, Or, Xor };
// False for a division or a remainder by zero. A result beyond the width limit throws.
bool integerOp(IntOp op, const Num& a, const Num& b, Num& out);
enum class UnaryOp : uint8_t {
    Negate,
    Absolute,
    Not,
    Popcount,
    LeadingZeros,
    TrailingZeros,
    HighestBit
};
// False for the highest bit of zero (no bit is set). A result needing a chosen width or
// exceeding the width limit throws.
bool integerUnary(UnaryOp op, const Num& a, Num& out);
enum class ShiftOp : uint8_t { Left, Right, RightUnsigned, RotateLeft, RotateRight };
// With a chosen width, a shift by the width or more shifts everything out and a rotate uses
// the remainder. With an adapted width, shifts are exact and rotates require a chosen width.
Num integerShift(ShiftOp op, const Num& a, uint64_t amount);
enum class WidthOp : uint8_t { SignExtend, ZeroExtend, Truncate, Resize, AsSigned, AsUnsigned };
Num integerWidth(WidthOp op, const Num& a, unsigned target);
bool parity(const Num& a);
// The bit at `index` (0 the lowest). An adapted value extends its sign past the stored pattern.
bool testBit(const Num& a, uint64_t index);

// ---- floats (FLOAT_OPERATION.md, binary64, nearest) ---------------------------------------------

enum class FloatOp : uint8_t { Add, Sub, Mul, Div, Min, Max };
uint64_t floatOp(FloatOp op, uint64_t a, uint64_t b);
enum class FloatUnary : uint8_t { Negate, Absolute, Sqrt };
uint64_t floatUnary(FloatUnary op, uint64_t a);
uint64_t fusedMultiplyAdd(uint64_t a, uint64_t b, uint64_t c);
// FTOI: truncated toward zero into `width` bits, signed or not; NaN 0, past the range clamped
Num floatToInteger(uint64_t a, unsigned width, bool isSigned);

// ---- compare ------------------------------------------------------------------------------------

enum class Order : uint8_t { Less, Equal, Greater, Unordered };
// By value: integers exactly, floats by IEEE (−0 = +0; a NaN is unordered), an integer and a float
// exactly
Order compare(const Num& a, const Num& b);
// Sort's and Unique's total order: compare(), with every NaN equal to every other and after every
// other number
int sortOrder(const Num& a, const Num& b);

} // namespace bineye::numeric
