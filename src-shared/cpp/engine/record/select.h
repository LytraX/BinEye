#pragma once
// What the Tree monitor's pins share (task 120; UI.md, "Pins"): a JSONPath that must find one item
// of a record, and the record of an item's sub-tree. The pin ops (src-shared/ops/parse/path-*)
// turn the item into their type.
#include "jsonpath.h"
#include "record.h"

#include "core/chunk_sink.h"

#include <string>
#include <string_view>
#include <vector>

namespace bm::record {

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

} // namespace bm::record
