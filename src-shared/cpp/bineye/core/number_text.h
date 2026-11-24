#pragma once
// A number written as text (task 133; ENGINE.md, "Number to text"): the one place a number's
// decimals and their rounding live (bitsmixer-lists.md 5.1b), so a decimal kind later writes
// through the same code.
//
// - Integers: base 10 exactly, a minus sign for a negative one; base 16, 2 or 8 as Words writes
//   them (printToBase): the pattern at the value's width, so -1 at 8 bits is FF; upper case.
// - Floats, base 10 only:
//   - Shortest: the shortest digits that read back to the same binary64, laid out as Python's
//     repr() lays them out (fixed from 1e-4 up to under 1e16, with ".0" for a whole number; else
//     d.ddde+XX); inf, -inf, nan;
//   - a fixed count of decimals, 0 to 20: the binary64's exact value rounded half to even, as
//     Python's format(x, '.Nf') does (-0.001 to 2 decimals is -0.00).
// - The decimal mark and the group separator are the reader's choices (bitsmixer-lists.md
//   5.1a); groups of three in the whole part, in base 10 only.
#include "core/number.h"

#include <string>

namespace bineye::number {

enum class Base : uint8_t { Decimal, Hex, Binary, Octal };

struct TextOptions {
    Base base = Base::Decimal;
    bool fixed = false;  // a fixed count of decimals (a float's), else the shortest
    unsigned places = 2; // 0 to 20
    Mark mark = Mark::Dot;
    Group group = Group::None;
    bool prefix = true; // 0x, 0b, 0o
};

// "" and `out` set, or why not: "sameMarks", "floatBase" (a float in base 16, 2 or 8)
std::string toText(const Value& v, const TextOptions& o, std::string& out);

// The group separator's character (UTF-8): a comma, a dot, a space, an apostrophe, an underscore
const char* groupText(Group g);

} // namespace bineye::number
