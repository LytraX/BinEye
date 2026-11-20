#pragma once
// JSONPath (RFC 9535) over a record (record.h): the engine's library, used by the Tree monitor's
// pins now and by the Query node later (task 121). Own code, from the RFC's grammar and semantics:
// the selectors (name, wildcard, index, slice, filter), the descendant segment, filter expressions
// and the functions length, count and value.
//
// - match and search need I-Regexp (RFC 9485), which waits for the regex engine (batch 2b): a
//   query that calls them is refused with pathFunctionLater, never run otherwise.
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

namespace bm::jsonpath {

struct PathError {
    std::string name;
    size_t pos = 0; // byte offset in the query
    std::vector<std::pair<std::string, std::string>> values;
};

struct Query;

// Parses a query (RFC 9535 2.1's jsonpath-query); throws PathError
std::shared_ptr<const Query> parse(std::string_view text);

// The 1-based character position of a byte offset in the query (a PathError's words)
size_t charPosition(std::string_view text, size_t byteOffset);

struct Match {
    uint64_t item = 0;
    std::string path; // the normalized path (RFC 9535 2.7), when asked for
};

struct EvalLimits {
    uint64_t maxNodes = 16u << 20; // a nodelist's size
    uint64_t maxSteps = 1ull << 32;
    // Called now and then; throws to stop (a cancel)
    void (*check)(void*) = nullptr;
    void* checkArg = nullptr;
};

// The nodes a query selects from the record's root, in RFC 9535's order. Throws
// PathError{"pathTooMany"} past maxNodes or maxSteps.
std::vector<Match> evaluate(const Query& q, const record::Reader& r, bool paths,
                            const EvalLimits& limits = {});

} // namespace bm::jsonpath
