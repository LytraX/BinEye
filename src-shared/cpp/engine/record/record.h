#pragma once
// The `record` value (bitsmixer-nodes.md 1.1, 1.5; ENGINE.md "Records"): a parsed tree whose
// leaves are byte ranges into its input, never copies. The value's bytes are laid out so the page
// can read any part of it through ordinary windows, with no request of its own:
//
//   [ the source: the input's bytes, shared with the input (no copy) ]
//   [ the items: 32 bytes each, every container's children side by side ]
//   [ the trailer: 64 bytes ]
//
// An item's offsets are offsets in the value itself, which are the source's, so a range found in
// a record is the same range in the value that was parsed (5.4: hex and text monitors outline it).
// The items are written as their containers close: a container's children are one run, in
// document order, and the root is the last item. The trailer is at size - 64.
//
// Item (little-endian):
//   0      kind (Kind)
//   1      flags (Flag)
//   2..7   offset: the value's first byte (a string's opening quote), 48 bits
//   8..13  length: the value's bytes (a string's quotes included), 48 bits
//   14..15 0
//   16..19 count: an array's items, an object's members (0 for a scalar)
//   20..23 first: the index of the first child (0 when there are none)
//   24..27 keyDelta: an object member's name starts keyDelta bytes before its value (0: no name)
//   28..31 keyLength: the name's bytes, its quotes included (0: an array's item, or the root)
//
// Trailer:
//   0..3   "BMR1"            4..5  the layout's version (1)    6..7  the format (1: JSON)
//   8..15  item count        16..23 the root's index           24..31 the items' offset (= the
//                                                                     source's length)
//   32..35 the deepest nesting  36..39 flags (bit 0: some object has a name twice)
//   40..63 0
#include "core/rope.h"

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bm::record {

enum class Kind : uint8_t {
    Null = 0,
    False = 1,
    True = 2,
    Number = 3,
    String = 4,
    Array = 5,
    Object = 6
};

enum Flag : uint8_t {
    // An object member whose name a later member of the same object has too: a name selector
    // finds the last (ENGINE.md, "Duplicate names")
    kDupShadowed = 1,
    kKeyEscapes = 2,     // the name has a backslash escape
    kValueEscapes = 4,   // the string has a backslash escape
    kInteger = 8,        // a number with no fraction and no exponent
    kLoneSurrogate = 16, // the string has a \u escape of a lone surrogate (decoded as U+FFFD)
    kKeyLoneSurrogate = 32,
    // A container with no bytes of its own (offset and length 0): a query's list of matches (task
    // 121). Its children are items of the source, each with its own bytes; Format writes its
    // brackets and commas
    kSynthetic = 64,
};

constexpr size_t kItemSize = 32;
constexpr size_t kTrailerSize = 64;
constexpr uint16_t kLayoutVersion = 1;
constexpr uint16_t kFormatJson = 1;
constexpr uint64_t kMax48 = (uint64_t{1} << 48) - 1;
// The deepest nesting anything walks (Parse JSON's Deepest nesting can't be set past it): the
// walks are recursive, and a value that isn't a real record mustn't run them out of stack
constexpr uint32_t kMaxWalkDepth = 4096;

struct Item {
    Kind kind = Kind::Null;
    uint8_t flags = 0;
    uint64_t offset = 0, length = 0;
    uint32_t count = 0, first = 0;
    uint32_t keyDelta = 0, keyLength = 0;

    bool container() const { return kind == Kind::Array || kind == Kind::Object; }
    bool hasKey() const { return keyLength > 0; }
    uint64_t keyOffset() const { return offset - keyDelta; }
};

struct Trailer {
    uint64_t itemCount = 0;
    uint64_t root = 0;
    uint64_t itemsOffset = 0; // = the source's length
    uint32_t maxDepth = 0;
    uint32_t flags = 0;
    uint16_t format = kFormatJson;
};

void encodeItem(const Item& it, uint8_t* out);
Item decodeItem(const uint8_t* p);
void encodeTrailer(const Trailer& t, uint8_t* out);
// False when the bytes aren't a record's trailer (another value wired into a record port)
bool decodeTrailer(const uint8_t* p, Trailer& t);

const char* kindName(Kind k);

// A record value, read through its rope: the trailer once, then items and source bytes on demand
class Reader {
public:
    explicit Reader(const Rope& rope);
    bool valid() const { return valid_; }
    const Trailer& trailer() const { return t_; }
    uint64_t itemCount() const { return t_.itemCount; }
    Item item(uint64_t index) const;
    Item root() const { return item(t_.root); }
    Item child(const Item& parent, uint64_t k) const { return item(uint64_t{parent.first} + k); }
    // Source bytes [offset, offset + n)
    std::string bytes(uint64_t offset, uint64_t n) const;
    // A member's name, unescaped (UTF-8; a lone surrogate is U+FFFD)
    std::string key(const Item& it) const;
    // A string's text, unescaped; its raw text for any other kind
    std::string text(const Item& it) const;
    // The item's raw bytes (a string's quotes included)
    std::string raw(const Item& it) const { return bytes(it.offset, it.length); }
    const Rope& rope() const { return rope_; }

private:
    // Reads [offset, offset + n) through the run of bytes read last (kept pinned), so walking
    // neighbouring items or names costs no rope lookup each
    void readAt(SpanPin& span, uint64_t offset, size_t n, uint8_t* dst) const;

    const Rope& rope_;
    Trailer t_;
    bool valid_ = false;
    mutable SpanPin items_, source_;
};

// A JSON string's raw content (between its quotes, already checked by the parser) unescaped into
// UTF-8; a lone surrogate becomes U+FFFD, or with `keepSurrogates` its own three bytes (WTF-8),
// so two names that differ only in their lone surrogates stay different
std::string unescape(std::string_view raw, bool keepSurrogates = false);
// The same over a quoted string ("..."): the quotes are dropped
std::string unescapeQuoted(std::string_view quoted, bool keepSurrogates = false);

// RFC 9535 2.7: a normalized path's name selector, ['...'] with its escapes
std::string normalizedName(std::string_view utf8Name);

// A JSON number's text (checked by the parser) as a number value (ENGINE.md, "The number value"):
// an integer exactly, up to 1024 bits; anything with a fraction or an exponent as binary64.
// False, with `why` (an error name of the pin ops) and its values, when it doesn't fit.
struct NumberResult {
    std::vector<uint8_t> value;
    std::string why;    // "" when it fits; else "integerTooWide" or "floatOverflow"
    std::string detail; // the bits the integer needs
};
NumberResult numberValue(std::string_view text);
// The integer or float of a number value, back as text (the tests and the page's preview)
std::string numberValueText(const std::vector<uint8_t>& value);

} // namespace bm::record
