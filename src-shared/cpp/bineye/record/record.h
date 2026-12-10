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
//          indentation)
//   20..23 first: the index of the first child (0 when there are none); an alias's anchor
//   24..27 keyDelta: an object member's name starts keyDelta bytes before its value (0: no name)
//   28..31 keyLength: the name's bytes, its quotes included (0: an array's item, or the root)
//
// Trailer:
//   0..3   "BMR1"            4..5  the layout's version        6..7  the format (1 JSON, 2 YAML,
//                                                                     3 TOML, 4 XML, 5 HTML, 6 CSV,
//                                                                     7 P-list)
//   8..15  item count        16..23 the root's index           24..31 the items' offset (= the
//                                                                     source's length)
//   32..35 the deepest nesting  36..39 flags (kTrailerDup, kTrailerAliases, kTrailerUtf16*)
//   40..43 the documents in the input (YAML; 0 in the others)
//   44..63 XML: the encoding its declaration names when the bytes were read as UTF-8
//          all the same (byte 44 the name's length, 45..63 its first 19 bytes); 0 in the others
//
// The layout's version: 1 for JSON, whose records are as they were; 2 for YAML and
// TOML, whose items an older reader would misread (a string's text isn't JSON's, an alias isn't a
// kind it knows), so it refuses them as not a record.
//
// XML is format 4, with the same version 2: a reader from before it refuses a format it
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
// JSON's dialects and the comments:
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
//
// HTML is format 5, with XML's kinds (an element, an attribute, a text, a CDATA
// section of SVG or MathML, a comment, a processing instruction, the doctype, the document) and
// layout version 2: an older reader refuses a format it doesn't know. What differs from XML:
//   - names aren't their bytes: an element's and an attribute's name is its bytes lowercased, then
//     SVG's and MathML's case fixed (the style says which); an implied element (an html, head,
//     body, tbody, tr, colgroup or p the source doesn't write) has no bytes at all: its range is
//     empty, where it was inserted, and its name is a code in its style;
//   - a text's characters are its bytes with HTML's character references read (none in RAWTEXT,
//     script data or PLAINTEXT: kHtmlRaw), line ends as LF and NUL as U+FFFD (html_text.h);
//   - an attribute's value has its quotes when it has them, and none when it has no value (an
//     empty range at its name's end);
//   - a comment's markers vary (`<!-- -->`, `<!x>`, `</3>`, `<?x>`, an unclosed one), so its style
//     says how many bytes they take at each end;
//   - the trailer: bytes 40..43 count the parse errors found, 44..63 name the encoding a <meta>
//     declared when the bytes were read as UTF-8 all the same (as XML's), and its flags say the
//     document's mode (kTrailerQuirks, kTrailerLimitedQuirks);
//   - the parse errors' table, after the items: the first kMaxHtmlErrors of them, 16 bytes each
//     (HtmlError below), in the order of their bytes. A query's or a pin's record has none.
//
// CSV is format 6, with layout version 2 (an older reader refuses a format it doesn't know). Its
// tree is JSON's kinds: the root an array of rows, a row an object keyed by the header's names (or
// an array, without a header), a field a string. A field's bytes are as written: an unquoted one
// its characters, a quoted one with its quotes (style kDouble), read without them and with each
// "" as one quote (csvText). A row's member's name is the header's field, keyDelta before it,
// styled the same way.
//
// P-list is format 7, with layout version 2 (an older reader refuses a format it doesn't know).
// Its items are a built record's (tree_record.h): JSON's kinds, every scalar and name JSON text in
// a block after the input, read as JSON's. Three styles say what JSON can't:
//   - a date: a string (ISO 8601 in UTC) whose date kind (bits 6..8) is kOffsetDateTime, as a
//     TOML offset date-time's;
//   - data: a string (its bytes as Base64) whose date kind is kData;
//   - NaN and the infinities: a number styled kNonFinite, written `.nan`, `.inf`, `-.inf` as
//   YAML's.
// Any other style bit is dropped by the reader.
//
// Fields is format 8, with layout version 2 (an older reader refuses a format it doesn't know): the
// record a format description reads (format/interp.h), written by record/fields.h. Every field's
// value is a range of the input, and its type says how its bytes are read:
//   - kinds: a struct is an object, an array an array, an integer or a float a number, a string or
//     plain bytes a string (its type says which), a value that's missing null;
//   - the style: bits 0..4 the leaf's type (field::Type: integers of 1, 2, 4 or 8 bytes, signed or
//     not, little or big endian; f32 and f64; ASCII, Latin-1, UTF-8, UTF-16LE and UTF-16BE text;
//     bytes), then kFieldComputed, kFieldPartial, kFieldAt, kFieldZeroEnded, kFieldHoldsAt;
//   - a struct's range is the bytes it read in sequence, an array's its items', a struct read at an
//     offset (`at`) the range it read there; the root's is the whole input. So a container's
//     children may lie outside its range, and the trailer has kTrailerScattered; a container with
//     a field read at an offset anywhere inside it is kFieldHoldsAt, so a search by range looks
//     inside it too;
//   - names: each distinct name once, JSON-quoted, in a table in the block after the input (from
//     the trailer's names offset). An item's bytes 24..27 are its name's offset in that
//     table, 28..31 its length with the quotes (0: an array's item, or the root). Reader::rawItem
//     gives the name's place in the record (Item::keyAbs, keyBase, keyOffset()), so every reader of
//     names reads them as JSON's;
//   - a leaf's bytes 16..19 are its enum or flags table's index + 1 (0: none): the tables follow
//     the names in the block (record/fields.h lays them out);
//   - a computed value (`let`) has no bytes in the input: an integer's eight bytes (i64le) are in
//     the block after the tables, and its range is theirs; a computed string or bytes value is the
//     range it names. Either is kFieldComputed, and marks nothing in a view of the input;
//   - the trailer: bytes 40..47 the names table's offset (the input's length), 48..55 the tables'
//     offset, 56..59 the tables' count.
#include "core/rope.h"

