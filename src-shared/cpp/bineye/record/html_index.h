#pragma once
// Parse HTML's parser (task 129; ENGINE.md, "Parse HTML"): the WHATWG HTML Standard's parsing
// algorithm (13.2) into a record (record.h, format 5). Our own, from the spec: no library, so
// every node's range is exact and the parse runs in steps.
//
// - **As browsers parse:** the tokenizer (html_tokenizer.h) and the tree construction with its
//   insertion modes, the adoption agency, foster parenting and the implied elements. **Nothing is
//   refused for being malformed:** the spec recovers from every parse error, and so does this; the
//   errors are kept beside the tree (record.h, HtmlError). **The scripting flag is off** (nothing
//   runs), so <noscript>'s content is markup; nothing is fetched, run or applied.
// - **The tree is built, then written:** the spec's tree changes as it's built (foster parenting
//   inserts before a table, the adoption agency moves nodes), so it's built in memory first, a few
//   tokens a step, then written as items, children before their parent, a few nodes a step.
// - **Ranges:** an element from its start tag's `<` to its end tag's `>` (or to the token that
//   closed it, or the end); an implied element empty where it was inserted; a node the tree moves
//   keeps its own bytes (kHtmlMoved), and a copy of a formatting element its start tag's
//   (kHtmlCopy); a text the bytes of its characters, contiguous: characters the tree joins from
//   two places are two text items side by side, which XPath reads as one text node.
// - **Encodings:** UTF-8 (its BOM skipped) and UTF-16 with a BOM. Bytes that are UTF-8 are read as
//   UTF-8 whatever a <meta charset> says, with the name kept for the op's note; bytes that aren't
//   are refused, with Decode text as the way round it.
#include "comments.h"
#include "parse_error.h"
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <memory>

namespace bineye::record {

struct HtmlOptions {
    uint32_t maxDepth = 512;
    uint64_t maxItems = 16u << 20;
};

class HtmlIndexer {
public:
    // `input` is the whole value; the items go to `out` after the input, which the op has
    // already appended
    HtmlIndexer(const Rope& input, ChunkSink& out, HtmlOptions opt);
    ~HtmlIndexer();

    // About `bytes` more of the work; true when it's done (finish next)
    bool step(uint64_t bytes);
    // Writes the parse errors' table and the trailer
    void finish();

    uint64_t position() const;
    // The comments (task 127), in file order, and the trailer's UTF-16 flags: for the Comments
    // output
    const CommentList& comments() const;
    uint32_t trailerFlags() const;
    uint64_t items() const;
    uint32_t errors() const;

    struct Impl;

private:
    std::unique_ptr<Impl> impl_;
};

} // namespace bineye::record
