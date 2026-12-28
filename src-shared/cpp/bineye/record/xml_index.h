#pragma once
// Parse XML's parser (ENGINE.md, "Parse XML"): XML 1.0 (fifth edition) with Namespaces
// in XML 1.0 (third edition) into a record (record.h). Our own, from the specs: no library, so
// every node's range is exact and the parse runs in steps.
//
// - **The data model is XML's,** not mapped onto JSON's: elements, attributes, text, CDATA
//   sections, comments, processing instructions and the doctype are kinds of their own (record.h).
//   An element's children are its attributes, then its content in document order; the record's
//   root is the document. White space between elements is kept as text (flagged), as XPath sees it.
// - **In steps:** the input is copied a megabyte a step, checked (UTF-8 and XML's characters) a
//   megabyte a step, then parsed a few constructs a step (a tag, a text, a comment). Items stream
//   out as each element closes, its children as one run before it.
// - **Encodings:** UTF-8 (its BOM skipped) and UTF-16 with a BOM (ranges of its UTF-16 bytes, the
//   trailer flagged). Bytes that are UTF-8 are read as UTF-8 whatever the declaration says: text
//   from Decode text is UTF-8 and keeps its old declaration, and the engine keys values by their
//   bytes, so a text wire can't be told from the same bytes on a bytes wire. Bytes that aren't
//   UTF-8 under a declaration of another encoding are refused with the way round it (Decode text
//   first).
// - **The DTD is read, never fetched:** the internal subset is checked and kept in the doctype's
//   item; its ATTLIST defaults are supplied (their bytes are in the subset) and its types say
//   which values collapse their spaces. **No entity it declares is expanded:** a reference to one
//   is refused with where it is (billion laughs and XXE can't happen), and no external DTD or
//   entity is ever loaded. A caller can ask for the text with its plain entities replaced instead
//   (`entityText`), to be read again.
// - **Errors** are ParseErrors with the line, the column (in characters) and the byte offset.
#include "comments.h"
#include "parse_error.h"
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <memory>

namespace bineye::record {

struct XmlOptions {
    uint32_t maxDepth = 512;
    uint64_t maxItems = 16u << 20;
    // The most bytes that references to entities of plain text (declared in the file, with no `&`
    // and no `<` in them) may come to, all together. 0: a reference to one is an error, too
    uint64_t entityText = 0;
};

class XmlIndexer {
public:
    // `input` is the whole value; the items go to `out` after the input, which the op has
    // already appended
    XmlIndexer(const Rope& input, ChunkSink& out, XmlOptions opt);
    ~XmlIndexer();

    // About `bytes` more of the work; true when it's done (finish next)
    bool step(uint64_t bytes);
    // Writes the trailer
    void finish();

    uint64_t position() const;
    // The comment nodes, in document order, and the trailer's UTF-16 flags: for the
    // Comments output
    const CommentList& comments() const;
    // Once done, with `entityText`: the text with those references replaced, as UTF-8 and without
    // its declaration. Empty when it has none; else the items aren't what the file says
    std::string takeExpanded();
    uint32_t trailerFlags() const;
    uint64_t items() const;

    struct Impl;

private:
    std::unique_ptr<Impl> impl_;
};

} // namespace bineye::record
