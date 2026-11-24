#pragma once
// What the Tree monitor's pins share (task 120; UI.md, "Pins"): a JSONPath that must find one item
// of a record, and the record of an item's sub-tree. The pin ops (src-shared/ops/parse/path-*)
// turn the item into their type.
#include "css_select.h"
#include "jsonpath.h"
#include "record.h"
#include "xpath.h"

#include "core/chunk_sink.h"

#include <string>
#include <string_view>
#include <vector>

namespace bineye::record {

// A pin's problem: one of the pin ops' errors and its values (a path error's position is in
// characters, 1-based)
struct SelectError {
    std::string name;
    std::vector<std::pair<std::string, std::string>> values;
};

// The query, checked; throws SelectError (the path's own errors)
std::shared_ptr<const jsonpath::Query> checkPath(std::string_view path);

// The one item the path finds: notFound when none, severalMatches when more (unless `first`,
// which takes the first). Throws SelectError
Item selectOne(const Reader& r, std::string_view path, bool first, uint64_t& index,
               const jsonpath::EvalLimits& limits);

// The record of an item's sub-tree: its bytes (shared, no copy), its items, a trailer
void writeSubRecord(const Reader& r, uint64_t item, ChunkSink& out);
// The same from an item read already (an XML match: a text over several items, task 125)
void writeSubRecord(const Reader& r, const Item& root, ChunkSink& out);

// ---- XPath, on an XML record (task 125) ---------------------------------------------------------

// The expression, checked; throws SelectError (its own errors, the position in characters)
std::shared_ptr<const xpath::Expr> checkXPath(std::string_view path);
// An XPath's error as a pin's (its position in characters)
SelectError selectError(const xpath::XPathError& e, std::string_view path);

// What a pin's XPath gives: one node, or a string, a number or a bool. A node-set of none is
// notFound, of several severalMatches (unless `first`, which takes the first in document order)
struct XmlPick {
    bool node = false;
    Item item;             // the node's item (Evaluation::matchItem)
    bool declared = true;  // false: xml's own namespace node, which no attribute declares
    const char* kind = ""; // the node's kind, or the value's type, for wrongKind
    xpath::Type type = xpath::Type::String;
    std::string text;  // string() of the result
    double number = 0; // number() of it
    bool boolean = false;
};
XmlPick selectXml(const Reader& r, std::string_view path, bool first,
                  const xpath::EvalLimits& limits);
// A pin's wrong kind on XML: what it found ("an element", "a number") and what it gives
[[noreturn]] void xmlWrongKind(const XmlPick& p, const char* want);

// ---- CSS selectors, on an HTML record (task 129)
// -------------------------------------------------

// The selector, checked; throws SelectError (its own errors, the position in characters). A `$`
// first is JSONPath's root, which CSS can't write (the root is `/`, XPath's)
std::shared_ptr<const css::SelectorList> checkCss(std::string_view text);
SelectError selectError(const css::CssError& e, std::string_view text);

} // namespace bineye::record
