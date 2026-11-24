#pragma once
// The graph's JSON form (graph.h): what a host's page sends, and what the tests' scenarios use.
//
//   { "nodes": { "<id>": { "type": "input", "value": <value> },
//                "<id>": { "type": "op", "op": "<id>", "opVersion": 1, "params": {...},
//                          "bypass": false, "repeat": {...}, "limits": {...} } },
//     "wires": [ { "from": "<node>.<port>", "to": "<node>.<port or param>",
//                  "chip": { "id": "<node id>", "op": "<id>", "params": {...} } } ] }
//
// - An input's value is read by the caller's resolver: a host resolves its own forms (a file the
//   host handed over, bytes in the command), the tests theirs (generated values).
// - A parameter is a bool, a number, a string or { "hex": "..." } (bytes).
// - limits: { "outputBudget": { "ratio": r | null, "absolute": n | null }, "maxInput": n | null,
//   "time": ms | null }; a number raises (or lowers) the default, null is "no limit", and a limit
//   left out keeps the spec's default (bitsmixer-nodes.md 2.7).
// - A wire's chip is a converter on the wire (1.2): an op node of its own, marked chip.
// - repeat (task 123): { "until": "fails" | "same" | "count", "max": n, "text": bool,
//   "pass": "last" | n, "maxSize": bytes }, each optional (fails, 64, false, last, the default
//   size limit: task 123 fix 1); null or absent: off.
// - Edits: { "setParam": { node, param, value } }, { "resetParam": { node, param } },
//   { "connect": { from, to } }, { "disconnect": { to } }, { "addNode": { id, ...node, wires } },
//   { "removeNode": id }, { "setBypass": { node, bypass } }, { "setLimits": { node, limits } },
//   { "setInput": { node, value } }, { "setRepeat": { node, repeat } } (repeat: null for off).
//
// Malformed JSON is refused with FormError (the host's command fails, nothing else); a graph the
// engine refuses throws OpError (graph.h).
#include "engine/graph.h"

#include <nlohmann/json.hpp>

#include <functional>
#include <memory>
#include <stdexcept>
#include <string>

namespace bineye::bitsmixer {

// The JSON doesn't have the graph form's shape
struct FormError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

// Makes an input node's value from its JSON (the node's "value", with "valueType" when the node
// has one): nullptr or a throw refuses it
using InputResolver = std::function<std::shared_ptr<const InputValue>(const nlohmann::json& value)>;

RawParam readRawParam(const nlohmann::json& v);
NodeLimits readLimits(const nlohmann::json& v);
RepeatMode readRepeat(const nlohmann::json& v);
PortRef readPortRef(const std::string& s); // "node.port"
// Throws FormError on a malformed form, OpError when the graph is refused
Graph readGraph(const nlohmann::json& g, const InputResolver& inputs);
Edit readEdit(const nlohmann::json& e, const InputResolver& inputs);

} // namespace bineye::bitsmixer
