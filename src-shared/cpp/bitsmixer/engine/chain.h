#pragma once
// Chains (bitsmixer-chains.md 3.1): before the evaluator runs a graph, each instance on single
// values that doesn't repeat is inlined: replaced by its definition's nodes, and so on down the
// nesting. An instance that runs per item (a list into a single-value Chain input or a wired
// promoted parameter) or repeats stays one node of the expanded graph, a group node the evaluator
// runs as a group job (group.h); so does a bypassed instance, whose pair passes its input on. An
// inner node's id is its path through the instances ("n5/n2", "n5/n3/n1"), so a monitor inside an
// opened definition reads one instance's value by it. Across the boundary:
// - a Chain input dissolves into the wire the instance's port gets outside, or into its `default`
//   (an input node at the Chain input's path), or into nothing: its inner readers then have no
//   input, as any unwired port;
// - a Chain output is its inner source: what reads the instance's port reads that node;
// - a promoted parameter writes the instance's value into each target, and a wire into it goes into
//   each target's port;
// - the instance's time and output limits cap each inner node's (the smallest wins, nested
//   instances' too).
//
// So every inner node is an ordinary node of the expanded graph, keyed by its own recipe as any
// node is: two instances on the same inputs share their inner values, an edit inside one branch of
// a definition keeps the other branch's, and nothing is keyed by the chain as a whole.
//
// An instance on the sheet whose definition can't be expanded gives no value, kept in the expanded
// graph as a node with its reason (Node::failure), and the rest of the graph runs: a definition
// the graph doesn't have, in its tree too (chainUnknown); a chain inside itself by id, at any
// version (chainCycle); nesting past 16 (chainTooDeep); the expanded graph past 10,000 nodes
// (chainTooLarge, the instances taken in their ids' order; a group node's definition counts once,
// whatever its items); repeat or bypass on an instance whose definition has no pair (chainRepeat,
// chainBypass), or repeating until it fails a definition no input fails (repeatNeverFails).
#include "engine/graph.h"

#include <map>
#include <string>
#include <vector>

namespace bineye::bitsmixer {

// An instance in an expanded graph, by its path id: "n5" on the sheet, "n5/n3" inside it
struct ChainInstance {
    std::string chain; // its definition's name
    // How it runs: inlined (its inner nodes are the expanded graph's), or kept as one node: a
    // group node (per item or repeating) or a bypassed one
    enum class Mode : uint8_t { Inlined, Group, Bypassed } mode = Mode::Inlined;
    // It gives no value, and why: an instance on the sheet whose expansion is refused
    std::shared_ptr<const ChainFailure> failure;
    // Each output port's source in the expanded graph. An output that dissolves into an unwired
    // Chain input without a default gives nothing, and is absent.
    std::map<std::string, PortRef> outputs;
    std::vector<NodeId> inner; // the expanded graph's nodes inside it, nested ones too, sorted
};

struct Expansion {
    Graph graph; // what the evaluator runs
    std::map<NodeId, ChainInstance> instances;
    std::map<NodeId, std::optional<PortRef>> inputs;
};

// The graph with every instance expanded; a graph without instances is given back as it is
Expansion expand(const Graph& graph, bool collectInputs = false);

// The nodes inside a group node's definition aren't in the expanded graph: a path under one
// ("n5/n2") names a node of one item's run. The outermost group node on a path, or "" for none.
std::string groupOf(const std::map<NodeId, ChainInstance>& instances, const NodeId& path);

// What a definition's form leaves to the engine: the index of its Chain inputs by port, its
// promoted parameters' ports (from their targets' specs) and its pair when it's inferred
void finishChain(ChainDef& def);

// An inner node's id: its instance's path, then its own id in the definition
inline std::string innerId(const std::string& instance, const NodeId& node) {
    return instance + "/" + node;
}

} // namespace bineye::bitsmixer
