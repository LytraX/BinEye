#pragma once
// Parse JSON's tokenizer (RFC 8259): reads the input through its rope, a byte at a time and in
// steps, and writes the record's items (record.h) as each container closes. Nothing of the input
// is copied: each item is the byte range of its value, and of its name in an object.
//
// - The input is UTF-8 (RFC 8259 8.1): a UTF-8 BOM is skipped; a UTF-16 or UTF-32 one, or the
//   zero bytes of either at the start, is an error that names Decode text. Invalid UTF-8 in a
//   string is an error; outside strings any byte that isn't JSON is one.
// - Every error is a ParseError: its name (one of Parse JSON's errors) and values: the line, the
//   column (in characters) and the byte offset, and what was found.
// - The limits (bitsmixer-nodes.md 5.3): the nesting depth and the item count; past one, a
//   ParseError named limitDepth or limitItems, with the limit.
// - Duplicate names are all kept; every one but the last of each name is marked kDupShadowed.
// - The dialects (ENGINE.md, "Parse JSON's dialects"), one state machine for all three:
//   - JSON: RFC 8259, as it was. Where it fails on a `/`, a trailing comma, a single quote or a
//     name without quotes, the error names the dialect that reads it (commentNotJson, ...);
//   - JSONC: JSON with `//` and `/* */` comments and trailing commas;
//   - JSON5 (json5.org, 1.0): identifier names (Unicode, \uHHHH escapes too), strings in single or
//     double quotes with \x, \0, \v, line continuations and any character escaped, numbers in hex,
//     with a leading or trailing `.`, a leading `+`, Infinity and NaN, comments, trailing commas,
//     and its white space (VT, FF, Unicode Zs, the BOM, U+2028, U+2029). Strings and names are
//     styled by how they're written (record.h), so the reader reads them as written.
//   - Comments are kept beside the data (comments.h): the table after the items, and comments()
//     for the Comments output.
#include "comments.h"
#include "parse_error.h"
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <string>
#include <vector>

namespace bineye::record {

struct JsonOptions {
    uint32_t maxDepth = 512;
    uint64_t maxItems = 16u << 20;
    uint8_t dialect = kDialectJson; // JSON's dialect (record.h's kDialect*)
};

class JsonIndexer {
public:
    // `input` is the whole value (for an error's context); the items go to `out` after the input,
    // which the op has already appended
    JsonIndexer(const Rope& input, ChunkSink& out, JsonOptions opt);

    // Reads up to about `bytes` more of the input; true when the input is used up (finish next)
    bool step(uint64_t bytes);
    // Ends the input: checks that it's complete, writes the last items and the trailer
    void finish();

    uint64_t position() const { return pos_; }
    uint64_t itemCount() const { return written_; }
    // The comments found (JSONC, JSON5), in file order: for the Comments output
    const CommentList& comments() const { return comments_; }

private:
    enum class St : uint8_t {
        Start,    // nothing read yet (the BOM sniff)
        Value,    // a value is expected
        ArrFirst, // after `[`: a value or `]`
        ObjFirst, // after `{`: a name or `}`
        ObjName,  // after `,` in an object: a name
        Colon,    // after a name
        After,    // after a value
        Done,     // after the root value: only whitespace
        Str,      // in a string
        StrEsc,   // after a backslash
        StrHex,   // in \uXXXX
        StrUtf8,  // in a multi-byte UTF-8 character
        Num,      // in a number (numSt_ says where)
        Lit,      // in true, false or null (JSON5: Infinity, NaN)
        // JSONC's and JSON5's: comments, white space, names without quotes, escapes
        Slash,    // after a `/` where white space may be: a comment's start
        LineCom,  // in a `//` comment
        BlockCom, // in a `/* */` comment (star_: after a `*`)
        Cp,       // in a multi-byte character outside strings (JSON5's white space, an
                  // identifier's character, a comment's): cpFrom_ is where it goes back
        Ident,    // in a JSON5 name without quotes
        IdentEsc, // after a backslash in one: `u` must follow
        IdentHex, // in its \uHHHH
        StrZero,  // after \0 in a JSON5 string: no digit may follow
        StrCR,    // after a backslash and a CR in a JSON5 string: an LF may follow
    };
    // JSON5's: DotOpt after a whole number's `.` (digits may follow or not), HexFirst
    // and Hex after `0x`
    enum class NumSt : uint8_t {
        Sign,
        Zero,
        Int,
        Dot,
        Frac,
        Exp,
        ExpSign,
        ExpDigits,
        DotOpt,
        HexFirst,
        Hex
    };

    struct Frame {
        Kind kind;
        uint64_t offset;     // the `{` or `[`
        size_t pendingStart; // its children's first entry in pending_
        uint32_t count = 0;
        // The item itself, to give its parent (its name's range)
        uint32_t keyDelta = 0, keyLength = 0;
        uint8_t keyFlags = 0;
        uint16_t keyStyle = 0; // JSON5's
        uint64_t keyHash = 0;
        // The current member's name (for an error's words)
        uint64_t nameOffset = 0, nameLength = 0;
    };

