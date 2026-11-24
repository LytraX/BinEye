#pragma once
// Parse TOML's parser (task 124; ENGINE.md, "Parse TOML"): TOML 1.0.0 text into a record
// (record.h). Our own, from the spec: its grammar is small, and its ranges are exact.
//
// - **In steps:** the input is copied into one buffer a megabyte a step, then parsed a few
//   statements at a time (a key/value pair, a table header), then written a few items at a time,
//   so a slice stays short and a cancel lands between steps.
// - **In memory first:** TOML's tables can be defined out of order (`[a.b]` after `[c]`, dotted
//   keys, `[[arrays]]`), so the tree is built whole, then its items are written, each container's
//   children as one run before it.
// - **Ranges:** a value is its own text (a string with its quotes); an array or an inline table
//   from its bracket to its closing one; a table from its name in the header (or the dotted key)
//   that defined it to the end of its section; an array of tables from its first header to its
//   last table's end; the root, the whole input.
// - **Kinds:** strings, integers (kInteger) and floats (inf and nan flagged kNonFinite), bools;
//   the four date-times are strings flagged with their kind (style::kDateMask).
// - **Errors** are ParseErrors with the line, the column (in characters) and the byte offset:
//   the grammar's, a key or a table defined twice (TOML refuses them), an inline table or a static
//   array extended later, an integer past 64 bits, a date that isn't one.
#include "comments.h"
#include "parse_error.h"
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <memory>

namespace bineye::record {

struct TomlOptions {
    uint32_t maxDepth = 512;
    uint64_t maxItems = 16u << 20;
};

class TomlIndexer {
public:
    // `input` is the whole value; the items go to `out` after the input, which the op has
    // already appended
    TomlIndexer(const Rope& input, ChunkSink& out, TomlOptions opt);
    ~TomlIndexer();

    // About `bytes` more of the work (copying, parsing, writing); true when it's done (finish
    // next)
    bool step(uint64_t bytes);
    // Writes the trailer
    void finish();

    uint64_t position() const;
    // The comments read (task 127), in file order: for the Comments output
    const CommentList& comments() const;

    struct Impl;

private:
    std::unique_ptr<Impl> impl_;
};

} // namespace bineye::record
