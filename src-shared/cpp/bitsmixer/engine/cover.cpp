#include "engine/cover.h"

#include "engine/chain.h"
#include "engine/errors.h"
#include "engine/op_spec.h"
#include "engine/params.h"

#include <algorithm>
#include <deque>
#include <iterator>

namespace bineye::bitsmixer {

namespace {

SecretIds both(const SecretIds& a, const SecretIds& b) {
    if (!a || a == b) return b;
    if (!b || std::includes(a->begin(), a->end(), b->begin(), b->end())) return a;
    if (std::includes(b->begin(), b->end(), a->begin(), a->end())) return b;
    auto all = std::make_shared<std::set<NodeId>>(*a);
    all->insert(b->begin(), b->end());
    return all;
}

} // namespace

// A sheet's nodes, or a definition's under one of its instances, sources first
class CoverWalk {
public:
    using Outputs = std::vector<std::pair<std::string, SecretIds>>;

    CoverWalk(const Graph& graph, const Covers::ItemPorts& itemPorts, Covers& out)
        : chains_(graph.chains()), itemPorts_(itemPorts), out_(out) {}

    struct Level {
        const std::map<NodeId, Node>& nodes;
        const std::vector<Wire>& wires;
        std::string prefix{};                      // of the paths of its nodes
        std::map<std::string, SecretIds> inputs{}; // by the port of a Chain input
        std::map<PortRef, SecretIds> promoted{};   // what a wired promoted parameter gives
        std::map<NodeId, RawParams> typed{};       // the promoted values, by their target
        // What the number of its runs is made from: every node inside gives a value for each
        SecretIds runs{};
        int depth = 0;
    };

    void walk(const Level& level) {
        const auto wires = wiresInto(level);
        for (const Node* n : sourcesFirst(level, wires)) {
            In in{level, wires};
            Outputs outs = n->kind == Node::Kind::Op      ? opOutputs(*n, in)
                           : n->kind == Node::Kind::Chain ? chainOutputs(*n, in)
                                                          : inputOutputs(*n, in);
            if (level.runs)
                for (auto& [port, secrets] : outs) secrets = both(secrets, level.runs);
            const bool covered = std::any_of(outs.begin(), outs.end(),
                                             [](const auto& o) { return o.second != nullptr; });
            if (covered || level.depth) out_.nodes_[level.prefix + n->id] = std::move(outs);
        }
    }

private:
    using Into = std::map<NodeId, std::vector<const Wire*>>;

    const ChainMap& chains_;
    const Covers::ItemPorts& itemPorts_;
    Covers& out_;

    static Into wiresInto(const Level& level) {
        Into into;
        for (const Wire& w : level.wires) into[w.to.node].push_back(&w);
        return into;
    }

    static std::vector<const Node*> sourcesFirst(const Level& level, const Into& wires) {
        std::map<NodeId, size_t> waits;
        std::map<NodeId, std::vector<NodeId>> readers;
        auto needs = [&](const NodeId& node, const NodeId& source) {
            if (!level.nodes.count(source)) return;
            ++waits[node];
            readers[source].push_back(node);
        };
        for (auto& [to, list] : wires)
            for (const Wire* w : list) needs(to, w->from.node);
        std::deque<NodeId> ready;
        for (auto& [id, n] : level.nodes) {
            if (n.defaultFrom) needs(id, n.defaultFrom->node);
            if (!waits.count(id)) ready.push_back(id);
        }
        std::vector<const Node*> order;
        order.reserve(level.nodes.size());
        while (!ready.empty()) {
            const NodeId id = std::move(ready.front());
            ready.pop_front();
            order.push_back(&level.nodes.at(id));
            for (auto& reader : readers[id])
                if (--waits[reader] == 0) ready.push_back(reader);
        }
        return order;
    }

    // What comes into the ports of one node of a level
    struct In {
        const Level& level;
        const Into& wires;
    };

    SecretIds from(const In& in, const PortRef& source) const {
        auto it = out_.nodes_.find(in.level.prefix + source.node);
        if (it == out_.nodes_.end()) return nullptr;
        SecretIds any;
        for (auto& [port, secrets] : it->second) {
            if (port == source.port) return secrets;
            any = both(any, secrets);
        }
        return any;
    }

    SecretIds into(const In& in, const NodeId& node, const std::string& port) const {
        SecretIds secrets;
        if (auto it = in.wires.find(node); it != in.wires.end())
            for (const Wire* w : it->second)
                if (w->to.port == port) secrets = both(secrets, from(in, w->from));
        if (auto it = in.level.promoted.find({node, port}); it != in.level.promoted.end())
            secrets = both(secrets, it->second);
        return secrets;
    }

