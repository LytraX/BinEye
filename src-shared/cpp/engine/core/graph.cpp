#include "graph.h"

#include "cache.h"

#include <algorithm>
#include <set>

namespace bm {

void graphError(ErrorId id, std::vector<ErrorValue> values) {
    throw InputError(id, std::move(values));
}

const char* repeatUntilName(RepeatMode::Until u) {
    switch (u) {
    case RepeatMode::Until::Fails:
        return "fails";
    case RepeatMode::Until::Same:
        return "same";
    case RepeatMode::Until::Count:
        return "count";
    }
    return "?";
}

// ---- inputs -------------------------------------------------------------------------------------

std::shared_ptr<const InputValue> InputValue::bytes(Store& store, const uint8_t* p, size_t n,
                                                    ValueType type) {
    auto v = std::make_shared<InputValue>();
    v->rope = ropeFromBytes(store, p, n);
    // By content (its structural key, scheme A: the chunks were hashed as they were sealed), as
    // a finished op output is: equal bytes share a key, whatever made them
    v->key = contentKey(v->rope);
    v->type = type;
    return v;
}

std::shared_ptr<const InputValue> InputValue::file(Store& store, const std::string& path,
                                                   const std::string& stamp) {
    auto src = FileSource::open(path);
    if (!src) return nullptr;
    KeyHasher h;
    h.add(std::string("bm.input.file")).add(path).add(stamp).add(src->size());
    h.add(static_cast<uint64_t>(store.hasher().algo()));
    auto v = std::make_shared<InputValue>();
    v->rope = ropeOverSource(store, src);
    v->key = h.finish();
    return v;
}

std::shared_ptr<const InputValue> InputValue::source(Store& store,
                                                     std::shared_ptr<const ChunkSource> src,
                                                     const std::string& identity, ValueType type) {
    KeyHasher h;
    h.add(std::string("bm.input.source")).add(identity).add(src->size());
    h.add(static_cast<uint64_t>(store.hasher().algo()));
    auto v = std::make_shared<InputValue>();
    v->rope = ropeOverSource(store, std::move(src));
    v->key = h.finish();
    v->type = type;
    return v;
}

// ---- the graph ----------------------------------------------------------------------------------

const Node* Graph::node(const NodeId& id) const {
    auto it = nodes_.find(id);
    return it == nodes_.end() ? nullptr : &it->second;
}

void Graph::addNode(Node n) {
    if (nodes_.count(n.id)) graphError(engine_errors::graphDuplicateNode, {{"node", n.id}});
    n.spec = nullptr;
    if (n.kind == Node::Kind::Op) {
        const OpSpec* s = findOp(n.op);
        // An unknown id, or a version newer than this build's: opaque (D7)
        if (s && n.opVersion <= s->version) n.spec = s;
    }
    checkBypass(n, false);
    checkRepeat(n, false);
    NodeId id = n.id;
    nodes_.emplace(id, std::move(n));
}

std::optional<ValueType> Graph::outputType(const Node& n, const std::string& port) const {
    if (n.kind == Node::Kind::Input) {
        if (port != kInputPort)
            graphError(engine_errors::graphUnknownPort, {{"node", n.id}, {"port", port}});
        return n.value ? n.value->type : ValueType::Bytes;
    }
    if (!n.spec) return std::nullopt; // opaque: its ports are unknown here
    int i = n.spec->outputIndex(port);
    if (i < 0) graphError(engine_errors::graphUnknownPort, {{"node", n.id}, {"port", port}});
    return n.spec->outputs[static_cast<size_t>(i)].type;
}

void Graph::checkBypass(const Node& n, bool strict) const {
    if (!n.bypass || n.kind != Node::Kind::Op) return;
    if (n.chip) graphError(engine_errors::bypassChip, {{"node", n.id}});
    // Loaded or added: kept as the document has it, failing with bypassNoPair when it runs
    if (!strict) return;
    if (!n.spec) return; // opaque: kept as the document has it, giving no value anyway
    int from, to;
    if (!n.spec->bypassPair(from, to)) {
        graphError(engine_errors::bypassNoPair, {{"node", n.id}, {"op", n.spec->id}});
    }
}

void Graph::checkRepeat(const Node& n, bool strict) const {
    if (!n.repeat || n.kind != Node::Kind::Op) return;
    if (n.chip) graphError(engine_errors::repeatChip, {{"node", n.id}});
    // Loaded or added: kept as the document has it, failing with repeatNoPair when it runs
    if (!strict || !n.spec) return;
    int from, to;
    if (!n.spec->repeatPair(from, to)) {
        graphError(engine_errors::repeatNoPair, {{"node", n.id}, {"op", n.spec->id}});
    }
    if (n.repeat->until == RepeatMode::Until::Fails && !n.spec->failsOnInput) {
        graphError(engine_errors::repeatNeverFails, {{"node", n.id}, {"op", n.spec->id}});
    }
}

void Graph::checkWire(const Wire& w) const {
    const Node* from = node(w.from.node);
    const Node* to = node(w.to.node);
    if (!from) graphError(engine_errors::graphUnknownNode, {{"node", w.from.node}});
    if (!to) graphError(engine_errors::graphUnknownNode, {{"node", w.to.node}});
    if (to->kind == Node::Kind::Input) {
        graphError(engine_errors::graphUnknownPort, {{"node", to->id}, {"port", w.to.port}});
    }
    std::optional<ValueType> fromType = outputType(*from, w.from.port);
    std::optional<ValueType> toType;
    if (to->spec) {
        int i = to->spec->inputIndex(w.to.port);
        if (i >= 0) {
            const PortSpec& port = to->spec->inputs[static_cast<size_t>(i)];
            // A type the port accepts as it is counts as its own ("accepts")
            toType = fromType && port.takes(*fromType) ? *fromType : port.type;
        } else {
            const ParamSpec* p = to->spec->param(w.to.port);
            if (!p || !p->wirable) {
                graphError(engine_errors::graphUnknownPort,
                           {{"node", to->id}, {"port", w.to.port}});
            }
            toType = fromType && portTakes(p->portType, *fromType) ? *fromType : p->portType;
        }
    }
    // The same type, or one the port takes as it is (portTakes, "accepts"); anything else needs a
    // converter (1.2)
    if (fromType && toType && *fromType != *toType) {
        graphError(engine_errors::graphTypeMismatch, {{"from", w.from.node + "." + w.from.port},
                                                      {"fromType", valueTypeName(*fromType)},
                                                      {"to", w.to.node + "." + w.to.port},
                                                      {"toType", valueTypeName(*toType)}});
    }
}

bool Graph::reaches(const NodeId& from, const NodeId& to) const {
    std::vector<NodeId> stack{from};
    std::set<NodeId> seen;
    while (!stack.empty()) {
        NodeId n = stack.back();
        stack.pop_back();
        if (n == to) return true;
        if (!seen.insert(n).second) continue;
        for (auto& w : wires_) {
            if (w.from.node == n) stack.push_back(w.to.node);
        }
    }
    return false;
}

void Graph::connect(const Wire& w) {
    checkWire(w);
    if (wireInto(w.to.node, w.to.port)) {
        graphError(engine_errors::graphPortTaken, {{"node", w.to.node}, {"port", w.to.port}});
    }
    // Refused if the new wire closes a loop: its target already reaches its source
    if (w.from.node == w.to.node || reaches(w.to.node, w.from.node)) {
        graphError(engine_errors::graphCycle, {{"node", w.from.node}});
    }
    wires_.push_back(w);
}

void Graph::validate() const {
    for (auto& [id, n] : nodes_) {
        checkBypass(n, false);
        checkRepeat(n, false);
    }
    for (auto& w : wires_) checkWire(w);
}

const Wire* Graph::wireInto(const NodeId& n, const std::string& port) const {
    for (auto& w : wires_) {
        if (w.to.node == n && w.to.port == port) return &w;
    }
    return nullptr;
}

std::vector<const Wire*> Graph::readers(const NodeId& n, const std::string& port) const {
    std::vector<const Wire*> out;
    for (auto& w : wires_) {
        if (w.from.node == n && w.from.port == port) out.push_back(&w);
    }
    return out;
}

size_t Graph::readerCount(const NodeId& n, const std::string& port) const {
    return static_cast<size_t>(std::count_if(wires_.begin(), wires_.end(), [&](const Wire& w) {
        return w.from.node == n && w.from.port == port;
    }));
}

void Graph::disconnect(const PortRef& to) {
    wires_.erase(
        std::remove_if(wires_.begin(), wires_.end(), [&](const Wire& w) { return w.to == to; }),
        wires_.end());
}

void Graph::removeNode(const NodeId& id) {
    if (!nodes_.erase(id)) graphError(engine_errors::graphUnknownNode, {{"node", id}});
    wires_.erase(
        std::remove_if(wires_.begin(), wires_.end(),
                       [&](const Wire& w) { return w.from.node == id || w.to.node == id; }),
        wires_.end());
}

Graph Graph::applied(const Edit& e) const {
    Graph g = *this;
    auto target = [&]() -> Node& {
        auto it = g.nodes_.find(e.nodeId);
        if (it == g.nodes_.end()) graphError(engine_errors::graphUnknownNode, {{"node", e.nodeId}});
        return it->second;
    };
    switch (e.kind) {
    case Edit::Kind::SetParam:
        target().params[e.param] = e.value;
        break;
    case Edit::Kind::ResetParam:
        target().params.erase(e.param);
        break;
    case Edit::Kind::Connect:
        g.connect(e.wire);
        break;
    case Edit::Kind::Disconnect:
        g.disconnect(e.wire.to);
        break;
    case Edit::Kind::AddNode:
        g.addNode(e.node);
        for (auto& w : e.wires) g.connect(w);
        break;
    case Edit::Kind::RemoveNode:
        g.removeNode(e.nodeId);
        break;
    case Edit::Kind::SetBypass: {
        Node& n = target();
        n.bypass = e.flag;
        g.checkBypass(n, true);
        break;
    }
    case Edit::Kind::SetLimits:
        target().limits = e.limits;
        break;
    case Edit::Kind::SetRepeat: {
        Node& n = target();
        n.repeat = e.repeat;
        g.checkRepeat(n, true);
        break;
    }
    case Edit::Kind::SetInput: {
        Node& n = target();
        if (n.kind != Node::Kind::Input) {
            graphError(engine_errors::graphUnknownPort, {{"node", n.id}, {"port", kInputPort}});
        }
        n.value = e.input;
        // Its type may have changed: the wires out of it must still match
        for (auto* w : g.readers(n.id, kInputPort)) g.checkWire(*w);
        break;
    }
    }
    return g;
}

} // namespace bm
