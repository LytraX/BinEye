#pragma once
// Which outputs are covered (ENGINE.md, "The cover"): those with a secret (Node::secret) anywhere
// upstream of what they are made from, their sizes, counts and errors with them. The evaluator
// answers no request on one unless the request names its secrets as shown.
//
// It is worked out from the graph, as the graph is given: an instance's inner nodes by their
// paths. It is no part of a value or of its key: a secret with the bytes of an ordinary input makes
// the same value, and that value is covered at the one node and not at the other.
#include "engine/graph.h"

#include <functional>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <utility>
#include <vector>

namespace bineye::bitsmixer {

// The secrets' nodes something is made from; null for none
using SecretIds = std::shared_ptr<const std::set<NodeId>>;

class Covers {
public:
    // The ports whose lists run a node per item, by its path: an op or an instance
    using ItemPorts = std::function<std::vector<std::string>(const NodeId& path)>;

    Covers() = default;
    // No walk where no secret has a value: such a graph costs the search for one
    Covers(const Graph& graph, const ItemPorts& itemPorts);

    // An output's; `port` "": the node's first. Null for a node or port there isn't on the sheet; a
    // node an instance has besides its definition's has all that comes into the instance
    SecretIds of(const NodeId& path, const std::string& port) const;
    // Any output's of the node
    SecretIds ofNode(const NodeId& path) const;
    // Each covered output of the node
    std::vector<std::pair<std::string, SecretIds>> outputs(const NodeId& path) const;
    bool empty() const { return nodes_.empty(); }

private:
    friend class CoverWalk;
    std::map<NodeId, std::vector<std::pair<std::string, SecretIds>>> nodes_;
    // What comes into an instance, for the nodes only its run has
    std::map<NodeId, SecretIds> entering_;
    SecretIds enteringAround(const NodeId& path) const;
};

// Whether the secrets are all among `shown`
bool allShown(const SecretIds& secrets, const std::vector<NodeId>& shown);

} // namespace bineye::bitsmixer
