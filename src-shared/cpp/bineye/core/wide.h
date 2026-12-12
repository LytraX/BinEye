#pragma once
// Wide integers (ENGINE.md, "The wide integers"): own code, fixed-width words, no
// dependency. A number value holds an integer of up to 1024 bits (ENGINE.md, "The number value");
// the Math ops, Range, Sort and Number to text compute on them here.
//
// An Int is an exact signed integer in two's complement over kBits (1152) bits, in 32-bit limbs,
// little-endian. Every value a number holds (at most 1024 bits, signed or not) and every exact
// intermediate the ops need (a sum or a difference of two, a quotient, Range's from + i * step
// with i below 2^24) fits. Products are exact modulo 2^kBits. Exact multiplications and left
// shifts check the operand bit lengths first, so a result past the number's width limit can
// never wrap into range.
#include <array>
#include <cstdint>
#include <string>
#include <vector>

namespace bineye::wide {

inline constexpr unsigned kBits = 1152;
inline constexpr unsigned kLimbs = kBits / 32;

struct Int {
    std::array<uint32_t, kLimbs> w{};
};

Int fromU64(uint64_t v);
Int fromI64(int64_t v);
// The integer a pattern stands for: `width` bits, little-endian bytes (width / 8 of them), read
// by its own sign when `isSigned` (Words' operandValue)
Int fromPattern(const uint8_t* le, unsigned width, bool isSigned);
// The low `width` bits of v (two's complement), little-endian, width / 8 bytes (width a multiple
// of 8, at most 1024)
void toPattern(const Int& v, unsigned width, uint8_t* le);
// v wrapped to `width` bits and read back by `isSigned` (Words' readPattern(wrap(v)))
Int wrap(const Int& v, unsigned width, bool isSigned);

bool isNegative(const Int& v);
bool isZero(const Int& v);
int compare(const Int& a, const Int& b); // -1, 0, 1, as signed integers
Int add(const Int& a, const Int& b);
Int sub(const Int& a, const Int& b);
Int mul(const Int& a, const Int& b); // modulo 2^kBits
Int negate(const Int& a);
Int absolute(const Int& a);
// a / b truncated toward zero and its remainder, which has a's sign (C's and BigInt's); false when
// b is zero
bool divide(const Int& a, const Int& b, Int& q, Int& r);
Int bitAnd(const Int& a, const Int& b);
Int bitOr(const Int& a, const Int& b);
Int bitXor(const Int& a, const Int& b);
Int bitNot(const Int& a);
Int shiftLeft(const Int& a, unsigned n);            // n < kBits
Int shiftRight(const Int& a, unsigned n);           // logical, over kBits; n < kBits
Int shiftRightArithmetic(const Int& a, unsigned n); // sign-extended; n < kBits
bool bit(const Int& a, unsigned i);
// Bits of a non-negative value (0 for zero)
unsigned bitLength(const Int& a);
unsigned popcount(const Int& a);
// Whether v fits `width` bits read by `isSigned`
bool fits(const Int& v, unsigned width, bool isSigned);
// The narrowest width of 8, 16, ... 1024 that holds v, as the reader writes integers (a negative
// is signed); 0 when none does
unsigned narrowest(const Int& v);

// In decimal, with a minus sign
std::string toDecimal(const Int& v);
// In base 2, 8 or 16, upper case, no prefix (of a non-negative value)
std::string toBase(const Int& v, unsigned base);

// Rounded once to binary64, to nearest, ties to even (+0 for zero); `overflow` when past the
// largest (then ±∞). Words' ITOF at nearest
double toDouble(const Int& v, bool& overflow);
// A finite double with no fractional part, exactly; false for a fraction, NaN or ±∞
bool fromDouble(double d, Int& out);

} // namespace bineye::wide
