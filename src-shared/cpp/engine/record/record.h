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
//   14..15 style (Style): how the format wrote the value and its name; 0 in JSON
//   16..19 count: an array's items, an object's members (0 for a scalar; a YAML block scalar's
//          indentation, task 124)
//   20..23 first: the index of the first child (0 when there are none); an alias's anchor
//   24..27 keyDelta: an object member's name starts keyDelta bytes before its value (0: no name)
//   28..31 keyLength: the name's bytes, its quotes included (0: an array's item, or the root)
//
// Trailer:
//   0..3   "BMR1"            4..5  the layout's version        6..7  the format (1 JSON, 2 YAML,
//                                                                     3 TOML, 4 XML)
//   8..15  item count        16..23 the root's index           24..31 the items' offset (= the
//                                                                     source's length)
//   32..35 the deepest nesting  36..39 flags (kTrailerDup, kTrailerAliases, kTrailerUtf16*)
//   40..43 the documents in the input (YAML; 0 in the others)
//   44..63 XML (task 125): the encoding its declaration names when the bytes were read as UTF-8
//          all the same (byte 44 the name's length, 45..63 its first 19 bytes); 0 in the others
//
// The layout's version (task 124): 1 for JSON, whose records are as they were; 2 for YAML and
// TOML, whose items an older reader would misread (a string's text isn't JSON's, an alias isn't a
// kind it knows), so it refuses them as not a record.
//
// XML (task 125) is format 4, with the same version 2: a reader from before it refuses a format it
// doesn't know before it reads an item, so it can't misread one. XML's data model isn't JSON's, so
// it has kinds of its own (Element .. Document, below), and three of an item's fields mean other
// things for them:
//   - an element: bytes 24..27 are its attributes' count (its first children: the attributes,
//     then its content in document order), 28..31 its name's length; the name is at offset + 1;
//   - a processing instruction: 28..31 its target's length, at offset + 2;
//   - the doctype: 24..27 how far after offset its name starts, 28..31 the name's length;
//   - an attribute is a member as in JSON: its value with its quotes, its name keyDelta before it.
// Reader::rawItem gives these as Item::attrs and Item::keyAhead.
//
// JSON's dialects and the comments (task 127):
//   - a JSON record's trailer bytes 40..43 are its dialect (0 JSON, 1 JSONC, 2 JSON5). JSONC's
//     items are JSON's; JSON5's strings and names have a style (kSingle, kDouble; a name kPlain is
//     an identifier) and its numbers their own text, so a JSON5 record is version 2, as YAML's;
//   - the comment table: after the items, before the trailer, 16 bytes a comment, in file order
//     (Comment below), its count in trailer bytes 48..55. JSONC, JSON5, YAML and TOML have one when
//     the file has comments; XML has its comment nodes instead;
//   - a Comments output (each parser's second port) is a record whose root is a synthetic array of
//     the comments as strings: in JSON, YAML and TOML a string styled kComment (its text the
//     comment's less its markers), in XML a Comment node. kTrailerComments says a record may hold
//     such strings;
//   - layout version 3: a record with a comment table, or with comment strings. An older reader
//     refuses it, so it can't misread either (its items fill the room to the trailer, and a table
//     there would be read as items). Every other record keeps its version.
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
    Object = 6,
    // A YAML alias (`*name`, task 124): its bytes are the alias, `first` is its anchor's item,
    // which comes before it. The reader gives the anchor's item in its place (Reader::item), so a
    // walk never sees this kind; Reader::rawItem does
    Alias = 7,
    // XML's nodes (task 125), in XML records only. An element is a container: its attributes,
    // then its content; the document is the root, with the prolog's comments and processing
    // instructions, the doctype, the root element and what follows it. Bytes: an element from its
    // `<` to its end tag's `>`; an attribute's value with its quotes; a text's characters as
    // written (references undecoded); a CDATA section, a comment, a processing instruction and the
    // doctype with their markup
    Element = 8,
    Attribute = 9,
    Text = 10,
    CData = 11,
    Comment = 12,
    PI = 13,
    Doctype = 14,
    Document = 15,
};
constexpr uint8_t kLastKind = 15;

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

