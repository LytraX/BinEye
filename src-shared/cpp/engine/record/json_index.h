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
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <string>
#include <vector>

namespace bm::record {

struct ParseError {
    std::string name;
    std::vector<std::pair<std::string, std::string>> values;
    bool limit = false; // limitDepth, limitItems
};

struct JsonOptions {
    uint32_t maxDepth = 512;
    uint64_t maxItems = 16u << 20;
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
        Lit,      // in true, false or null
    };
    enum class NumSt : uint8_t { Sign, Zero, Int, Dot, Frac, Exp, ExpSign, ExpDigits };

    struct Frame {
        Kind kind;
        uint64_t offset;     // the `{` or `[`
        size_t pendingStart; // its children's first entry in pending_
        uint32_t count = 0;
        // The item itself, to give its parent (its name's range)
        uint32_t keyDelta = 0, keyLength = 0;
        uint8_t keyFlags = 0;
        uint64_t keyHash = 0;
        // The current member's name (for an error's words)
        uint64_t nameOffset = 0, nameLength = 0;
    };

    void consume(uint8_t c);
    void beginValue(uint8_t c);
    void startItem(Kind kind);
    void endScalar(uint64_t endOffset);
    void closeContainer();
    void afterValue();
    void endString();
    void endNumber();
    void markDuplicates(size_t from, size_t to);
    void flushRun(size_t from, size_t to);
    void countItem();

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
    bool hashName_ = false;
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
};

} // namespace bm::record
