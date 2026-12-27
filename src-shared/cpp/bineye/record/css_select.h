#pragma once
// CSS selectors over an HTML record (ENGINE.md, "CSS selectors"): Query's language on
// HTML, as JSONPath is JSON's and XPath XML's. Own code, from Selectors Level 4 (W3C) and the HTML
// Standard's rules for matching (case, quirks mode).
//
// - **One parser** checks an expression as it's typed and runs it (the page's completion offers
//   its places). A refused expression is a CssError: its name (one of Query's and Check a path's
//   errors), the byte offset of the place, and values for its words.
// - **What it takes:** type and universal selectors, #id, .class, attribute selectors with every
//   operator (=, ~=, |=, ^=, $=, *=) and the i and s flags; the descendant, >, + and ~
//   combinators; :root, :empty, :first-child, :last-child, :only-child, :nth-child(An+B [of S]),
//   :nth-last-child, the -of-type ones, :not(), :is(), :where(), :has(), :scope (the root here)
//   and :lang(); selector lists, matched in document order without duplicates.
// - **Refused, with the reason:** pseudo-elements (`::before`: no node in the tree is one) and the
//   pseudo-classes that depend on a browser's state (:hover, :checked, :visited, ...);
//   namespace prefixes (`svg|rect`: none is bound; XPath has them).
// - **Matching as HTML's:** a type selector and an attribute's name match an HTML element's
//   ignoring ASCII case, any other element's exactly; class and id match exactly, ignoring ASCII
//   case in a quirks-mode document; the values of the attributes HTML lists (type, lang, rel,
//   ...) match ignoring ASCII case on HTML elements unless the `s` flag says otherwise.
// - **On an XML record** (a style sheet in an SVG): names match exactly, and a type selector an
//   element's name without its prefix.
// - **Elements only:** a selector selects elements, never an attribute or a text (XPath does).
// - **In steps** (Evaluation): the model (each element's parent, siblings and name) a few items a
//   step, then each element tested against the list; a cancel lands every 4096 steps, and the
//   steps are bounded (2^32), as XPath's.
#include "record.h"

#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::css {

struct CssError {
    std::string name;
    size_t pos = 0; // byte offset in the expression
    std::vector<std::pair<std::string, std::string>> values;
};

struct SelectorList;

// Parses a selector list; throws CssError. In a `still` picture nobody points at anything and
// nothing changes: a selector for that is no error there, it matches no element, and the others of
// its list count
std::shared_ptr<const SelectorList> parse(std::string_view text, bool still = false);

// Query's rule on an HTML record: an expression that starts with `/`, `(` or a function
// call (`count(`) is XPath; anything else is CSS (no CSS selector starts that way)
bool isXPath(std::string_view text);

struct EvalLimits {
    uint64_t maxSteps = 1ull << 32;
    uint64_t maxMatches = 16u << 20;
    void (*check)(void*) = nullptr;
    void* checkArg = nullptr;
};

class Evaluation {
public:
    // The reader and the selector must outlive it
    Evaluation(std::shared_ptr<const SelectorList> s, const record::Reader& r,
               const EvalLimits& limits = {});
    ~Evaluation();
    Evaluation(const Evaluation&) = delete;
    Evaluation& operator=(const Evaluation&) = delete;

    // About `steps` of work; true once done. Throws CssError (cssTooMany, cssMaxResults)
    bool step(uint64_t steps);
    bool done() const;
    uint64_t steps() const;
    // Once done: the matched elements' items, in document order
    const std::vector<uint32_t>& matches() const;
    // An element's place among its parent's elements, 1-based, from the root (/1/2/3): the tests'
    const std::vector<uint32_t>& elements() const;

private:
    friend class Matcher;
    struct State;
    std::unique_ptr<State> s_;
};

// A selector of a list as a style sheet needs it
struct Weight {
    uint32_t specificity = 0; // Selectors 4, 17: ids, then classes, then types, 10 bits each
    size_t compounds = 0;
    // What an element must have for it: '#' an id, '.' a class, 'e' a name; 0: nothing by name
    char kind = 0;
    std::string name;
};
std::vector<Weight> weigh(const SelectorList& s);

// A document's elements to try one selector at a time on. An element goes by its place among all
// of them, in document order
class Matcher {
public:
    Matcher(const record::Reader& r, const EvalLimits& limits);
    ~Matcher();
    Matcher(const Matcher&) = delete;
    Matcher& operator=(const Matcher&) = delete;

    // About `steps` of making it ready; true once it is. Both throw CssError (cssTooMany)
    bool step(uint64_t steps);
    // All it took so far, and how many more it may take from here on
    uint64_t steps() const;
    void allow(uint64_t steps);
    bool matches(const SelectorList& s, size_t which, uint32_t element);

private:
    std::unique_ptr<Evaluation::State> s_;
};

std::unique_ptr<Evaluation> evaluate(std::shared_ptr<const SelectorList> s, const record::Reader& r,
                                     const EvalLimits& limits = {});

} // namespace bineye::css