    bool isWired(const In& in, const NodeId& node, const std::string& port) const {
        if (in.level.promoted.count({node, port})) return true;
        auto it = in.wires.find(node);
        return it != in.wires.end() &&
               std::any_of(it->second.begin(), it->second.end(),
                           [&](const Wire* w) { return w->to.port == port; });
    }

    SecretIds everythingInto(const In& in, const NodeId& node) const {
        SecretIds all;
        if (auto it = in.wires.find(node); it != in.wires.end())
            for (const Wire* w : it->second) all = both(all, from(in, w->from));
        for (auto it = in.level.promoted.lower_bound({node, ""});
             it != in.level.promoted.end() && it->first.node == node; ++it)
            all = both(all, it->second);
        return all;
    }

    RawParams paramsOf(const In& in, const Node& n) const {
        RawParams params = n.params;
        if (auto it = in.level.typed.find(n.id); it != in.level.typed.end())
            for (auto& [id, value] : it->second) params[id] = value;
        return params;
    }

    Outputs inputOutputs(const Node& n, const In& in) const {
        if (n.kind == Node::Kind::Input) {
            const bool holds = n.secret && n.value && !n.value->failure;
            return {{kInputPort, holds ? std::make_shared<const std::set<NodeId>>(
                                             std::set<NodeId>{in.level.prefix + n.id})
                                       : nullptr}};
        }
        auto it = in.level.inputs.find(n.port);
        if (it != in.level.inputs.end()) return {{kInputPort, it->second}};
        return {{kInputPort, n.defaultFrom ? from(in, *n.defaultFrom) : nullptr}};
    }

    // Whether the op leaves a parameter alone because another one hides it (visibleWhen). One whose
    // hiding parameter is wired may be shown
    bool isHidden(const Node& n, const ParamSpec& p, const In& in) const {
        if (p.visibleParam < 0) return false;
        const auto on = static_cast<size_t>(p.visibleParam);
        if (isWired(in, n.id, n.spec->params[on].id)) return false;
        RawParams given = paramsOf(in, n);
        std::erase_if(given, [&](const auto& g) { return isWired(in, n.id, g.first); });
        try {
            const ParamSet set = ParamSet::validate(*n.spec, given);
            return std::none_of(p.visibleIn.begin(), p.visibleIn.end(), [&](const ParamValue& w) {
                return sameParamValue(n.spec->params[on], set.at(on), w);
            });
        } catch (const OpError&) {
            return false;
        }
    }

    Outputs opOutputs(const Node& n, const In& in) const {
        // An op this build doesn't know gives nothing, whatever reads it
        if (!n.spec) return {{"", everythingInto(in, n.id)}};
        const OpSpec& s = *n.spec;
        Outputs outs;
        int pairFrom = -1, pairTo = -1;
        if (n.bypass) {
            const bool passes = s.bypassPair(pairFrom, pairTo);
            for (size_t o = 0; o < s.outputs.size(); ++o)
                outs.emplace_back(s.outputs[o].id,
                                  passes && static_cast<int>(o) == pairTo
                                      ? into(in, n.id, s.inputs[static_cast<size_t>(pairFrom)].id)
                                      : nullptr);
            return outs;
        }
        SecretIds all;
        for (auto& input : s.inputs) all = both(all, into(in, n.id, input.id));
        std::vector<SecretIds> params(s.params.size());
        std::vector<std::string> items;
        bool known = false;
        for (size_t k = 0; k < s.params.size(); ++k) {
            auto secrets = into(in, n.id, s.params[k].id);
            if (!secrets) continue;
            if (!known) items = itemPorts_(in.level.prefix + n.id);
            known = true;
            // A list decides how often the op runs, wherever it goes in
            if (among(items, s.params[k].id))
                all = both(all, secrets);
            else if (!isHidden(n, s.params[k], in))
                params[k] = std::move(secrets);
        }
        for (auto& output : s.outputs) {
            SecretIds secrets = all;
            for (size_t k = 0; k < params.size(); ++k) {
                // A run per item makes every output at once
                const bool isLeftOut =
                    items.empty() && output.apart && among(output.without, static_cast<int>(k));
                if (!isLeftOut) secrets = both(secrets, params[k]);
            }
            outs.emplace_back(output.id, secrets);
        }
        if (n.repeat && s.repeatPair(pairFrom, pairTo)) {
            // Each pass reads the pair's output of the one before
            const SecretIds fed = outs[static_cast<size_t>(pairTo)].second;
            for (auto& [port, secrets] : outs) secrets = both(secrets, fed);
        }
        return outs;
    }

