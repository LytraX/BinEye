#pragma once
// JSONPath (RFC 9535) over a record (record.h): the engine's library, used by the Tree monitor's
// pins and by the Query node. Own code, from the RFC's grammar and semantics:
// the selectors (name, wildcard, index, slice, filter), the descendant segment, filter expressions
// and the functions length, count, value, match and search.
//
// - match and search take an I-Regexp (RFC 9485), checked and run by RE2
//   (regex::fromIRegexp): a pattern that isn't an I-Regexp, or a non-string argument, makes them
//   false, as RFC 9535 2.4.6 says. pathFunctionLater, their refusal before, is no longer given.
// - Duplicate names (RFC 8259 allows them, RFC 9535 leaves them open): a name selector finds the
//   last member of that name, as JavaScript's and Python's JSON readers keep the last; a wildcard
//   and the descendant segment see every member as written.
// - Numbers compare as binary64, as most JSON readers read them; a string compares by code points.
// - A refused query is a PathError: its name (one of the pin ops' errors), the byte offset of the
//   place, and values for its words.
#include "record.h"

#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::jsonpath {

struct PathError {
    std::string name;
    size_t pos = 0; // byte offset in the query
    std::vector<std::pair<std::string, std::string>> values;
};

struct Query;

// Parses a query (RFC 9535 2.1's jsonpath-query); throws PathError
std::shared_ptr<const Query> parse(std::string_view text);

// A query whose last segment is a child segment of one name selector (`$.a.b`, `$..x['b']`): the
// query without that segment, and the name. False for any other query (`$`, `$.a[0]`, `$..b`,
// `$.a['b','c']`)
bool splitLastName(const Query& q, std::shared_ptr<const Query>& parent, std::string& name);

// The 1-based character position of a byte offset in the query (a PathError's words)
size_t charPosition(std::string_view text, size_t byteOffset);

struct Match {
    uint64_t item = 0;
    std::string path; // the normalized path (RFC 9535 2.7), when asked for
};

struct EvalLimits {
    uint64_t maxNodes = 16u << 20; // a nodelist's size
    uint64_t maxSteps = 1ull << 32;
    // The query's results (its last nodelist): past it, PathError{"pathMaxResults"} (the Query
    // node's match limit)
    uint64_t maxResults = UINT64_MAX;
    // Called now and then; throws to stop (a cancel)
    void (*check)(void*) = nullptr;
    void* checkArg = nullptr;
};

// The nodes a query selects from the record's root, in RFC 9535's order. Throws
// PathError{"pathTooMany"} past maxNodes or maxSteps.
std::vector<Match> evaluate(const Query& q, const record::Reader& r, bool paths,
                            const EvalLimits& limits = {});

// The same, in steps (the Query node runs in the evaluator's slices, so a newer
// expression cancels an older run between them on the web's one thread). step() goes on for
// about `steps` of work (one step: a child looked at, a filter's test, a value compared) and
// returns true once the query is done; a long selector (a wildcard or a filter over a million
// items, a descendant walk) stops anywhere inside and goes on from there. A filter's test on one
// item runs whole. The results are the same as evaluate()'s, whatever the budget. The reader and
// the query must outlive it.
class Evaluation {
public:
    Evaluation(std::shared_ptr<const Query> q, const record::Reader& r, bool paths,
               const EvalLimits& limits = {});
    ~Evaluation();
    Evaluation(const Evaluation&) = delete;
    Evaluation& operator=(const Evaluation&) = delete;

    bool step(uint64_t steps);
    bool done() const;
    uint64_t steps() const; // done so far
    // Once done: the results, in RFC 9535's order
    size_t size() const;
    uint64_t item(size_t i) const;
    std::string path(size_t i) const; // its normalized path, when asked for

private:
    struct State;
    std::unique_ptr<State> s_;
};

} // namespace bineye::jsonpath
