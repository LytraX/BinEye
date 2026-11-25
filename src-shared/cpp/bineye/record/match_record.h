#pragma once
// A record of matches (task 132; ENGINE.md, "Find all's Matches"): Find all's and Find bytes'
// Matches output, in Query's shape, so the Tree view, pins, Query, Format JSON and highlighting
// work on it as on a query's matches.
//
//   [ the input's bytes, shared (no copy) ]
//   [ the block: each match's members as JSON text, "text":"…","start":3,"end":7,"1":"…", ]
//   [ the members' items, a match's together ][ the matches' items ][ the root ][ the trailer ]
//
// - A JSON record (format 1, layout version 1): every reader reads it already.
// - The root is a synthetic array of the matches, in the order found.
// - Each match is an object whose range is its match in the input, so a row highlights the
//   match's bytes in the input's views. Its members are in the block after the input, as JSON
//   text, so their names and values read as any JSON record's do (a string's escapes, a
//   number's digits). A member's range is in the block, past the input's end.
// - Its children aren't inside its range, so the trailer says kTrailerScattered: a record made
//   from one of its items (a pin, writeSubRecord) shares the whole source, as a synthetic root's
//   does.
#include "core/chunk_sink.h"
#include "core/rope.h"
#include "record/record.h"

#include <cstdint>
#include <memory>
#include <string>
#include <string_view>

namespace bineye::record {

class MatchRecord {
public:
    // `budget`: the most bytes the record may add of its own (the block and the items)
    MatchRecord(Store& store, const Rope& source, uint64_t budget);
    ~MatchRecord();

    // A match: the bytes [offset, offset + length) of the source
    void beginMatch(uint64_t offset, uint64_t length);
    // Its members, in order: a string (JSON-quoted in the block), a whole number, true or false
    // (task 141), null
    void string(std::string_view name, std::string_view utf8);
    void number(std::string_view name, uint64_t n);
    void boolean(std::string_view name, bool b);
    void null(std::string_view name);
    void endMatch();
    uint64_t matches() const { return matches_; }

    // The record, into `out`
    void finish(ChunkSink& out);

private:
    void member(std::string_view name, Kind kind, const std::string& value, uint8_t flags);

    Rope source_;
    std::unique_ptr<ChunkSink> block_, members_, objects_;
    uint64_t blockSize_ = 0, memberCount_ = 0, matches_ = 0;
    uint64_t matchOffset_ = 0, matchLength_ = 0, matchFirst_ = 0;
    uint32_t matchMembers_ = 0;
    std::string buf_;
};

} // namespace bineye::record