    static bool among(const std::vector<int>& list, int k) {
        return std::find(list.begin(), list.end(), k) != list.end();
    }
    static bool among(const std::vector<std::string>& list, const std::string& id) {
        return std::find(list.begin(), list.end(), id) != list.end();
    }

    Outputs chainOutputs(const Node& n, const In& in) {
        const SecretIds all = everythingInto(in, n.id);
        auto it = chains_.find(n.chain);
        const ChainDef* def = it == chains_.end() ? nullptr : it->second.get();
        if (!def || def->failure || n.failure || in.level.depth >= kChainMaxDepth)
            return {{"", all}};
        Outputs outs;
        if (!all) {
            for (auto& o : def->outputs) outs.emplace_back(o.port, nullptr);
            return outs;
        }
        if (n.bypass) {
            for (auto& o : def->outputs)
                outs.emplace_back(o.port,
                                  o.port == def->pairTo ? into(in, n.id, def->pairFrom) : nullptr);
            return outs;
        }
        const NodeId path = in.level.prefix + n.id;
        Level inner{def->nodes, def->wires};
        inner.prefix = path + "/";
        inner.depth = in.level.depth + 1;
        inner.runs = in.level.runs;
        // A pass that fails ends a repeat, whichever node inside failed
        if (n.repeat) inner.runs = both(inner.runs, all);
        for (auto& port : itemPorts_(path)) inner.runs = both(inner.runs, into(in, n.id, port));
        out_.entering_[path] = all;
        for (auto& [id, inside] : def->nodes)
            if (inside.kind == Node::Kind::ChainInput && isWired(in, n.id, inside.port))
                inner.inputs[inside.port] = into(in, n.id, inside.port);
        const RawParams given = paramsOf(in, n);
        for (auto& p : def->params) {
            const bool isFed = isWired(in, n.id, p.id);
            const SecretIds secrets = isFed ? into(in, n.id, p.id) : nullptr;
            auto value = given.find(p.id);
            for (auto& target : p.targets) {
                if (isFed) inner.promoted[target] = secrets;
                if (value != given.end()) inner.typed[target.node][target.port] = value->second;
            }
        }
        walk(inner);
        const Into none;
        const In inside{inner, none};
        for (auto& o : def->outputs)
            outs.emplace_back(
                o.port, both(o.from.node.empty() ? nullptr : from(inside, o.from), inner.runs));
        return outs;
    }
};

Covers::Covers(const Graph& graph, const ItemPorts& itemPorts) {
    const bool any = std::any_of(graph.nodes().begin(), graph.nodes().end(),
                                 [](const auto& n) { return n.second.secret; });
    if (any) CoverWalk(graph, itemPorts, *this).walk({graph.nodes(), graph.wires()});
}

SecretIds Covers::of(const NodeId& path, const std::string& port) const {
    auto it = nodes_.find(path);
    if (it == nodes_.end()) return enteringAround(path);
    for (auto& [id, secrets] : it->second)
        if (id.empty() || port.empty() || id == port) return secrets;
    return nullptr;
}

SecretIds Covers::ofNode(const NodeId& path) const {
    auto it = nodes_.find(path);
    if (it == nodes_.end()) return enteringAround(path);
    SecretIds all;
    for (auto& [port, secrets] : it->second) all = both(all, secrets);
    return all;
}

SecretIds Covers::enteringAround(const NodeId& path) const {
    const auto slash = path.rfind('/');
    if (slash == NodeId::npos) return nullptr;
    auto it = entering_.find(path.substr(0, slash));
    return it == entering_.end() ? nullptr : it->second;
}

std::vector<std::pair<std::string, SecretIds>> Covers::outputs(const NodeId& path) const {
    std::vector<std::pair<std::string, SecretIds>> covered;
    if (auto it = nodes_.find(path); it != nodes_.end())
        std::copy_if(it->second.begin(), it->second.end(), std::back_inserter(covered),
                     [](const auto& o) { return o.second != nullptr; });
    return covered;
}

bool allShown(const SecretIds& secrets, const std::vector<NodeId>& shown) {
    return !secrets || std::all_of(secrets->begin(), secrets->end(), [&](const NodeId& id) {
        return std::find(shown.begin(), shown.end(), id) != shown.end();
    });
}

} // namespace bineye::bitsmixer
