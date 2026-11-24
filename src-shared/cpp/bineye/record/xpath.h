#pragma once
// XPath 1.0 over an XML record (task 125; ENGINE.md, "XPath"): the Query node's language on XML,
// and the pins' path. Own code, from the W3C Recommendation of 16 November 1999: every axis, node
// tests, predicates, the four types (node-set, string, number, boolean) and their conversions,
// the operators, and the core function library.
//
// - **One parser** checks an expression as it's typed, offers completion its places (the page) and
//   runs it. A refused expression is an XPathError: its name (one of the pin ops' and Query's
//   errors), the byte offset of the place, and values for its words.
// - **The data model** is XML's, read from the record: the root node (the document; a record whose
//   root isn't one, such as a sub-record or a query's matches, gets a root node above it),
//   elements, attributes (xmlns declarations aren't attributes: they're namespace nodes), text
//   (every adjacent text and CDATA section as one node, as 5.7 says), comments, processing
//   instructions and namespace nodes. The doctype isn't a node. White space between elements is
//   text, as the spec has it.
// - **Namespaces:** a prefix in the expression is the one the document declares for it (the first
//   declaration of it in document order); an unprefixed name in an element test is in the default
//   element namespace, the root element's default namespace (XPath 2.0's rule for the static
//   context), so `/project/version` finds a Maven pom.xml's version. An attribute's unprefixed name
//   is in no namespace. `local-name()`, `namespace-uri()` and `name()` are as the spec says.
// - **Variables:** none is bound, so `$x` is refused as it's parsed.
// - **Bounded:** a node-set's size (16 M), the steps (2^32), the nesting of the expression (64);
//   a cancel lands every 4096 steps (EvalLimits::check).
// - **In steps** (Evaluation): every path that isn't inside a predicate runs in steps, its place
//   kept between calls (a step's context node, its axis walked part way, a predicate's candidate);
//   a predicate's test on one node runs whole, as JSONPath's filter does.
#include "record.h"

#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::xpath {

struct XPathError {
    std::string name;
    size_t pos = 0; // byte offset in the expression
    std::vector<std::pair<std::string, std::string>> values;
};

struct Expr;

// Parses an expression (XPath 1.0's [14] Expr); throws XPathError
std::shared_ptr<const Expr> parse(std::string_view text);

// The 1-based character position of a byte offset (an error's words)
size_t charPosition(std::string_view text, size_t byteOffset);

enum class Type : uint8_t { NodeSet, String, Number, Boolean };

// A node: an item of the record, or a namespace node (ns > 0: the element's in-scope namespace
// number ns - 1); the root node above a record whose root isn't a document is item = itemCount
struct Node {
    uint32_t item = 0;
    uint32_t ns = 0;
    bool operator==(const Node& o) const { return item == o.item && ns == o.ns; }
};

struct EvalLimits {
    uint64_t maxNodes = 16u << 20;
    uint64_t maxSteps = 1ull << 32;
    // Called now and then; throws to stop (a cancel)
    void (*check)(void*) = nullptr;
    void* checkArg = nullptr;
};

// XPath's number as a string (4.2 string()): NaN, Infinity, -Infinity, an integer with no point,
// else the shortest decimal that reads back as the number, with no exponent
std::string numberToString(double d);
// A string as a number (4.4 number()): optional white space, an optional minus, digits with an
// optional point; anything else is NaN
double stringToNumber(std::string_view s);

class Evaluation {
public:
    // The reader and the expression must outlive it
    Evaluation(std::shared_ptr<const Expr> e, const record::Reader& r,
               const EvalLimits& limits = {});
    ~Evaluation();
    Evaluation(const Evaluation&) = delete;
    Evaluation& operator=(const Evaluation&) = delete;

    // About `steps` of work (a node looked at, a predicate's test); true once done. Throws
    // XPathError (the limits: xpathTooMany; a type: xpathNotNodeSet; xpathUnboundPrefix)
    bool step(uint64_t steps);
    bool done() const;
    uint64_t steps() const;

    // Once done: the result
    Type type() const;
    const std::vector<Node>& nodes() const; // in document order
    std::string string() const;             // string() of the result
    double number() const;                  // number() of the result
    bool boolean() const;                   // boolean() of the result

    // A node's string-value, and its kind's name (a pin's wrong kind)
    std::string stringValue(const Node& n) const;
    const char* kindName(const Node& n) const;
    // The item a match is written as (Query's matches, a pin's sub-record and bytes): the item
    // itself; a text node of several items one text over them all (style kXmlMixed); a namespace
    // node the attribute that declared it (none for xml's own: `declared` false)
    record::Item matchItem(const Node& n, bool& declared) const;
    // The XPath location path of a node from the root, one node a step: /a/b[2]/@id (the Tree
    // view writes its own; the tests compare the two)
    std::string pathOf(const Node& n) const;
    // A node as the tests write it: its place among its parent's children, 1-based, from the
    // root (/2/1/3), an attribute @name, a namespace node #ns:prefix
    std::string indexPath(const Node& n) const;

private:
    struct State;
    std::unique_ptr<State> s_;
};

// Runs an expression whole; the same result as an Evaluation stepped to its end
std::unique_ptr<Evaluation> evaluate(std::shared_ptr<const Expr> e, const record::Reader& r,
                                     const EvalLimits& limits = {});

} // namespace bineye::xpath