    // The state machine, compiled for each dialect (D: kDialect*)
    template <uint8_t D>
    bool stepT(uint64_t bytes);
    template <uint8_t D>
    void consumeT(uint8_t c);
    template <uint8_t D>
    void beginValueT(uint8_t c);
    template <uint8_t D>
    bool extra(uint8_t c);
    // What the dialects add, out of line
    void consume(uint8_t c);
    void trailingComma(uint8_t c);
    void nameOther(uint8_t c);
    void escapeOther(uint8_t c);
    void utf8Escaped();
    bool numberOther(uint8_t c);
    void consumeOther(uint8_t c);
    // The errors, out of line
    [[noreturn]] void unexpectedByte(uint8_t c);
    [[noreturn]] void failAt(const char* name, uint64_t at);
    [[noreturn]] void failByte(const char* name, uint8_t c);
    [[noreturn]] void failDigit(const char* after, uint8_t c);
    [[noreturn]] void failLiteral(uint8_t c);
    [[noreturn]] void failControl(uint8_t c);
    [[noreturn]] void failEscape(uint8_t c);
    [[noreturn]] void failQuote();
    [[noreturn]] void failDepth();
    void startItem(Kind kind);
    void endScalar(uint64_t endOffset);
    void closeContainer();
    void afterValue();
    void endString();
    void endNumber();
    void markDuplicates(size_t from, size_t to);
    void flushRun(size_t from, size_t to);
    void countItem();
    // The dialects: their white space, names, comments
    bool extraSpace(uint8_t c);
    void startName(uint8_t c);
    void beginCp(uint8_t c);
    void onCodePoint();
    void endIdent(uint64_t endOffset);
    void endComment(uint64_t endOffset, uint8_t kind);
    void hashName(uint8_t c) { nameHash_ = (nameHash_ ^ c) * 0x100000001b3ull; }
    [[noreturn]] void unexpected(const std::string& foundText, uint64_t at);
    std::string keyTextOf(const Item& it, const std::string& raw, bool keepSurrogates) const;

    [[noreturn]] void fail(const std::string& name,
                           std::vector<std::pair<std::string, std::string>> more = {},
                           uint64_t at = UINT64_MAX);
    [[noreturn]] void failEnd();
    std::string found(uint8_t c) const;
    std::string nameAt(uint64_t offset, uint64_t length) const;
    void lineColumn(uint64_t offset, uint64_t& line, uint64_t& column) const;

    const Rope& in_;
    ChunkSink& out_;
    JsonOptions opt_;

    St st_ = St::Start;
    uint64_t pos_ = 0; // the next byte to read
    uint64_t size_ = 0;
    uint64_t line_ = 1, lineStart_ = 0; // for the errors' line and column

    std::vector<Frame> stack_;
    std::vector<Item> pending_;
    std::vector<uint64_t> keyHash_; // pending_'s names, hashed (0 for an array's items)
    uint64_t items_ = 0;            // made so far
    uint64_t written_ = 0;          // written to out_
    uint32_t maxDepth_ = 0;
    uint32_t trailerFlags_ = 0;
    std::vector<uint8_t> buf_; // items encoded, waiting to be written
    size_t bufLen_ = 0;
    std::vector<std::pair<uint64_t, size_t>> order_; // markDuplicates' scratch

    // The value being read: a scalar's item, and whether it's a member's name
    Item cur_;
    bool inName_ = false; // the string being read is a name
    uint64_t strStart_ = 0;
    uint8_t strFlags_ = 0;
    uint64_t nameHash_ = 0;
    // The last name read, waiting for its value
    uint64_t nameOffset_ = 0, nameLength_ = 0, lastNameHash_ = 0;
    uint8_t nameFlags_ = 0;
    bool haveName_ = false;
    // \uXXXX
    int hexLeft_ = 0;
    uint32_t hexValue_ = 0;
    bool highPending_ = false;
    // UTF-8 inside a string
    int utf8Left_ = 0;
    uint8_t utf8Lo_ = 0x80, utf8Hi_ = 0xBF;
    uint64_t utf8Start_ = 0;
    // A number
    NumSt numSt_ = NumSt::Sign;
    bool numInteger_ = true;
    // A literal
    const char* lit_ = nullptr;
    size_t litAt_ = 0;
    uint64_t root_ = 0;
    bool haveRoot_ = false;

    // The dialects
    uint8_t dialect_ = kDialectJson;
    bool json5_ = false;
    uint8_t strQuote_ = '"'; // the string's quote (JSON5: ' too)
    uint16_t nameStyle_ = 0; // the last name's style (JSON5)
    bool hexX_ = false;      // the \xHH escape (JSON5), not \uHHHH
    // A comment: where it started, the state it came from
    St comFrom_ = St::Value;
    uint64_t comStart_ = 0;
    bool star_ = false;
    CommentList comments_;
    // A character outside strings (Cp)
    St cpFrom_ = St::Value;
    uint64_t cpStart_ = 0;
    uint32_t cpValue_ = 0;
    int cpLeft_ = 0;
    uint8_t cpBytes_[4] = {};
    int cpLen_ = 0;
    // \uHHHH in a name without quotes: whether it's the name's first character
    bool identFirst_ = false;
    // A JSON5 string's escaped multi-byte character: U+2028 and U+2029 continue the line, any
    // other is itself. A high surrogate's \u escape before it still pairs past a continuation
    bool escCp_ = false, escHigh_ = false;
    uint32_t utf8Cp_ = 0;
};

} // namespace bineye::record