#include <algorithm>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::record {

enum class Kind : uint8_t {
    Null = 0,
    False = 1,
    True = 2,
    Number = 3,
    String = 4,
    Array = 5,
    Object = 6,
    // A YAML alias (`*name`): its bytes are the alias, `first` is its anchor's item,
    // which comes before it. The reader gives the anchor's item in its place (Reader::item), so a
    // walk never sees this kind; Reader::rawItem does
    Alias = 7,
    // XML's nodes, in XML records only. An element is a container: its attributes,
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
    // A container with no bytes of its own (offset and length 0): a query's list of matches. Its
    // children are items of the source, each with its own bytes; Format writes its
    // brackets and commas
    kSynthetic = 64,
};
// The flags a Fields item keeps (format 8): its name's, as JSON text; an integer's; a query's list
// of matches. A value's escapes never: a field's value is its bytes
constexpr uint8_t kFieldsFlags =
    kDupShadowed | kKeyEscapes | kKeyLoneSurrogate | kInteger | kSynthetic;

// An item's style (bytes 14..15): how YAML or TOML wrote it, which says how its text is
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
// The same bits on a P-list's string: its bytes as Base64 (a P-list's data)
constexpr uint16_t kData = 5;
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
// XML's: the style bits mean these in an XML record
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
// HTML's: the style bits mean these in an HTML record. A text's white space only is
// kXmlSpace (1), an `id` attribute kXmlId (32), a query's text over several items kXmlMixed (16)
// An element's namespace (bits 6..7: html::kNsHtml, kNsSvg, kNsMath); an attribute's
// (html::kNsNone, kNsXlink, kNsXml, kNsXmlns)
constexpr int kHtmlNsShift = 6;
constexpr uint16_t kHtmlNsMask = 3 << kHtmlNsShift;
// An element the source doesn't write (an html, head, body, tbody, tr, colgroup or p the parser
// inserted): its range is empty, its name the code in bits 12..14
constexpr uint16_t kHtmlImplied = 1 << 8;
// An element the parser made again from a formatting element's start tag (the adoption agency,
// the active formatting elements reopened): its bytes are that start tag's
constexpr uint16_t kHtmlCopy = 1 << 9;
// A node the tree puts away from where its bytes are (foster parenting, the adoption agency)
constexpr uint16_t kHtmlMoved = 1 << 10;
// A text whose character references aren't read (RAWTEXT, script data, PLAINTEXT)
constexpr uint16_t kHtmlRaw = 1 << 11;
constexpr int kHtmlImpliedShift = 12;
constexpr uint16_t kHtmlImpliedMask = 7 << kHtmlImpliedShift;
// An attribute's name fixed by SVG's case table (1) or MathML's (2), bits 12..13
constexpr int kHtmlCaseShift = 12;
constexpr uint16_t kHtmlCaseMask = 3 << kHtmlCaseShift;
// A comment's markers: the bytes before its data (bits 0..2) and after it (bits 3..5)
constexpr uint16_t kHtmlHeadMask = 7;
constexpr int kHtmlTailShift = 3;
constexpr uint16_t kHtmlTailMask = 7 << kHtmlTailShift;
inline uint8_t htmlNs(uint16_t s) {
    return static_cast<uint8_t>((s & kHtmlNsMask) >> kHtmlNsShift);
}
// A comment, in a Comments output: a string whose text is its range less its markers;
// bits 14..15 its kind (CommentKind, less one: 0 `//`, 1 `/* */`, 2 `#`)
constexpr uint16_t kComment = 1 << 13;
constexpr int kCommentShift = 14;
constexpr uint16_t kCommentMask = 3 << kCommentShift;
// A Fields record's (format 8): bits 0..4 the leaf's type (field::Type), then its marks
constexpr uint16_t kFieldTypeMask = 31;
constexpr uint16_t kFieldComputed = 1 << 5;  // a `let`: its value is in the record's block
constexpr uint16_t kFieldPartial = 1 << 6;   // a data error stopped the parse inside it
constexpr uint16_t kFieldAt = 1 << 7;        // read at an offset (`at`), not in sequence
constexpr uint16_t kFieldZeroEnded = 1 << 8; // a string that ended at a zero (not in its range)
constexpr uint16_t kFieldHoldsAt = 1 << 9;   // a field read at an offset is inside it
// A bit field: its value is some bits of its bytes (an unsigned integer), their shift in byte 20
// of the item and their count in byte 21
constexpr uint16_t kFieldBits = 1 << 10;
constexpr uint16_t kFieldMarks =
    kFieldComputed | kFieldPartial | kFieldAt | kFieldZeroEnded | kFieldHoldsAt | kFieldBits;
} // namespace style

