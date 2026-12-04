#pragma once
// A nested record built over an input (ENGINE.md, "Parse media's record"): what Parse
// media writes, in Query's shape, so the Tree view, pins, Query, Format JSON and highlighting work
// on it as on any JSON record. It generalises the record of matches (match_record.h) from one
// level of objects to a tree:
//
//   [ the input's bytes, shared (no copy) ]
//   [ the block: every scalar and every name as JSON text, "width":640,"name":"IFD0",... ]
//   [ the items: each container's children side by side, the root last ][ the trailer ]
//
// - A JSON record (format 1, layout version 1), kTrailerScattered: every reader reads it already.
//   Parse P-list's is the same with format 7 (record.h): its items keep a style (a date's, data's,
//   a number that isn't finite), which JSON's drop.
// - **An array's item may be a container with a range in the input** (objectAt, arrayAt): its
//   range is those bytes, so a Tree view's row highlights them in a Hex view of the input, as a
//   match's does. The root has the range it's given (the whole input).
// - **A member's name must come before its value's bytes** (an item's keyDelta), and names are
//   in the block, after the input: so a named member is never in the input. A named container's
//   range is two bytes of the block, `{}` or `[]` after its name; an unnamed one with no range
//   the same, with no name. Format JSON writes a container from its children, never from its
//   bytes.
// - Scalars are JSON text in the block: a string JSON-quoted (it must be valid UTF-8), a number as
//   JSON writes it, true, false, null.
// - **Built by cursors** (TreeBuilder): the root's, and any number of detached ones, each a named
//   member built on its own and attached to an object later (attach). A parser that finds an
//   image's facts after its EXIF, and its structure interleaved with both, builds each section
//   with its own cursor and the record still reads in one order. A container's children are one
//   run of the items whichever cursor closes it.
// - The children of an open container wait in memory (spilled to a sink of their own past
//   kSpillAt), then go into the items as one run when it closes: the record's own bytes are held
//   to `budget` in each sink.
#include "core/chunk_sink.h"
#include "core/rope.h"
#include "record/record.h"

#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::record {

class TreeBuilder;

class TreeRecord {
public:
    // `budget`: the most bytes of its own the record may hold in each of its sinks; `format`: the
    // trailer's (kFormatJson, or kFormatPlist)
    TreeRecord(Store& store, const Rope& source, uint64_t budget, uint16_t format = kFormatJson);
    ~TreeRecord();
    TreeRecord(const TreeRecord&) = delete;
    TreeRecord& operator=(const TreeRecord&) = delete;

    // The record, into `out`: `root` is the root builder's item (TreeBuilder::item)
    void finish(ChunkSink& out, const Item& root);
    // The record's own bytes so far
    uint64_t ownBytes() const { return blockSize_ + itemsWritten_ * kItemSize; }
    // Trailer flags beside kTrailerScattered (kTrailerDup: some object has a name twice)
    void addFlags(uint32_t flags) { flags_ |= flags; }

private:
    friend class TreeBuilder;
    void writeBlock(const std::string& s);
    uint64_t blockEnd() const { return source_.size() + blockSize_; }

    Store& store_;
    Rope source_;
    uint64_t budget_;
    std::unique_ptr<ChunkSink> block_, items_;
    uint64_t blockSize_ = 0, itemsWritten_ = 0;
    uint32_t deepest_ = 0;
    uint16_t format_ = kFormatJson;
    uint32_t flags_ = kTrailerScattered;
};

class TreeBuilder {
public:
    explicit TreeBuilder(TreeRecord& record);
    ~TreeBuilder();
    TreeBuilder(const TreeBuilder&) = delete;
    TreeBuilder& operator=(const TreeBuilder&) = delete;

    // The root: an object (or an array) whose range is [offset, offset + length) of the input
    void beginRoot(uint64_t offset, uint64_t length, bool array = false);
    // The root is a scalar: the next one written, its bytes in the block
    void scalarRoot();
    // The next value's style and flags (a P-list's date, kDupShadowed), once
    void mark(uint16_t style, uint8_t flags = 0) {
        style_ = style;
        flags_ = flags;
    }
    // A detached member: an object's member named `name`, built here and attached later
    void beginDetached(std::string_view name, bool array);

    // Containers. In an object, `name` is the member's name; in an array it's ignored
    void beginObject(std::string_view name);
    void beginArray(std::string_view name);
    // An array's item with a range in the input
    void objectAt(uint64_t offset, uint64_t length);
    void arrayAt(uint64_t offset, uint64_t length);
    void end();
    // The open containers
    size_t depth() const { return open_.size(); }
    // Whether the innermost open container is an array
    bool inArray() const;
    // The outermost container has closed: its item, to attach (or the root's, to finish)
    bool done() const { return done_; }
    const Item& item() const { return item_; }
    // A detached member's item (done()) as a member of the innermost open object
    void attach(const Item& member);

    // Scalars (in an array, `name` is ignored)
    void string(std::string_view name, std::string_view utf8);
    void number(std::string_view name, uint64_t n);
    void integer(std::string_view name, int64_t n);
    // A JSON number's text, as it is ("1.5", "-3", "12.25"); `integer`: it has no fraction
    void numberText(std::string_view name, std::string_view text, bool integer);
    void boolean(std::string_view name, bool b);
    void null(std::string_view name);
    // A string written in pieces (XMP's packet, a long text): each piece valid UTF-8 on its own
    void beginString(std::string_view name);
    void stringPiece(std::string_view utf8);
    void endString();

private:
    struct Pending {
        bool array = false;
        Item item;
        std::string bytes; // the children's items, kItemSize each
        std::unique_ptr<ChunkSink> spill;
        uint32_t count = 0;
    };
    // The bytes before a value in the block: `"name":` in an object (or for a detached member),
    // nothing in an array; the value's offset after them
    uint64_t lead(std::string_view name, Item& it, bool named);
    void put(const Item& it);
    void scalar(std::string_view name, Kind kind, const std::string& text, uint8_t flags);
    void begin(std::string_view name, bool array, bool ranged, uint64_t offset, uint64_t length);
    void open(Pending p);

    // The mark's style and flags on `it`, then cleared
    void applyMark(Item& it);

    TreeRecord& r_;
    std::vector<Pending> open_;
    bool done_ = false;
    bool detached_ = false;
    bool scalarRoot_ = false;
    uint16_t style_ = 0;
    uint8_t flags_ = 0;
    Item item_;
    bool inString_ = false;
    Item stringItem_;
    std::string buf_;
};

// The bytes [p, p + n) are valid UTF-8 (no overlongs, surrogates, or code points past U+10FFFF)
bool validUtf8(const uint8_t* p, size_t n);
inline bool validUtf8(std::string_view s) {
    return validUtf8(reinterpret_cast<const uint8_t*>(s.data()), s.size());
}

} // namespace bineye::record
