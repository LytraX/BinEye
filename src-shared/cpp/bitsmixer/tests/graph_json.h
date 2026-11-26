#pragma once
// The graph's JSON form, for the tests (session/graph_form.h has the form itself; the tests add
// their own input values):
//
//   { "nodes": { "<id>": { "type": "input", "value": <value> },
//                "<id>": { "type": "op", "op": "<id>", "opVersion": 1, "params": {...},
//                          "bypass": false, "limits": {...} } },
//     "wires": [ { "from": "<node>.<port>", "to": "<node>.<port or param>",
//                  "chip": { "id": "<node id>", "op": "<id>", "params": {...} } } ] }
//
// - A value is a vectors value (text, hex, base64, generate), or "lazy": { "pattern", "size",
//   "seed" }: a generated value read on demand (GeneratedSource), so a 2 GiB input costs nothing
//   until it's read.
// - limits: { "outputBudget": { "ratio": r | null, "absolute": n | null }, "maxInput": n | null,
//   "time": ms | null }; a number raises (or lowers) the default, null is "no limit", and a limit
//   left out keeps the spec's default (bitsmixer-nodes.md 2.7).
// - A wire's chip is a converter on the wire (1.2): an op node of its own, marked chip.
#include "engine/graph.h"
#include "session/graph_form.h"

#include <nlohmann/json.hpp>

#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

// A value generated on demand, seekable: "counter" (byte i is i mod 256), "mix" (each 8-byte word
// i is splitmix64(seed + i), little-endian) and "base64" (the standard Base64 text of "mix", no
// line breaks). scripts/bitsmixer/graph-oracle.mjs makes the same bytes.
class GeneratedSource : public ChunkSource {
public:
    // `before` and `after` (task 147): bytes as they are around the generated ones (an archive's
    // headers around an entry of more than 4 GiB); size() is the whole
    GeneratedSource(std::string pattern, uint64_t size, uint64_t seed,
                    std::vector<uint8_t> before = {}, std::vector<uint8_t> after = {});
    uint64_t size() const override { return before_.size() + size_ + after_.size(); }
    bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override;
    static void fill(const std::string& pattern, uint64_t seed, uint64_t offset, uint8_t* dst,
                     size_t n);

private:
    std::string pattern_;
    uint64_t size_, seed_;
    std::vector<uint8_t> before_, after_;
};

std::shared_ptr<const InputValue> readInputValue(Store& store, const nlohmann::json& v);
// Throws OpError when the graph is refused
Graph readGraph(Store& store, const nlohmann::json& g);
Edit readEdit(Store& store, const nlohmann::json& e);

} // namespace bineye::bitsmixer::test