// A Fields record's leaf types: how a leaf's bytes are read. A struct, an array and a missing value
// have none (kNone)
namespace field {
enum Type : uint8_t {
    kNone = 0,
    kU8,
    kI8,
    kU16le,
    kU16be,
    kI16le,
    kI16be,
    kU32le,
    kU32be,
    kI32le,
    kI32be,
    kU64le,
    kU64be,
    kI64le,
    kI64be,
    kF32le,
    kF32be,
    kF64le,
    kF64be,
    kAscii,
    kLatin1,
    kUtf8,
    kUtf16le,
    kUtf16be,
    kBytes,
    // LEB128, 1 to 10 bytes: a 64-bit integer, unsigned or signed
    kUleb128,
    kSleb128,
};
constexpr uint8_t kLastType = kSleb128;
inline bool isInteger(uint8_t t) {
    return (t >= kU8 && t <= kI64be) || t == kUleb128 || t == kSleb128;
}
inline bool isLeb(uint8_t t) {
    return t == kUleb128 || t == kSleb128;
}
inline bool isFloat(uint8_t t) {
    return t >= kF32le && t <= kF64be;
}
inline bool isText(uint8_t t) {
    return t >= kAscii && t <= kUtf16be;
}
// An integer's or a float's bytes (0 for the others); a LEB128's value is 8 bytes wide, whatever
// its length
uint8_t width(uint8_t t);
bool isSigned(uint8_t t);
bool isBig(uint8_t t);
// The type's name as a description writes it (`u32le`, `str16be`, `bytes`)
const char* typeName(uint8_t t);
} // namespace field

// A comment's kind: the comment table's byte 12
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

