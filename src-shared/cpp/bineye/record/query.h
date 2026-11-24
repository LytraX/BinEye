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
#include "css_select.h"
#include "jsonpath.h"
#include "record.h"
#include "xpath.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <memory>
#include <string>

namespace bineye::record {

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
    // Once evaluated: match k's item, as the record has it (Values, task 131)
    Item match(uint64_t k) const { return r_.item(eval_.item(static_cast<size_t>(k))); }

private:
    const Reader& r_;
    jsonpath::Evaluation eval_;
    bool evaluated_ = false;
    uint64_t written_ = 0;
    uint64_t matches_ = 0;
};

// XPath's result on an XML record (task 125): a node-set as the matches' record above (each
// node's item: a text over several items one text item over them all, a namespace node the
// attribute that declared it, xml's own an empty string), in document order. A string, a number
// or a bool is a record of one item: the source, then the value's text (in the source's
// encoding), the item (a string, a number or true/false, its text that text), the trailer.
class XPathQueryRun {
public:
    // The reader's record and the expression must outlive the run; `maxMatches`: past it,
    // xpath::XPathError{"xpathMaxResults"}
    XPathQueryRun(const Reader& r, std::shared_ptr<const xpath::Expr> e,
                  const xpath::EvalLimits& limits, uint64_t maxMatches);
    ~XPathQueryRun();

    bool step(uint64_t steps, ChunkSink& out);
    // Once done: the node-set's size, or 1
    uint64_t matches() const { return matches_; }
    // Once evaluated (Values, task 131): a node-set, or a string, a number or a bool; match k's
    // item and its string-value; a value's text (its string())
    bool nodeSet() const { return eval_.type() == xpath::Type::NodeSet; }
    Item match(uint64_t k) const {
        bool declared = true;
        return eval_.matchItem(eval_.nodes()[static_cast<size_t>(k)], declared);
    }
    std::string matchText(uint64_t k) const {
        return eval_.stringValue(eval_.nodes()[static_cast<size_t>(k)]);
    }
    std::string valueText() const { return eval_.string(); }
    xpath::Type valueType() const { return eval_.type(); }

private:
    void writeValue(ChunkSink& out);
    const Reader& r_;
    xpath::Evaluation eval_;
    uint64_t max_;
    bool evaluated_ = false;
    uint64_t written_ = 0;
    uint64_t matches_ = 0;
};

// CSS selectors' result on an HTML record (task 129): the matched elements' record, as XPath's
// node-set is written (each element's own item, in document order), and their count
class CssQueryRun {
public:
    // The reader's record and the selector must outlive the run; `maxMatches`: past it,
    // css::CssError{"cssMaxResults"}
    CssQueryRun(const Reader& r, std::shared_ptr<const css::SelectorList> s,
                const css::EvalLimits& limits);
    ~CssQueryRun();

    bool step(uint64_t steps, ChunkSink& out);
    uint64_t matches() const { return matches_; }
    // Once evaluated: match k's element (Values, task 131)
    Item match(uint64_t k) const { return r_.rawItem(eval_.matches()[static_cast<size_t>(k)]); }

private:
    const Reader& r_;
    css::Evaluation eval_;
    bool evaluated_ = false;
    uint64_t written_ = 0;
    uint64_t matches_ = 0;
};

} // namespace bineye::record
