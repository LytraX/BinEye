#pragma once
// The text of a YAML or TOML scalar, read from its bytes in the record (task 124; ENGINE.md,
// "Records"): the parsers keep each scalar as the range it was written in, never a copy, and its
// style (record.h, `style`) says how it's read. The record's reader (Reader::text, key,
// numberText) and the parsers' checks share these; the page has its own (record.ts), held to the
// same vectors.
//
// The parsers have checked the bytes already, so these never fail: a byte they can't place is
// kept as it is.
#include <cstdint>
#include <string>
#include <string_view>

namespace bineye::record {

// UTF-8 of a code point (a surrogate or past U+10FFFF: U+FFFD)
void appendUtf8(std::string& out, uint32_t cp);
// A non-negative integer's digits in base 2, 8 or 16 (no prefix, no underscores) in decimal
std::string toDecimal(std::string_view digits, int base);

namespace yaml {

// A scalar's text (YAML 1.2.2 chapter 7 and 8). `raw` is the item's bytes: a plain scalar's own,
// a quoted one with its quotes, a block one from its indicator (`|`, `>`) to its last line.
// `indent` is a block scalar's content indentation (the item's `count`)
std::string scalarText(std::string_view raw, uint16_t style, uint32_t indent);

// What a plain scalar is under the core schema (10.3.2)
enum class Plain : uint8_t { Null, True, False, Int, Float, Infinite, NotANumber, String };
Plain resolve(std::string_view text);

// A number's text (an int or a float of the core schema) as JSON writes it: `0x1F` 31, `0o17` 15,
// `+12` 12, `.5` 0.5, `1.` 1.0, `007` 7. Empty for .inf and .nan, which JSON can't hold
std::string jsonNumber(std::string_view text);

} // namespace yaml

namespace toml {

// A string's text (TOML 1.0): `raw` is the string with its quotes; `style` record.h's (kSingle:
// a literal string, kDouble: a basic one, kLiteral: a multi-line literal one, kFolded: a
// multi-line basic one). A bare key (kPlain) is its own text
std::string stringText(std::string_view raw, uint16_t style);

// An integer's or a float's text as JSON writes it: `1_000` 1000, `0xDEAD_BEEF` 3735928559,
// `+1.5` 1.5. Empty for inf and nan
std::string jsonNumber(std::string_view raw);

} // namespace toml

namespace json5 {

// A JSON5 string's text (task 127; JSON5 1.0 5): `quoted` is the string with its quotes, single
// or double. Escapes: \' \" \\ \b \f \n \r \t \v, \0, \xHH, \uHHHH (a pair is one character; a
// lone surrogate U+FFFD, or with `keepSurrogates` its own three bytes, as unescape's), a line
// continuation (a backslash before LF, CR, CR LF, U+2028 or U+2029) nothing, and a backslash
// before any other character that character
std::string stringText(std::string_view quoted, bool keepSurrogates = false);
// A member's name: an identifier (style kPlain: its \uHHHH escapes read) or a string
std::string keyText(std::string_view raw, uint16_t style, bool keepSurrogates = false);
// A number as JSON writes it: `0x1F` 31 (exact, past 2^53 too), `+1` 1, `.5` 0.5, `5.` 5,
// `5.e3` 5e3. Empty for Infinity and NaN, which JSON can't hold
std::string jsonNumber(std::string_view raw);

} // namespace json5

// A comment's text (task 127): its range less its markers, as the comment table gives them
// (`head` bytes at its start, `tail` at its end)
std::string commentText(std::string_view raw, uint8_t head, uint8_t tail);

} // namespace bineye::record