// A comment table's entry, 16 bytes:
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
constexpr uint16_t kLayoutVersion2 = 2; // YAML's and TOML's
constexpr uint16_t kFormatJson = 1;
constexpr uint16_t kFormatYaml = 2;
constexpr uint16_t kFormatToml = 3;
constexpr uint16_t kFormatXml = 4;
constexpr uint16_t kFormatHtml = 5;
constexpr uint16_t kFormatCsv = 6;
constexpr uint16_t kFormatPlist = 7;
// A record of fields read by a format description (format/interp.h, record/fields.h)
constexpr uint16_t kFormatFields = 8;
// XML's kinds, read by XML's or HTML's rules
inline bool markupFormat(uint16_t f) {
    return f == kFormatXml || f == kFormatHtml;
}
constexpr uint16_t kLayoutVersion3 = 3; // the comments
constexpr uint32_t kTrailerDup = 1;     // some object has a name twice
constexpr uint32_t kTrailerAliases = 2; // some item is an alias (YAML)
// XML in UTF-16: its ranges are of UTF-16 bytes, read as UTF-16
constexpr uint32_t kTrailerUtf16LE = 4;
constexpr uint32_t kTrailerUtf16BE = 8;
// Some string is a comment (style::kComment): a Comments output, or what's taken from one
constexpr uint32_t kTrailerComments = 16;
// HTML's document mode: quirks, limited quirks (neither: no quirks)
constexpr uint32_t kTrailerQuirks = 32;
constexpr uint32_t kTrailerLimitedQuirks = 64;
// Some container's children aren't inside its range (a Matches record's matches, whose
// members are in a block after the input): a record made from one of its items shares the whole
// source, as one made from a synthetic root does
constexpr uint32_t kTrailerScattered = 128;
// HTML's parse errors kept in the table; the trailer counts all of them
constexpr uint32_t kMaxHtmlErrors = 4096;
constexpr size_t kHtmlErrorSize = 16;
// A parse error, 16 bytes: 0..5 its byte, 6..7 its code (html::Err), 8..11 its line,
// 12..15 its column (in characters)
struct HtmlError {
    uint64_t offset = 0;
    uint16_t code = 0;
    uint32_t line = 0, column = 0;
};
void encodeHtmlError(const HtmlError& e, uint8_t* out);
HtmlError decodeHtmlError(const uint8_t* p);
// The implied elements' names, by their code (kHtmlImpliedMask)
const char* htmlImpliedName(uint8_t code);
// JSON's dialects: the trailer's bytes 40..43 in a JSON record
constexpr uint8_t kDialectJson = 0;
constexpr uint8_t kDialectJsonc = 1;
constexpr uint8_t kDialectJson5 = 2;
constexpr uint64_t kMax48 = (uint64_t{1} << 48) - 1;
// The deepest nesting anything walks (Parse JSON's Deepest nesting can't be set past it): the
// walks are recursive, and a value that isn't a real record mustn't run them out of stack
constexpr uint32_t kMaxWalkDepth = 4096;
// The aliases one reader follows: a YAML file of aliases of aliases ("billion laughs")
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
    // XML (set by Reader::rawItem): an element's attributes (its first `attrs`
    // children), and a name after the item's start (an element's, a PI's target, the doctype's)
    uint32_t attrs = 0;
    uint32_t keyAhead = 0;
    // Set by Reader::item for an alias it followed: the alias's own bytes (`*name`, where its
    // name's keyDelta counts from) and its index. The rest is the anchor's item
    bool alias = false;
    uint64_t aliasOffset = 0, aliasLength = 0, aliasIndex = 0;
    // A Fields record's (set by Reader::rawItem): the names table's offset in the record, where
    // keyDelta counts from; a leaf's enum or flags table (its index + 1; 0: none), bytes 16..19
    bool keyAbs = false;
    uint64_t keyBase = 0;
    uint32_t table = 0;
    // A Fields record's bit field (kFieldBits): its bits' shift and count in its bytes' integer
    uint8_t bitShift = 0, bitWidth = 0;

    bool container() const {
        return kind == Kind::Array || kind == Kind::Object || kind == Kind::Element ||
               kind == Kind::Document;
    }
    bool hasKey() const { return keyLength > 0; }
    uint64_t keyOffset() const {
        if (keyAbs) return keyBase + keyDelta;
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
    // JSON's dialect (kDialect*); the comment table's entries (0: none). The version is
    // what decodeTrailer read (encodeTrailer works it out: versionOf)
    uint8_t dialect = kDialectJson;
    uint64_t comments = 0;
    // HTML: the parse errors found (the table holds the first kMaxHtmlErrors)
    uint32_t htmlErrors = 0;
    // Fields (format 8): where the block's names table starts (the input's end), where its enum
    // and flags tables start (the names' end), and how many tables there are
    uint64_t namesAt = 0, tablesAt = 0;
    uint32_t tables = 0;
    uint64_t htmlErrorsKept() const {
        return format == kFormatHtml ? std::min<uint64_t>(htmlErrors, kMaxHtmlErrors) : 0;
    }
    uint16_t version = kLayoutVersion;
    uint16_t versionOf() const {
        return comments || (flags & kTrailerComments) ? kLayoutVersion3
                                                      : layoutVersionOf(format, dialect);
    }
    // Where the comment table starts (= the items' end)
    uint64_t commentsOffset() const { return itemsOffset + itemCount * kItemSize; }
    // Where HTML's parse errors start (after the comment table, which HTML hasn't)
    uint64_t htmlErrorsOffset() const { return commentsOffset() + comments * kCommentSize; }
};

