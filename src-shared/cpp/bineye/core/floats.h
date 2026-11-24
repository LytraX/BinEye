#pragma once
// Doubles as text and back (task 137 fix 1; ENGINE.md, "Floats"): the same text as C++'s
// std::to_chars and std::from_chars, without them. Apple's libc++ has those two in the OS's own
// libc++.dylib, and the headers refuse them below macOS 13.3 (to_chars) and 26.0 (from_chars), so
// the app couldn't build at its deployment target (12.0). Every double the engine writes or reads
// as text goes through here; nothing else calls std::to_chars or std::from_chars on a float (CI's
// checks-cpp greps for it).
//
// - Parsing: fast_float (vcpkg's fast-float; Apache-2.0, BSL-1.0 or MIT), the algorithm LLVM's
//   libc++ and GCC's libstdc++ use inside their from_chars.
// - The shortest digits: Dragonbox, as {fmt} ships it (vcpkg's fmt, MIT), laid out here as
//   std::to_chars lays them out.
#include <charconv>
#include <string>

namespace bineye::floats {

// As std::from_chars(first, last, d) on a double (std::chars_format::general): an optional -,
// digits with an optional point and exponent, or inf, infinity, nan, nan(chars) in any case; no
// +, no white space, no hex. The longest such prefix; `ptr` past it. Out of binary64's range
// (rounded to an infinity, or to zero from a non-zero value) is result_out_of_range, with `d`
// left as it was (the standard's words; MSVC's from_chars writes the infinity or the zero
// there, so every caller sets its own value on that error); nothing to read is
// invalid_argument.
std::from_chars_result parse(const char* first, const char* last, double& d);

// As std::to_chars(first, last, d): the shortest digits that read back as `d`, fixed or
// scientific, whichever is shorter (fixed on a tie): 0.0001, 1e-05, 123456, 1e+16, -0, inf, -inf,
// nan, -nan. `last - first` must be at least 32.
char* shortest(char* first, char* last, double d);
std::string shortest(double d);

// As std::to_chars(first, last, d, std::chars_format::scientific): the shortest digits in
// scientific notation, an exponent of at least two digits: 1e+00, 1.5e-07, -2.2250738585072014e-308
char* scientific(char* first, char* last, double d);
std::string scientific(double d);

} // namespace bineye::floats