// An item's style (bytes 14..15, task 124): how YAML or TOML wrote it, which says how its text is
// read from its bytes. 0 in JSON.
namespace style {
// Bits 0..2: the value's scalar style, bits 3..5 the name's (the same codes)
constexpr uint16_t kPlain = 0;   // YAML plain; TOML bare (a number, a bool, a date-time, a key)
constexpr uint16_t kSingle = 1;  // YAML 'single-quoted'; TOML 'literal'
constexpr uint16_t kDouble = 2;  // YAML "double-quoted"; TOML "basic"
constexpr uint16_t kLiteral = 3; // YAML | literal block; TOML '''multi-line literal'''
constexpr uint16_t kFolded = 4;  // YAML > folded block; TOML """multi-line basic"""
// A name only: YAML's empty (null) name (`: v`, `? `), whose text is "" (a name needs a byte, so
// its range is one byte of its value's place)
constexpr uint16_t kEmptyKey = 5;
constexpr uint16_t kValueMask = 7;
constexpr int kKeyShift = 3;
constexpr uint16_t kKeyMask = 7 << kKeyShift;
// Bits 6..8: a TOML date-time's kind (a string flagged as a date-time)
constexpr int kDateShift = 6;
constexpr uint16_t kDateMask = 7 << kDateShift;
constexpr uint16_t kOffsetDateTime = 1, kLocalDateTime = 2, kLocalDate = 3, kLocalTime = 4;
constexpr uint16_t kTagged = 1 << 9;    // a YAML tag that isn't one of the standard ones, kept
constexpr uint16_t kAnchored = 1 << 10; // a YAML anchor (`&name`) before the value
// The member's name is a YAML mapping or sequence (`? [a, b]`): its bytes are the name's range,
// and no name selector finds it
constexpr uint16_t kComplexKey = 1 << 11;
constexpr uint16_t kNonFinite = 1 << 12; // a number that's infinite or not a number (.inf, nan)
// A YAML block scalar's `count` is its content's indentation
inline uint16_t value(uint16_t s) {
    return s & kValueMask;
}
inline uint16_t key(uint16_t s) {
    return static_cast<uint16_t>((s & kKeyMask) >> kKeyShift);
}
inline uint16_t date(uint16_t s) {
    return static_cast<uint16_t>((s & kDateMask) >> kDateShift);
}
// XML's (task 125): the style bits mean these in an XML record
constexpr uint16_t kXmlSpace = 1; // a text of white space only (between elements, mostly)
constexpr uint16_t kXmlDefaulted =
    2;                             // an attribute the DTD's ATTLIST supplied: its bytes are there
constexpr uint16_t kXmlTokens = 4; // an attribute the DTD declares as not CDATA: spaces collapsed
constexpr uint16_t kXmlNsDecl = 8; // xmlns or xmlns:p: a namespace declaration, not an attribute
                                   // to XPath
// A text that runs over CDATA sections (a query's text node: XPath's text node is every adjacent
// text and CDATA section as one)
constexpr uint16_t kXmlMixed = 16;
// An attribute the DTD declares as ID (XPath's id() finds its element)
constexpr uint16_t kXmlId = 32;
// A comment, in a Comments output (task 127): a string whose text is its range less its markers;
// bits 14..15 its kind (CommentKind, less one: 0 `//`, 1 `/* */`, 2 `#`)
constexpr uint16_t kComment = 1 << 13;
constexpr int kCommentShift = 14;
constexpr uint16_t kCommentMask = 3 << kCommentShift;
} // namespace style

// A comment's kind (task 127): the comment table's byte 12
enum CommentKind : uint8_t {
    kCommentLine = 1,  // `// ...` (JSONC, JSON5)
    kCommentBlock = 2, // `/* ... */` (JSONC, JSON5)
    kCommentHash = 3,  // `# ...` (YAML, TOML)
    kCommentXml = 4,   // `<!-- ... -->` (XML: its Comments output only)
};
// The markers' bytes at a comment's start and end (UTF-8)
inline uint8_t commentHead(uint8_t kind) {
    return kind == kCommentHash ? 1 : kind == kCommentXml ? 4 : 2;
}
inline uint8_t commentTail(uint8_t kind) {
    return kind == kCommentBlock ? 2 : kind == kCommentXml ? 3 : 0;
}

