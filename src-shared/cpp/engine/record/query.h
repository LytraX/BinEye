#pragma once
// A JSONPath query's result as a record (task 121; ENGINE.md, "Query"): the Query node's output,
// a tree whose root is an array of the matches, in the query's order.
//
// Nothing of the input is copied. The output is the input record's bytes, shared (its source and
// its items: ChunkSink::appendShared), then one run of match items and a root, then a trailer:
//
//   [ the input's source ][ the input's items ][ a match item each ][ the root ][ the trailer ]
//
// - **A match item** is the matched item itself, with its name taken off (an array's item has
//   none): the same kind, flags, offset, length, count and first child. Its children are the
//   input's items, at the same indexes (the input's items keep theirs), so a match's sub-tree is
//   there with nothing written: 32 bytes a match.
// - **The root** is an array of the matches, flagged kSynthetic: it has no bytes of its own
//   (offset and length 0), so Format writes its brackets and commas, and a pin of `$` takes the
//   whole source.
// - **The trailer** is the input's, with the new counts and root and one more level of nesting.
//
// A run in steps: the evaluation (jsonpath::Evaluation) stops anywhere in a long selector, then
// the matches are written a run at a time.
#include "jsonpath.h"
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <memory>
#include <string>

namespace bm::record {

class QueryRun {
public:
    // The reader's record and the query must outlive the run
    QueryRun(const Reader& r, std::shared_ptr<const jsonpath::Query> q,
             const jsonpath::EvalLimits& limits);
    ~QueryRun();

    // About `steps` of work (the evaluation's steps; a match written counts as one); true once
    // the record is written to `out`. Throws jsonpath::PathError (the limits: pathTooMany,
    // pathMaxResults), or the sink's own errors.
    bool step(uint64_t steps, ChunkSink& out);
    // Once done
    uint64_t matches() const { return matches_; }

private:
    const Reader& r_;
    jsonpath::Evaluation eval_;
    bool evaluated_ = false;
    uint64_t written_ = 0;
    uint64_t matches_ = 0;
};

} // namespace bm::record
