#pragma once
// Parse YAML's indexer (task 124; ENGINE.md, "Parse YAML"): YAML 1.2 text into a record
// (record.h), through rapidyaml's parse engine (ryml 0.16, vcpkg) with an event handler of our
// own, its scalar filtering off, so every scalar it reports is a range of the input, never a
// rewritten copy. The record's items are written as each container closes, as Parse JSON's are.
//
// - **The input** is copied once into one buffer (ryml parses a contiguous buffer, in one go),
//   a megabyte a step. UTF-8 (a UTF-8 BOM is skipped); a UTF-16 or UTF-32 BOM, or the zero bytes
//   of either, is refused with a reason that names Decode text, as is invalid UTF-8.
// - **Documents:** the first (the root is its value), or all (the root is an array of them, with
//   no bytes of its own). The trailer counts them either way.
// - **The core schema** (YAML 1.2.2 10.3): a plain scalar is null, a bool, an int, a float or a
//   string; quoted and block scalars are strings. The standard tags (!!str, !!int, !!float,
//   !!bool, !!null, !!map, !!seq) apply; any other tag is kept as a flag and the value read as
//   written.
// - **Anchors and aliases:** an alias is an item (Kind::Alias) whose `first` is a copy of its
//   anchor's item, written as the anchor's node completes, so it always comes before the alias.
//   An alias inside its own anchor is refused, with its path.
// - **Keys:** a scalar key is named by its text; a key that is a mapping or a sequence keeps its
//   range, flagged kComplexKey. Duplicate names are kept and flagged, as JSON's.
// - **Errors** are ParseErrors with the line, the column (in characters) and the byte offset.
#include "comments.h"
#include "parse_error.h"
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <memory>
#include <string>

namespace bineye::record {

struct YamlOptions {
    uint32_t maxDepth = 512;
    uint64_t maxItems = 16u << 20;
    bool allDocuments = false;
    // Called every few thousand events while ryml parses (which it does in one go): it may throw
    // (a cancel)
    void (*check)(void*) = nullptr;
    void* checkArg = nullptr;
};

class YamlIndexer {
public:
    // `input` is the whole value; the items go to `out` after the input, which the op has
    // already appended
    YamlIndexer(const Rope& input, ChunkSink& out, YamlOptions opt);
    ~YamlIndexer();

    // Copies up to about `bytes` more of the input; once it's all here, parses it whole. True
    // when it's done (finish next)
    bool step(uint64_t bytes);
    // Writes the root and the trailer
    void finish();

    uint64_t position() const;
    uint64_t itemCount() const;
    uint32_t documents() const;
    // The comments (task 127), found once the parse is done: for the Comments output
    const CommentList& comments() const;

    struct Impl;

private:
    std::unique_ptr<Impl> impl_;
};

} // namespace bineye::record