// A comment table's entry (task 127), 16 bytes:
//   0..5   offset: the comment's first byte (its marker), 48 bits
//   6..11  length: its bytes, its markers included (a line comment ends before its line break)
//   12     kind (CommentKind)
//   13     its text's start: bytes after offset (the head marker)
//   14     its text's end: bytes before offset + length (the tail marker)
//   15     0
struct Comment {
    uint64_t offset = 0, length = 0;
    uint8_t kind = 0;
    uint8_t head = 0, tail = 0;
    uint64_t textOffset() const { return offset + head; }
    uint64_t textLength() const {
        return length >= uint64_t{head} + tail ? length - head - tail : 0;
    }
};
constexpr size_t kCommentSize = 16;
void encodeComment(const Comment& c, uint8_t* out);
Comment decodeComment(const uint8_t* p);

constexpr size_t kItemSize = 32;
constexpr size_t kTrailerSize = 64;
constexpr uint16_t kLayoutVersion = 1;  // JSON's records
constexpr uint16_t kLayoutVersion2 = 2; // YAML's and TOML's (task 124)
constexpr uint16_t kFormatJson = 1;
constexpr uint16_t kFormatYaml = 2;
constexpr uint16_t kFormatToml = 3;
constexpr uint16_t kFormatXml = 4;      // task 125
constexpr uint16_t kLayoutVersion3 = 3; // the comments (task 127)
constexpr uint32_t kTrailerDup = 1;     // some object has a name twice
constexpr uint32_t kTrailerAliases = 2; // some item is an alias (YAML)
// XML in UTF-16 (task 125): its ranges are of UTF-16 bytes, read as UTF-16
constexpr uint32_t kTrailerUtf16LE = 4;
constexpr uint32_t kTrailerUtf16BE = 8;
// Some string is a comment (style::kComment): a Comments output, or what's taken from one
constexpr uint32_t kTrailerComments = 16;
// JSON's dialects (task 127): the trailer's bytes 40..43 in a JSON record
constexpr uint8_t kDialectJson = 0;
constexpr uint8_t kDialectJsonc = 1;
constexpr uint8_t kDialectJson5 = 2;
constexpr uint64_t kMax48 = (uint64_t{1} << 48) - 1;
// The deepest nesting anything walks (Parse JSON's Deepest nesting can't be set past it): the
// walks are recursive, and a value that isn't a real record mustn't run them out of stack
constexpr uint32_t kMaxWalkDepth = 4096;
// The aliases one reader follows (task 124): a YAML file of aliases of aliases ("billion laughs")
// is small, and its tree, walked whole, is huge. Every walk (Query, Format, the pins) reads through
// one Reader, which stops with a LimitError (engine.errors.limitVisits) past 16 aliases for each
// item the record holds, and never under kMinAliasVisits: aliases may make a tree a few times its
// written size, not 9^9 times
constexpr uint64_t kMinAliasVisits = uint64_t{1} << 18;
constexpr uint64_t kAliasVisitsPerItem = 16;

// A record's layout version without comments: 1 for JSON and JSONC, 2 for JSON5 and the others
inline uint16_t layoutVersionOf(uint16_t format, uint8_t dialect = kDialectJson) {
    return format == kFormatJson && dialect != kDialectJson5 ? kLayoutVersion : kLayoutVersion2;
}

struct Item {
    Kind kind = Kind::Null;
    uint8_t flags = 0;
    uint16_t style = 0;
    uint64_t offset = 0, length = 0;
    uint32_t count = 0, first = 0;
    uint32_t keyDelta = 0, keyLength = 0;
    // XML (task 125, set by Reader::rawItem): an element's attributes (its first `attrs`
    // children), and a name after the item's start (an element's, a PI's target, the doctype's)
    uint32_t attrs = 0;
    uint32_t keyAhead = 0;
    // Set by Reader::item for an alias it followed: the alias's own bytes (`*name`, where its
    // name's keyDelta counts from) and its index. The rest is the anchor's item
    bool alias = false;
    uint64_t aliasOffset = 0, aliasLength = 0, aliasIndex = 0;