void encodeItem(const Item& it, uint8_t* out);
Item decodeItem(const uint8_t* p);
void encodeTrailer(const Trailer& t, uint8_t* out);
// False when the bytes aren't a record's trailer (another value wired into a record port)
bool decodeTrailer(const uint8_t* p, Trailer& t);

const char* kindName(Kind k);

// HTML's names and texts from an item's bytes, as UTF-8 (html_text.h): what the
// Reader gives for an HTML record's items
std::string htmlKey(const Item& it, const std::string& src);
std::string htmlText(const Item& it, const std::string& src);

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
    // The same into `out`, whose capacity a caller reading many ranges keeps
    void bytesTo(uint64_t offset, uint64_t n, std::string& out) const;
    // A member's name, read by its format and style (UTF-8; a lone surrogate is U+FFFD); a
    // complex key's raw bytes
    std::string key(const Item& it) const;
    // A string's text, read by its format and style; its raw text for any other kind
    std::string text(const Item& it) const;
    // The item's raw bytes (a string's quotes included)
    std::string raw(const Item& it) const { return bytes(it.offset, it.length); }
    // Source bytes as UTF-8: an XML record in UTF-16's decoded, any other as it is
    std::string source(const std::string& raw) const;
    std::string sourceBytes(uint64_t offset, uint64_t n) const { return source(bytes(offset, n)); }
    // A number as JSON writes it: JSON's own text; YAML's and TOML's `0x1F`, `1_000`,
    // `+.5` as `31`, `1000`, `0.5`. Empty for a number JSON can't hold (.inf, nan)
    std::string numberText(const Item& it) const;
    // A number numberText gives no text for: NaN or an infinity, and its sign. From its value: a
    // Fields float's bytes decoded by its type; else its text (YAML's `-.inf`, TOML's `-nan`)
    struct NonFinite {
        bool nan = false;
        bool negative = false;
    };
    NonFinite nonFinite(const Item& it) const;
    // Such a number in words for a message or a text value: a Fields float as YAML's (`.nan`,
    // `.inf`, `-.inf`: its bytes are no text); else its own text
    std::string nonFiniteText(const Item& it) const;
    // The aliases followed so far, and the most it may follow (kMinAliasVisits, or 16 an item)
    uint64_t aliasVisits() const { return visits_; }
    uint64_t aliasLimit() const { return visitLimit_; }
    const Rope& rope() const { return rope_; }
    // JSON's dialect; kDialectJson in the other formats
    uint8_t dialect() const { return t_.dialect; }
    // The comment table: its entries, in file order; an entry past it is empty
    uint64_t commentCount() const { return t_.comments; }
    Comment comment(uint64_t index) const;
    // The source and the items, without the comment table and the trailer: what a record made
    // from this one (a query's, a pin's) shares
    uint64_t itemsEnd() const { return t_.commentsOffset(); }
    // HTML's parse errors: the table's entries, in the order of their bytes
    uint64_t htmlErrorCount() const { return t_.htmlErrorsKept(); }
    HtmlError htmlError(uint64_t index) const;
    // A Fields record's input: the bytes before its block (the whole source in the others)
    uint64_t inputSize() const { return t_.format == kFormatFields ? t_.namesAt : t_.itemsOffset; }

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
// A CSV field's text from its bytes: a quoted one (style::kDouble) without its quotes and with
// each "" as one quote; any other as it is
std::string csvText(std::string_view raw, uint16_t fieldStyle);

// RFC 9535 2.7: a normalized path's name selector, ['...'] with its escapes
std::string normalizedName(std::string_view utf8Name);
void appendNormalizedName(std::string& out, std::string_view utf8Name);
// The characters appendNormalizedName writes for these bytes of a name, between its ['...']: a sum
// over any cut of the name's bytes
uint64_t normalizedNameChars(std::string_view utf8Bytes);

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

} // namespace bineye::record
