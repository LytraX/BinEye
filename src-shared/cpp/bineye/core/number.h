#pragma once
// The number value and the one number reader (bitsmixer-lists.md 5.1a, 5.1b).
//
// The value (ENGINE.md, "The number value"): 4 bytes of head, then the value, little-endian.
// Byte 0 is its kind: 0 an integer, 1 a binary64 float, and 2 is reserved for a decimal, which
// nothing makes yet. Every reader goes through read() and refuses a kind it doesn't know
// (numberKind), never misreading it as a float or an integer.
//
// The reader: one text to one number, the same rules wherever a text becomes a number (Text to
// number, Query's Values as numbers):
// - optional white space around it; a sign; decimal digits, or 0x, 0o, 0b and their digits; a
//   fraction and an exponent for decimals. Nothing else: no currency signs, units or %;
// - the decimal mark is a dot or a comma, the group separator none, a comma, a dot, a space, an
//   apostrophe or an underscore, chosen, never guessed from a locale. A separator stands between
//   two digits of the integer part;
// - As: Auto (an integer when there's no fraction or exponent, at the narrowest width that holds
//   it; else a float), Integer (a value with a fractional part is refused, never rounded) or Float
//   (binary64, correctly rounded).
// The digits are kept as text until the kind is decided, so a decimal kind can read them exactly
// later (5.1b).
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::number {

enum class Kind : uint8_t { Integer = 0, Float = 1, Decimal = 2 };
inline constexpr unsigned kMaxWidth = 1024;
inline constexpr uint8_t kKnownKinds = 2; // 0 and 1; 2 (decimal) is reserved

inline constexpr uint8_t kSigned = 0x01;
inline constexpr uint8_t kWidthChosen = 0x02;
inline constexpr uint8_t kIntegerFlags = kSigned | kWidthChosen;

bool validIntegerHeader(const uint8_t* p, size_t n);

struct Value {
    Kind kind = Kind::Integer;
    bool negative = false; // an integer read signed (byte 1); below zero only when its top bit
                           // is set too (a signed value may be positive)
    bool widthChosen = false;
    unsigned width = 8;        // an integer's width in bits (8, 16, ... 1024); 64 for a float
    std::vector<uint8_t> bits; // an integer's two's complement, little-endian, width / 8 bytes
    double f = 0;              // a float's value
};

// Why a number value can't be read: "" when it can; "numberKind" (byte 0 isn't 0 or 1: a decimal
// or a kind of a later BitsMixer), "numberInvalid" (the head doesn't fit the bytes)
struct ReadResult {
    Value value;
    std::string why;
    unsigned kind = 0; // the kind byte, for numberKind's message
};
// Adapted integers are read at the narrowest width that fits, signed only when negative.
ReadResult read(const uint8_t* p, size_t n);
inline ReadResult read(const std::vector<uint8_t>& v) {
    return read(v.data(), v.size());
}

std::vector<uint8_t> writeFloat(double d);
// The same from the binary64's bits (a NaN's payload never passes through a double)
std::vector<uint8_t> writeFloatBits(uint64_t bits);
// An integer from its magnitude (little-endian bytes) and sign at the narrowest width that holds
// it; the bits it needs when that's more than 1024 (out empty)
unsigned writeInteger(std::vector<uint8_t> magnitude, bool negative, std::vector<uint8_t>& out);

// An integer value of a width (8, 16, ... 1024) from its two's complement, little-endian, width / 8
// bytes. The reading decodes the supplied pattern. An adapted integer is written at its narrowest
// width, signed only when negative. A chosen integer keeps the supplied width and reading.
std::vector<uint8_t> integerAt(const uint8_t* twos, unsigned width, bool isSigned,
                               bool widthChosen = false);

// binary32 <-> binary64 by their bits (Read number and Write number), the same on every
// platform: a NaN keeps its sign and its payload's top bits, by hand, never through the
// platform's conversion (WebAssembly's NaN payloads aren't specified).
// - to64: exact; a NaN's payload shifted up 29 bits, signaling or quiet as it was.
// - to32: rounded to nearest, ties to even (the C++ conversion of a finite value, IEEE's rule
//   everywhere); a NaN keeps its payload's top 23 bits, made quiet when they're all zero (so it
//   stays a NaN). `overflow` when a finite value rounds past binary32's largest (to ±∞)
uint64_t float32To64(uint32_t f);
uint32_t float64To32(uint64_t d, bool& overflow);

// An integer value (read by its own sign) rounded once to binary32 (`single`) or binary64, to
// nearest, ties to even, as IEEE bits; `overflow` when it rounds past the format's largest (the
// bits are then ±∞). Zero is +0. Words' ITOF at nearest
uint64_t integerToBinary(const Value& v, bool single, bool& overflow);

// A number value as text: the integer in decimal, the float shortest (floats.h, std::to_chars's
// text); "?" when it can't be read
std::string text(const std::vector<uint8_t>& value);

// ---- the reader ---------------------------------------------------------------------------------

enum class Mark : uint8_t { Dot, Comma };
enum class Group : uint8_t { None, Comma, Dot, Space, Apostrophe, Underscore };
enum class As : uint8_t { Auto, Integer, Float };

struct Options {
    Mark mark = Mark::Dot;
    Group group = Group::None;
    As as = As::Auto;
};

// The reader's answer: the number value, or why not. `why` is one of:
//   "sameMarks"  the decimal mark and the group separator are one character
//   "empty"      nothing but white space
//   "notNumber"  `found` at character `position` (1-based) isn't part of a number
//   "fraction"   As Integer, and the value has a fractional part
//   "tooWide"    an integer that needs `bits` bits, past 1024
//   "floatRange" past binary64's range
// and `values` holds the message's values (text, found, position, bits, mark).
struct TextResult {
    std::vector<uint8_t> value;
    std::string why;
    std::vector<std::pair<std::string, std::string>> values;
};
TextResult fromText(std::string_view text, const Options& o);

// A character as a message shows it: itself, or U+000A for a control character
std::string charText(uint32_t c);
// The text cut for a message: at most 40 characters, with "…" when cut
std::string quoteForMessage(std::string_view text);

} // namespace bineye::number