    bool container() const {
        return kind == Kind::Array || kind == Kind::Object || kind == Kind::Element ||
               kind == Kind::Document;
    }
    bool hasKey() const { return keyLength > 0; }
    uint64_t keyOffset() const {
        return keyAhead ? offset + keyAhead : (alias ? aliasOffset : offset) - keyDelta;
    }
    bool complexKey() const { return (style & style::kComplexKey) != 0; }
};

struct Trailer {
    uint64_t itemCount = 0;
    uint64_t root = 0;
    uint64_t itemsOffset = 0; // = the source's length
    uint32_t maxDepth = 0;
    uint32_t flags = 0;
    uint16_t format = kFormatJson;
    uint32_t documents = 1; // YAML: the documents in the input
    // XML: the encoding the declaration names, read as UTF-8 anyway (Parse XML's note); "" when
    // the declaration says UTF-8 or nothing. Kept to its first 19 bytes; `declaredLength` is its
    // own
    std::string declared;
    uint32_t declaredLength = 0;
    // Task 127: JSON's dialect (kDialect*); the comment table's entries (0: none). The version is
    // what decodeTrailer read (encodeTrailer works it out: versionOf)
    uint8_t dialect = kDialectJson;
    uint64_t comments = 0;
    uint16_t version = kLayoutVersion;
    uint16_t versionOf() const {
        return comments || (flags & kTrailerComments) ? kLayoutVersion3
                                                      : layoutVersionOf(format, dialect);
    }
    // Where the comment table starts (= the items' end)
    uint64_t commentsOffset() const { return itemsOffset + itemCount * kItemSize; }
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
    uint16_t format() const { return t_.format; }
    uint64_t itemCount() const { return t_.itemCount; }
    // The item, an alias followed to its anchor's item (alias set, its own name kept). Following
    // more aliases than aliasLimit() throws LimitError (engine.errors.limitVisits)
    Item item(uint64_t index) const;
    // The item as written: an alias stays an alias
    Item rawItem(uint64_t index) const;
    Item root() const { return item(t_.root); }
    Item child(const Item& parent, uint64_t k) const { return item(uint64_t{parent.first} + k); }
    // Source bytes [offset, offset + n)
    std::string bytes(uint64_t offset, uint64_t n) const;
    // A member's name, read by its format and style (UTF-8; a lone surrogate is U+FFFD); a
    // complex key's raw bytes
    std::string key(const Item& it) const;
    // A string's text, read by its format and style; its raw text for any other kind
    std::string text(const Item& it) const;
    // The item's raw bytes (a string's quotes included)
    std::string raw(const Item& it) const { return bytes(it.offset, it.length); }
    // Source bytes as UTF-8: an XML record in UTF-16's decoded (task 125), any other as it is
    std::string source(const std::string& raw) const;
    std::string sourceBytes(uint64_t offset, uint64_t n) const { return source(bytes(offset, n)); }
    // A number as JSON writes it (task 124): JSON's own text; YAML's and TOML's `0x1F`, `1_000`,
    // `+.5` as `31`, `1000`, `0.5`. Empty for a number JSON can't hold (.inf, nan)
    std::string numberText(const Item& it) const;
    // The aliases followed so far, and the most it may follow (kMinAliasVisits, or 16 an item)
    uint64_t aliasVisits() const { return visits_; }
    uint64_t aliasLimit() const { return visitLimit_; }
    const Rope& rope() const { return rope_; }
    // JSON's dialect (task 127); kDialectJson in the other formats
    uint8_t dialect() const { return t_.dialect; }
    // The comment table (task 127): its entries, in file order; an entry past it is empty
    uint64_t commentCount() const { return t_.comments; }
    Comment comment(uint64_t index) const;
    // The source and the items, without the comment table and the trailer: what a record made
    // from this one (a query's, a pin's) shares
    uint64_t itemsEnd() const { return t_.commentsOffset(); }

private:
    // Reads [offset, offset + n) through the run of bytes read last (kept pinned), so walking
    // neighbouring items or names costs no rope lookup each
    void readAt(SpanPin& span, uint64_t offset, size_t n, uint8_t* dst) const;

    const Rope& rope_;
    Trailer t_;
    bool valid_ = false;
    mutable SpanPin items_, source_;
    mutable uint64_t visits_ = 0;
    uint64_t visitLimit_ = kMinAliasVisits;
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
