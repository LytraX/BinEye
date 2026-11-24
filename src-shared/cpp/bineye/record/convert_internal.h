#pragma once
// What the conversions share (task 130; convert.h): the output buffer, a value's path for a
// refusal, and the checks every writer makes on a member.
#include "convert.h"

#include <string>
#include <string_view>

namespace bineye::record::convert {

// What the buffer holds before it goes to the sink
constexpr size_t kFlushAt = 64 * 1024;

// The code point at s[i] (UTF-8) and its length in `n`; a byte that doesn't start a sequence, or a
// sequence cut short, is U+FFFD, one byte long
uint32_t decodeAt(std::string_view s, size_t i, size_t& n);

// A path segment: a member's name ($['a']) or an item's index ([0]) of the child `k` of `parent`
std::string segment(const Reader& r, const Item& parent, uint64_t k);

// The checks on a member of a mapping that YAML and TOML make (Format JSON writes both names of a
// name twice, and refuses a complex one): its name a mapping or a sequence, a name a later member
// has too, a lone surrogate in its name. The name of the refusal, or nullptr
const char* memberRefusal(const Item& member);
// A string with a lone surrogate (JSON's `\ud800`, decoded as U+FFFD: neither YAML nor TOML holds
// one): "loneSurrogate", or nullptr
const char* valueRefusal(const Item& value);

// The bytes of a refused value, for its error's words (its first 40); a complex name's own
// (`complexKey`: the name's range, not its value's)
std::string refusedText(const Reader& r, const Item& it, bool key = false);

// A number that's infinite or not a number, by its written text (YAML's `.inf`, `-.Inf`, `.nan`;
// TOML's `inf`, `+inf`, `nan`; JSON5's `Infinity`, `-Infinity`, `NaN`): -1 for -inf, 1 for inf,
// 0 for nan
int nonFiniteSign(std::string_view raw);

} // namespace bineye::record::convert
