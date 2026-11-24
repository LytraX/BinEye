#include "graph.h"

#include "cache.h"

#include <algorithm>
#include <set>

namespace bineye::bitsmixer {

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

std::shared_ptr<const InputValue> InputValue::ofRope(const Rope& r, VType type) {
    auto v = std::make_shared<InputValue>();
    v->rope = r;
    v->key = contentKey(r);
    v->type = type;
    return v;
}

std::shared_ptr<const InputValue> InputValue::bytes(Store& store, const uint8_t* p, size_t n,
                                                    VType type) {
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
                                                     const std::string& identity, VType type) {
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
    invalidate();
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

std::optional<VType> Graph::outputType(const Node& n, const std::string& port) const {
    if (n.kind == Node::Kind::Input) {
        if (port != kInputPort)
            graphError(engine_errors::graphUnknownPort, {{"node", n.id}, {"port", port}});
        return n.value ? n.value->type : VType(ValueType::Bytes);
    }
    if (!n.spec) return std::nullopt; // opaque: its ports are unknown here
    int i = n.spec->outputIndex(port);
    if (i < 0) graphError(engine_errors::graphUnknownPort, {{"node", n.id}, {"port", port}});
    // Bypassed: the pair's output is the value its input gets, list or not (task 131)
    int from, to;
    if (n.bypass && n.spec->bypassPair(from, to) && to == i) {
        if (auto t = inputType(n.id, n.spec->inputs[static_cast<size_t>(from)].id)) return t;
    }
    const Typing& ty = typing(n);
    if (!ty.ok) return std::nullopt;
    return ty.outputs[static_cast<size_t>(i)];
}

std::optional<VType> Graph::inputType(const NodeId& node, const std::string& port) const {
    const Wire* w = wireInto(node, port);
    if (!w) return std::nullopt;
    const Node* from = this->node(w->from.node);
    if (!from) return std::nullopt;
    return outputType(*from, w->from.port);
}

const Typing& Graph::typing(const Node& n) const {
    auto it = types_.find(n.id);
    if (it != types_.end()) return it->second;
    // A placeholder while it's worked out: a loop (which connect refuses first) can't recurse
    Typing loop;
    loop.ok = false;
    loop.error = &engine_errors::graphCycle;
    loop.values = {{"node", n.id}};
    Typing& slot = types_.emplace(n.id, std::move(loop)).first->second;
    Typing t = computeTyping(n, 0);
    slot = std::move(t);
    return slot;
}

namespace {

// An enum parameter's value on a node (its default when unset): an item type's name
ValueType itemTypeOf(const OpSpec& s, const RawParams& params, int index) {
    const ParamSpec& p = s.params[static_cast<size_t>(index)];
    std::string v = p.defaultValue.s;
    if (auto it = params.find(p.id);
        it != params.end() && it->second.kind == RawParam::Kind::String)
        v = it->second.s;
    if (v == "text") return ValueType::Text;
    if (v == "number") return ValueType::Number;
    if (v == "bool") return ValueType::Bool;
    return ValueType::Bytes;
}

// A list port's name in a message: list<its first item type>, or list
std::string listPortName(const PortSpec& p) {
    if (p.items.size() == 1) return typeName(VType::listOf(p.items[0]));
    return "list";
}

} // namespace

Typing Graph::computeTyping(const Node& n, int depth) const {
    (void)depth;
    Typing t;
    if (n.kind != Node::Kind::Op || !n.spec) return t;
    const OpSpec& s = *n.spec;
    auto mismatch = [&](const std::string& port, VType got, const std::string& takes) {
        const Wire* w = wireInto(n.id, port);
        t.ok = false;
        t.error = &engine_errors::graphTypeMismatch;
        t.values = {{"from", w ? w->from.node + "." + w->from.port : port},
                    {"fromType", typeName(got)},
                    {"to", n.id + "." + port},
                    {"toType", takes}};
    };
    // What each port gets, by id: the inputs' types decide the outputs' (typeOf)
    std::map<std::string, VType> got;
    auto look = [&](const std::string& port, const PortSpec* ps, const ParamSpec* pp) {
        auto in = inputType(n.id, port);
        if (!in) return;
        got[port] = *in;
        VType v = *in;
        if (ps && ps->takesList()) {
            // A port that takes a list whole: a list of items it takes (a list port), or any
            // list besides its own type (accepts: list)
            if (v.list) {
                if (ps->type == ValueType::List && !ps->takesItems(v.base))
                    mismatch(port, v, listPortName(*ps));
                return;
            }
            if (ps->type == ValueType::List || !ps->takes(v.base))
                mismatch(port, v,
                         ps->type == ValueType::List ? listPortName(*ps) : valueTypeName(ps->type));
            return;
        }
        bool takes = ps ? ps->takes(v.base) : portTakes(pp->portType, v.base);
        if (!takes) {
            mismatch(port, v, valueTypeName(ps ? ps->type : pp->portType));
            return;
        }
        if (v.list) {
            // A single-value port gets a list of its type: it runs per item (2.1)
            t.lifted = true;
            t.liftedPorts.push_back(port);
        }
    };
    for (auto& p : s.inputs) {
        look(p.id, &p, nullptr);
        if (!t.ok) return t;
        auto it = got.find(p.id);
        t.inputs.push_back(it != got.end() ? it->second.base : p.type);
    }
    for (auto& p : s.params) {
        if (!p.wirable) continue;
        look(p.id, nullptr, &p);
        if (!t.ok) return t;
    }
    for (auto& o : s.outputs) {
        VType one(o.type);
        if (o.itemParam >= 0) {
            one = VType::listOf(itemTypeOf(s, n.params, o.itemParam));
        } else if (o.typeOf >= 0) {
            const PortSpec& src = s.inputs[static_cast<size_t>(o.typeOf)];
            auto it = got.find(src.id);
            ValueType base = it != got.end() ? it->second.base
                             : src.type == ValueType::List
                                 ? (src.items.empty() ? ValueType::Bytes : src.items[0])
                                 : src.type;
            one = o.type == ValueType::List ? VType::listOf(base) : VType(base);
        } else if (o.type == ValueType::List) {
            one = VType::listOf(o.items.empty() ? ValueType::Bytes : o.items[0]);
        }
        if (t.lifted) {
            // Per item: a list on each output, of the type one run gives
            if (one.list) {
                t.ok = false;
                t.error = &engine_errors::listOfLists;
                t.values = {{"node", n.id}, {"op", s.id}};
                return t;
            }
            if (one.base == ValueType::Record) {
                t.ok = false;
                t.error = &engine_errors::listOfRecords;
                t.values = {{"node", n.id}, {"op", s.id}};
                return t;
            }
            one = VType::listOf(one.base);
        }
        t.outputs.push_back(one);
    }
    return t;
}

void Graph::checkTypesFrom(const NodeId& start) const {
    std::vector<NodeId> stack{start};
    std::set<NodeId> seen;
    while (!stack.empty()) {
        NodeId id = stack.back();
        stack.pop_back();
        if (!seen.insert(id).second) continue;
        const Node* n = node(id);
        if (!n) continue;
        if (n->kind == Node::Kind::Op && n->spec) {
            const Typing& ty = typing(*n);
            if (!ty.ok) graphError(*ty.error, ty.values);
        }
        for (auto& w : wires_) {
            if (w.from.node == id) stack.push_back(w.to.node);
        }
    }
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

void Graph::checkEnds(const Wire& w) const {
    const Node* from = node(w.from.node);
    const Node* to = node(w.to.node);
    if (!from) graphError(engine_errors::graphUnknownNode, {{"node", w.from.node}});
    if (!to) graphError(engine_errors::graphUnknownNode, {{"node", w.to.node}});
    if (to->kind == Node::Kind::Input) {
        graphError(engine_errors::graphUnknownPort, {{"node", to->id}, {"port", w.to.port}});
    }
    if (from->kind == Node::Kind::Input && w.from.port != kInputPort)
        graphError(engine_errors::graphUnknownPort, {{"node", from->id}, {"port", w.from.port}});
    if (from->kind == Node::Kind::Op && from->spec && from->spec->outputIndex(w.from.port) < 0)
        graphError(engine_errors::graphUnknownPort, {{"node", from->id}, {"port", w.from.port}});
    if (to->spec && to->spec->inputIndex(w.to.port) < 0) {
        const ParamSpec* p = to->spec->param(w.to.port);
        if (!p || !p->wirable) {
            graphError(engine_errors::graphUnknownPort, {{"node", to->id}, {"port", w.to.port}});
        }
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
    if (to->spec && to->spec->inputIndex(w.to.port) < 0) {
        const ParamSpec* p = to->spec->param(w.to.port);
        if (!p || !p->wirable) {
            graphError(engine_errors::graphUnknownPort, {{"node", to->id}, {"port", w.to.port}});
        }
    }
    // The upstream node's own types must hold for its output to have one
    if (from->kind == Node::Kind::Op && from->spec) {
        if (from->spec->outputIndex(w.from.port) < 0)
            graphError(engine_errors::graphUnknownPort,
                       {{"node", from->id}, {"port", w.from.port}});
        const Typing& up = typing(*from);
        if (!up.ok) graphError(*up.error, up.values);
    }
    std::optional<VType> fromType = outputType(*from, w.from.port);
    // The same type, one the port takes as it is (portTakes, "accepts"), a list a list port
    // takes, or a list of what a single-value port takes (run per item, task 131); anything else
    // needs a converter (1.2). The target's typing says which, with the error.
    if (fromType && to->spec) {
        const Typing& ty = typing(*to);
        if (!ty.ok) graphError(*ty.error, ty.values);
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
    checkEnds(w);
    if (wireInto(w.to.node, w.to.port)) {
        graphError(engine_errors::graphPortTaken, {{"node", w.to.node}, {"port", w.to.port}});
    }
    // Refused if the new wire closes a loop: its target already reaches its source
    if (w.from.node == w.to.node || reaches(w.to.node, w.from.node)) {
        graphError(engine_errors::graphCycle, {{"node", w.from.node}});
    }
    // The types, with the wire in place (the target's typing reads it), and every node after it:
    // a list flowing on may reach an op that would give a list per item
    wires_.push_back(w);
    invalidate();
    try {
        checkWire(w);
        checkTypesFrom(w.to.node);
    } catch (...) {
        wires_.pop_back();
        invalidate();
        throw;
    }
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
    invalidate();
    wires_.erase(
        std::remove_if(wires_.begin(), wires_.end(), [&](const Wire& w) { return w.to == to; }),
        wires_.end());
}

void Graph::removeNode(const NodeId& id) {
    invalidate();
    if (!nodes_.erase(id)) graphError(engine_errors::graphUnknownNode, {{"node", id}});
    wires_.erase(
        std::remove_if(wires_.begin(), wires_.end(),
                       [&](const Wire& w) { return w.from.node == id || w.to.node == id; }),
        wires_.end());
}

Graph Graph::applied(const Edit& e) const {
    Graph g = *this;
    g.invalidate();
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
        g.invalidate();
        // Its type may have changed: the wires out of it, and what's after them, must still match
        for (auto* w : g.readers(n.id, kInputPort)) g.checkWire(*w);
        g.checkTypesFrom(n.id);
        break;
    }
    }
    g.invalidate();
    return g;
}

} // namespace bineye::bitsmixer
