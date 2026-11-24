#pragma once
// A file's comments, kept by its parser beside the data (task 127; ENGINE.md, "Comments"): never
// as items of the tree (JSONPath, XPath, the pins, Query and Format never see them), but as
//   - the comment table after the main record's items (record.h, Comment), for the Tree view's
//     comment rows (JSONC, JSON5, YAML, TOML; XML has its comment nodes instead);
//   - each parser's Comments output: a record whose root is a synthetic array of the comments as
//     strings, in file order, each with its range (Query's matches' shape: a Tree view, pins,
//     counts and highlighting work on it).
// Both are written in the parser's own run, from what it found: no second parse.
#include "parse_error.h"
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <vector>

namespace bineye::record {

// The comments a parser finds, in file order
class CommentList {
public:
    // At most `limit` (the parser's Most values): one more is a ParseError limitComments
    explicit CommentList(uint64_t limit = UINT64_MAX) : limit_(limit) {}

    // A comment of `kind` at [offset, offset + length), its markers included
    void add(uint64_t offset, uint64_t length, uint8_t kind);
    // HTML's (task 129): its markers' lengths given, in characters (`<!-->`, `<!x>`, `</3>`, an
    // unclosed one)
    void add(uint64_t offset, uint64_t length, uint8_t kind, uint8_t head, uint8_t tail);
    // Put in file order (a parser that finds them out of order)
    void sort();

    const std::vector<Comment>& all() const { return list_; }
    size_t size() const { return list_.size(); }
    bool empty() const { return list_.empty(); }

    // The table, after the main record's items (its count goes in the trailer: Trailer::comments)
    void writeTable(ChunkSink& out) const;

private:
    std::vector<Comment> list_;
    uint64_t limit_;
};

// The Comments output: `source` shared, a string item a comment (an XML Comment node in XML), the
// synthetic array of them, the trailer (`format`, `dialect`, XML's UTF-16 flags in `flags`)
void writeCommentsRecord(const Rope& source, const std::vector<Comment>& comments, uint16_t format,
                         uint8_t dialect, uint32_t flags, ChunkSink& out);

} // namespace bineye::record
