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
// - An input with "secret": true is one: what is made with it is covered (engine/cover.h). Only on
//   the sheet, never in a definition. A host's value { "missing": "<name>" } is one that nobody
//   typed yet: what reads it fails with secretMissing.
// - A parameter is a bool, a number, a string or { "hex": "..." } (bytes).
// - limits: { "outputBudget": { "ratio": r | null, "absolute": n | null }, "maxInput": n | null,
//   "time": ms | null }; a number raises (or lowers) the default, null is "no limit", and a limit
//   left out keeps the spec's default (bitsmixer-nodes.md 2.7).
// - A wire's chip is a converter on the wire (1.2): an op node of its own, marked chip.
// - repeat: { "until": "fails" | "same" | "count", "max": n, "text": bool,
//   "pass": "last" | n, "maxSize": bytes }, each optional (fails, 64, false, last, the default
//   size limit); null or absent: off.
// - noValue: [ "<port or param>" ] of an op or an instance, optional: the ports a wire comes into
//   whose source gives no value and isn't in the graph. The node fails with inputMissing, unless
//   the port is absentWhenFailed; an instance's port doesn't take its default.
// - refused: { "error": "<an engine error's name>", "values"?: { ... } } of an op or an instance,
//   optional: the node gives no value, for this reason. A wire of the document whose types don't
//   hold isn't in the graph, as no edit could bring it there: its reader has the port in noValue,
//   so it's never run, and says this instead of inputMissing.
// - Edits: { "setParam": { node, param, value } }, { "resetParam": { node, param } },
//   { "connect": { from, to } }, { "disconnect": { to } }, { "addNode": { id, ...node, wires } },
//   { "removeNode": id }, { "setBypass": { node, bypass } }, { "setLimits": { node, limits } },
//   { "setInput": { node, value } }, { "setRepeat": { node, repeat } } (repeat: null for off).
// - Chains (bitsmixer-chains.md 3.7; engine/chain.h runs them):
//     "chains": { "<name>": { "id"?: "<chain id>", "nodes": {...}, "wires": [...],
//                 "outputs": [ { "port": "o1", "from"?: "<node>.<port>", "valueType": "bytes" } ],
//                 "params": [ { "id": "p1", "targets": [ "<node>.<param>" ] } ],
//                 "pair": { "from": "i1", "to": "o1" } | null } }
//   A definition's nodes are a sheet's, and { "type": "chainInput", "port": "i1", "valueType",
//   "default"?: <value> | null, "defaultFrom"?: "node.port" }. An instance: { "type": "chain",
//   "chain": "<name>", "params": { "p1": <value> }, "bypass", "repeat", "limits" }; its wires name
//   its ports
//   ("n5.i1", "n5.o1", a wired promoted parameter "n5.p1"). The name is the page's hash, opaque
//   here; `id`, when given, is the chain's own (a cycle is by id). A type is bytes, text, number,
//   bool, record or list<T>; a scalar default carries its own valueType. A list default
//   reads a list.make.lines op fed by a constant text input. An unwired output omits from.
//   Edits: { "setChain": { hash, chain } } (adds a definition, or replaces one),
//   { "dropChain": "<hash>" }, { "setNodeChain": { node, chain, wires } } (an instance's new
//   version, and the wires it keeps; its other wires go).
// - A node's id has no "/": an inner node's id is a path ("n5/n2").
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
using InputResolver = std::function<std::shared_ptr<const InputValue>(const nlohmann::json& value,
                                                                      const NodeId& node)>;

RawParam readRawParam(const nlohmann::json& v);
NodeLimits readLimits(const nlohmann::json& v);
RepeatMode readRepeat(const nlohmann::json& v);
PortRef readPortRef(const std::string& s); // "node.port"
struct Request;

// A request's or a write's "shown" and "runCovered" (Request), when it has them
void readCoverOptions(const nlohmann::json& form, Request& request);
// Throws FormError on a malformed form, OpError when the graph is refused
Graph readGraph(const nlohmann::json& g, const InputResolver& inputs);
Edit readEdit(const nlohmann::json& e, const InputResolver& inputs);

} // namespace bineye::bitsmixer
