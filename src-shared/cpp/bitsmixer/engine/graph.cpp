#include "graph.h"

#include "cache.h"

#include <algorithm>
#include <functional>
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
    v->origin = "bm.input.file:" + path;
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
    v->origin = identity;
    return v;
}

// ---- the graph ----------------------------------------------------------------------------------

const Node* Graph::node(const NodeId& id) const {
    auto it = nodes_.find(id);
    return it == nodes_.end() ? nullptr : &it->second;
}

void Graph::addNode(Node n) {
    types_.clear();
    if (nodes_.count(n.id)) graphError(engine_errors::graphDuplicateNode, {{"node", n.id}});
    n.spec = nullptr;
    if (n.kind == Node::Kind::Op) {
        const OpSpec* s = findOp(n.op);
        // An unknown id, or a version newer than this build's: opaque (D7)
        if (s && n.opVersion <= s->version) n.spec = s;
    }
    if (n.kind == Node::Kind::Chain) {
        auto it = chains_.find(n.chain);
        n.def = it == chains_.end() || it->second->failure ? nullptr : it->second;
    } else {
        checkBypass(n, false);
        checkRepeat(n, false);
    }
    NodeId id = n.id;
    nodes_.emplace(id, std::move(n));
}

void Graph::addExpanded(Node n) {
    invalidate();
    NodeId id = n.id;
    nodes_.emplace(std::move(id), std::move(n));
}

void Graph::wireExpanded(const Wire& w) {
    indexed_ = false;
    wires_.push_back(w);
}

void Graph::stopExpanded(const PortRef& to) {
    if (auto it = nodes_.find(to.node); it != nodes_.end()) it->second.noValue.push_back(to.port);
}

const std::string* Node::stoppedBy() const {
    for (auto& to : noValue) {
        const int input = spec ? spec->inputIndex(to) : -1;
        if (input < 0 || !spec->inputs[static_cast<size_t>(input)].absentWhenFailed) return &to;
    }
    return nullptr;
}

const ChainDef* Graph::chain(const std::string& name) const {
    auto it = chains_.find(name);
    return it == chains_.end() ? nullptr : it->second.get();
}

const Wire* Graph::passedOn(const Node& n, const std::string& port) const {
    if (!n.bypass) return nullptr;
    if (n.kind == Node::Kind::Chain)
        return n.def && !n.def->pairFrom.empty() && n.def->pairTo == port
                   ? wireInto(n.id, n.def->pairFrom)
                   : nullptr;
    int from, to;
    if (n.kind != Node::Kind::Op || !n.spec || !n.spec->bypassPair(from, to) ||
        n.spec->outputIndex(port) != to)
        return nullptr;
    return wireInto(n.id, n.spec->inputs[static_cast<size_t>(from)].id);
}

std::vector<Graph::Output> Graph::passedFrom(const Node& n, const std::string& port) const {
    std::vector<Output> ways{{&n, &port}};
    while (ways.size() <= nodes_.size()) {
        const Wire* w = passedOn(*ways.back().node, *ways.back().port);
        const Node* from = w ? node(w->from.node) : nullptr;
        if (!from) break;
        ways.push_back({from, &w->from.port});
    }
    return ways;
}

std::optional<VType> Graph::outputType(const Node& n, const std::string& port) const {
    if (!n.bypass) return ownOutputType(n, port);
    // Bypassed: the pair's output is the value its input gets, list or not. Where that has no type
    // here, it's the bypassed node's own
    const auto ways = passedFrom(n, port);
    for (auto way = ways.rbegin(); way != ways.rend(); ++way)
        if (auto t = ownOutputType(*way->node, *way->port)) return t;
    return std::nullopt;
}

std::optional<VType> Graph::ownOutputType(const Node& n, const std::string& port) const {
    if (n.kind == Node::Kind::Input || n.kind == Node::Kind::ChainInput) {
        if (port != kInputPort)
            graphError(engine_errors::graphUnknownPort, {{"node", n.id}, {"port", port}});
        if (n.kind == Node::Kind::ChainInput) return n.valueType;
        return n.value ? n.value->type : VType(ValueType::Bytes);
    }
    if (n.kind == Node::Kind::Chain) {
        // Its definition's declared type; an instance without one has ports unknown here
        if (!n.def) return std::nullopt;
        const ChainOutput* o = n.def->output(port);
        if (!o) graphError(engine_errors::graphUnknownPort, {{"node", n.id}, {"port", port}});
        if (n.bypass && !n.def->pairFrom.empty() && n.def->pairTo == port &&
            !wireInto(n.id, n.def->pairFrom))
            return n.def->inputNode(n.def->pairFrom)->valueType;
        const Typing& ty = typing(n);
        if (!ty.ok || leftOut(n, port)) return std::nullopt;
        for (size_t i = 0; i < n.def->outputs.size() && i < ty.outputs.size(); ++i) {
            if (n.def->outputs[i].port == port) return ty.outputs[i];
        }
        return o->valueType;
    }
    if (!n.spec) return std::nullopt; // opaque: its ports are unknown here
    int i = n.spec->outputIndex(port);
    if (i < 0) graphError(engine_errors::graphUnknownPort, {{"node", n.id}, {"port", port}});
    const Typing& ty = typing(n);
    if (!ty.ok || leftOut(n, port)) return std::nullopt;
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
    index();
    // A placeholder while it's worked out: a loop (which connect refuses first) ends there
    auto begin = [&](const Node& at) {
        Typing loop;
        loop.ok = false;
        loop.error = &engine_errors::graphCycle;
        loop.values = {{"node", at.id}};
        return types_.emplace(at.id, std::move(loop)).second;
    };
    // The nodes before it have theirs first, so no call goes further up than one node: a row of
    // some thousand would need more than a thread's stack
    struct Step {
        const Node* node;
        size_t next = 0; // of the wires into it
    };
    begin(n);
    std::vector<Step> steps{{&n}};
    for (;;) {
        Step& step = steps.back();
        auto wires = in_.find(step.node->id);
        if (wires != in_.end() && step.next < wires->second.size()) {
            const Wire& w = wires_[wires->second[step.next++]];
            const Node* from = node(w.from.node);
            if (from && from->bypass) from = passedFrom(*from, w.from.port).back().node;
            if (from && begin(*from)) steps.push_back({from});
            continue;
        }
        Typing& slot = types_.find(step.node->id)->second;
        slot = computeTyping(*step.node, 0);
        if (steps.size() == 1) return slot;
        steps.pop_back();
    }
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

// Why a run per item can't give this type: a list has no items of it
const ErrorId* notAnItem(VType one) {
    if (one.list) return &engine_errors::listOfLists;
    return listItemType(one.base) ? nullptr : &engine_errors::listOfRecords;
}

// The outputs of a run per item, from those of one run: a list on each that a list can hold, the
// others left out. Null when one that's `shown` has a value, else why none does
template <class Shown>
const ErrorId* liftOutputs(Typing& t, Shown shown) {
    const ErrorId* why = nullptr;
    bool some = false;
    t.leftOut.assign(t.outputs.size(), nullptr);
    for (size_t i = 0; i < t.outputs.size(); ++i) {
        t.leftOut[i] = notAnItem(t.outputs[i]);
        if (t.leftOut[i]) {
            if (!why) why = t.leftOut[i];
            continue;
        }
        t.outputs[i] = VType::listOf(t.outputs[i].base);
        some = some || shown(i);
    }
    if (!why) t.leftOut.clear();
    return some ? nullptr : why;
}

// A list port's name in a message: list<its first item type>, or list
std::string listPortName(const PortSpec& p) {
    if (p.items.size() == 1) return typeName(VType::listOf(p.items[0]));
    return "list";
}

} // namespace

Typing Graph::chainTyping(const Node& n) const {
    Typing t;
    if (!n.def) return t; // no definition: its ports are unknown here, as an opaque node's
    auto fail = [&](const ErrorId& e, std::vector<ErrorValue> values) {
        t.ok = false;
        t.error = &e;
        t.values = std::move(values);
    };
    auto mismatch = [&](const std::string& port, VType got, const std::string& takes) {
        const Wire* w = wireInto(n.id, port);
        fail(engine_errors::graphTypeMismatch,
             {{"from", w ? w->from.node + "." + w->from.port : port},
              {"fromType", typeName(got)},
              {"to", n.id + "." + port},
              {"toType", takes}});
    };
    // A Chain input takes its declared type, and what a port of that type takes as it is (text
    // into bytes); a list exactly. A list of what a single-value input takes runs the whole chain
    // per item (the lifting rule at the instance's ports), and so does a list into a wired
    // promoted parameter.
    for (auto& [id, in] : n.def->nodes) {
        if (in.kind != Node::Kind::ChainInput) continue;
        t.inputs.push_back(in.valueType.base);
        auto got = inputType(n.id, in.port);
        if (!got || *got == in.valueType) continue;
        if (!in.valueType.list && portTakes(in.valueType.base, got->base)) {
            if (got->list) {
                t.lifted = true;
                t.liftedPorts.push_back(in.port);
            }
            continue;
        }
        mismatch(in.port, *got, typeName(in.valueType));
        return t;
    }
    // A wired promoted parameter takes what its targets' ports take
    for (auto& p : n.def->params) {
        if (!p.wirable) continue;
        auto got = inputType(n.id, p.id);
        if (!got) continue;
        if (!portTakes(p.portType, got->base)) {
            mismatch(p.id, *got, valueTypeName(p.portType));
            return t;
        }
        if (got->list) {
            t.lifted = true;
            t.liftedPorts.push_back(p.id);
        }
    }
    for (auto& o : n.def->outputs) t.outputs.push_back(o.valueType);
    if (!t.lifted) return t;
    const ErrorId* why = liftOutputs(t, [](size_t) { return true; });
    if (n.bypass && !n.def->pairFrom.empty()) return t; // nothing runs per item
    // Each pass gives the next one its value
    for (size_t i = 0; n.repeat && !why && i < t.outputs.size(); ++i)
        if (n.def->outputs[i].port == n.def->pairTo) why = t.leftOutAt(i);
    if (!why) return t;
    t.ok = false;
    t.error = why;
    t.values = {{"node", n.id}, {"op", n.chain}, {"chain", n.chain}};
    t.outputs.clear();
    return t;
}

Typing Graph::computeTyping(const Node& n, int depth) const {
    (void)depth;
    if (n.kind == Node::Kind::Chain) return chainTyping(n);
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
    auto look = [&](const std::string& port, const PortSpec* ps) {
        auto in = inputType(n.id, port);
        if (!in) return;
        got[port] = *in;
        VType v = *in;
        if (ps && ps->takesList()) {
            // A port that takes a list whole: a list of items it takes (a list port), or any
            // list besides its own type (accepts: list)
            if (v.list) {
                if (!ps->takesItems(v.base))
                    mismatch(
                        port, v,
                        ps->type == ValueType::List ? listPortName(*ps) : valueTypeName(ps->type));
                return;
            }
            if (ps->type == ValueType::List || !ps->takes(v.base))
                mismatch(port, v,
                         ps->type == ValueType::List ? listPortName(*ps) : valueTypeName(ps->type));
            return;
        }
        if (!ps->takes(v.base)) {
            mismatch(port, v, valueTypeName(ps->type));
            return;
        }
        if (v.list) {
            // A single-value port gets a list of its type: it runs per item (2.1)
            t.lifted = true;
            t.liftedPorts.push_back(port);
        }
    };
    for (auto& p : s.inputs) {
        look(p.id, &p);
        if (!t.ok) return t;
        auto it = got.find(p.id);
        // A single-value port that takes a list whole besides its own type (accepts: list) gets
        // `list` when one is wired, so its op tells a list from a value of the item's type
        bool wholeList =
            it != got.end() && it->second.list && p.type != ValueType::List && p.takesList();
        t.inputs.push_back(wholeList         ? ValueType::List
                           : it != got.end() ? it->second.base
                                             : p.type);
    }
    // A wired parameter's port reads as an input's: one that accepts `list` takes a list whole
    for (auto& p : s.params) {
        if (!p.wirable) continue;
        PortSpec port = p.asPort();
        look(p.id, &port);
        if (!t.ok) return t;
        auto it = got.find(p.id);
        if (it != got.end() && it->second.list && port.takesList()) t.listParams.push_back(p.id);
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
        t.outputs.push_back(one);
    }
    if (!t.lifted) return t;
    // Per item: a list on each output, of the type one run gives
    const ErrorId* why = liftOutputs(t, [&](size_t i) { return !s.outputs[i].internal; });
    int from, to;
    if (n.bypass && s.bypassPair(from, to)) return t; // nothing runs per item
    // Each pass gives the next one its value
    if (!why && n.repeat && s.repeatPair(from, to)) why = t.leftOutAt(static_cast<size_t>(to));
    if (!why) return t;
    t.ok = false;
    t.error = why;
    t.values = {{"node", n.id}, {"op", s.id}};
    return t;
}

const ErrorId* Graph::leftOut(const Node& n, const std::string& port) const {
    if (n.bypass) return nullptr;
    const Typing& t = typing(n);
    if (!t.ok || t.leftOut.empty()) return nullptr;
    if (n.kind == Node::Kind::Op && n.spec) {
        const int i = n.spec->outputIndex(port);
        return i < 0 ? nullptr : t.leftOutAt(static_cast<size_t>(i));
    }
    for (size_t i = 0; n.def && i < n.def->outputs.size(); ++i)
        if (n.def->outputs[i].port == port) return t.leftOutAt(i);
    return nullptr;
}

std::vector<ErrorValue> Graph::leftOutValues(const Node& n) {
    if (n.kind == Node::Kind::Op) return {{"node", n.id}, {"op", n.op}};
    return {{"node", n.id}, {"op", n.chain}, {"chain", n.chain}};
}

void Graph::checkTypesFrom(std::vector<NodeId> stack) const {
    std::set<NodeId> seen;
    index();
    while (!stack.empty()) {
        NodeId id = stack.back();
        stack.pop_back();
        if (!seen.insert(id).second) continue;
        const Node* n = node(id);
        if (!n) continue;
        if ((n->kind == Node::Kind::Op && n->spec) || (n->kind == Node::Kind::Chain && n->def)) {
            const Typing& ty = typing(*n);
            if (!ty.ok) graphError(*ty.error, ty.values);
        }
        auto it = out_.find(id);
        if (it == out_.end()) continue;
        for (size_t i : it->second) {
            if (const ErrorId* why = leftOut(*n, wires_[i].from.port))
                graphError(*why, leftOutValues(*n));
            stack.push_back(wires_[i].to.node);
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

void Graph::checkInstanceBypass(const Node& n) const {
    if (n.bypass && n.def && n.def->pairFrom.empty())
        graphError(engine_errors::chainBypass, {{"node", n.id}, {"chain", n.chain}});
}

void Graph::checkInstanceRepeat(const Node& n) const {
    if (!n.repeat || !n.def) return;
    if (n.def->pairFrom.empty())
        graphError(engine_errors::chainRepeat, {{"node", n.id}, {"chain", n.chain}});
    // An inner op some inputs fail, at any depth
    if (n.repeat->until == RepeatMode::Until::Fails && !chainFailsOnInput(*n.def, chains_))
        graphError(engine_errors::repeatNeverFails, {{"node", n.id}, {"op", n.chain}});
}

bool chainFailsOnInput(const ChainDef& def, const ChainMap& chains) {
    std::set<const ChainDef*> seen;
    std::function<bool(const ChainDef&)> walk = [&](const ChainDef& d) {
        if (!seen.insert(&d).second) return false;
        for (auto& [id, n] : d.nodes) {
            if (n.kind == Node::Kind::Op && n.spec && n.spec->failsOnInput && !n.bypass)
                return true;
            if (n.kind == Node::Kind::Chain && !n.bypass) {
                auto it = chains.find(n.chain);
                if (it != chains.end() && !it->second->failure && walk(*it->second)) return true;
            }
        }
        return false;
    };
    return walk(def);
}

Graph Graph::chainBody(const ChainDef& def) const {
    // Trusted: the definition was checked as it joined the graph (checkChain)
    Graph body;
    body.chains_ = chains_;
    for (auto& [id, n] : def.nodes) {
        Node c = n;
        if (c.kind == Node::Kind::Chain) {
            auto it = chains_.find(c.chain);
            c.def = it == chains_.end() || it->second->failure ? nullptr : it->second;
        }
        body.addExpanded(std::move(c));
    }
    for (auto& w : def.wires) body.wireExpanded(w);
    return body;
}

void Graph::useChains(const ChainMap& chains) {
    chains_ = chains;
    relink();
}

namespace {

// Whether a node has an input port or a wirable parameter `port`; true when its ports are unknown
// here (an opaque op, an instance without its definition)
bool takesWire(const Node& to, const std::string& port) {
    if (to.kind == Node::Kind::Input || to.kind == Node::Kind::ChainInput) return false;
    if (to.kind == Node::Kind::Chain) {
        if (!to.def) return true;
        if (to.def->inputNode(port)) return true;
        const ChainParam* p = to.def->param(port);
        return p && p->wirable;
    }
    if (!to.spec || to.spec->inputIndex(port) >= 0) return true;
    const ParamSpec* p = to.spec->param(port);
    return p && p->wirable;
}

// Whether a node has an output port `port`; true when its ports are unknown here
bool givesWire(const Node& from, const std::string& port) {
    if (from.kind == Node::Kind::Input || from.kind == Node::Kind::ChainInput)
        return port == kInputPort;
    if (from.kind == Node::Kind::Chain) return !from.def || from.def->output(port);
    return !from.spec || from.spec->outputIndex(port) >= 0;
}

} // namespace

void Graph::checkEnds(const Wire& w) const {
    const Node* from = node(w.from.node);
    const Node* to = node(w.to.node);
    if (!from) graphError(engine_errors::graphUnknownNode, {{"node", w.from.node}});
    if (!to) graphError(engine_errors::graphUnknownNode, {{"node", w.to.node}});
    if (!givesWire(*from, w.from.port))
        graphError(engine_errors::graphUnknownPort, {{"node", from->id}, {"port", w.from.port}});
    if (!takesWire(*to, w.to.port))
        graphError(engine_errors::graphUnknownPort, {{"node", to->id}, {"port", w.to.port}});
}

void Graph::checkWire(const Wire& w) const {
    checkEnds(w);
    const Node* from = node(w.from.node);
    const Node* to = node(w.to.node);
    // The upstream node's own types must hold for its output to have one
    if (from->kind == Node::Kind::Op && from->spec) {
        const Typing& up = typing(*from);
        if (!up.ok) graphError(*up.error, up.values);
    }
    if (const ErrorId* why = leftOut(*from, w.from.port)) graphError(*why, leftOutValues(*from));
    std::optional<VType> fromType = outputType(*from, w.from.port);
    // The same type, one the port takes as it is (portTakes, "accepts"), a list a list port
    // takes, or a list of what a single-value port takes (run per item); anything else
    // needs a converter (1.2). The target's typing says which, with the error.
    if (fromType && (to->spec || to->def)) {
        const Typing& ty = typing(*to);
        if (!ty.ok) graphError(*ty.error, ty.values);
    }
}

void Graph::index() const {
    if (indexed_) return;
    into_.clear();
    out_.clear();
    in_.clear();
    for (size_t i = 0; i < wires_.size(); ++i) {
        const Wire& w = wires_[i];
        into_.emplace(w.to, i);
        out_[w.from.node].push_back(i);
        in_[w.to.node].push_back(i);
    }
    indexed_ = true;
}

bool Graph::reaches(const NodeId& from, const NodeId& to) const {
    index();
    std::vector<NodeId> stack{from};
    std::set<NodeId> seen;
    while (!stack.empty()) {
        NodeId n = stack.back();
        stack.pop_back();
        if (n == to) return true;
        if (!seen.insert(n).second) continue;
        auto it = out_.find(n);
        if (it == out_.end()) continue;
        for (size_t i : it->second) stack.push_back(wires_[i].to.node);
    }
    return false;
}

void Graph::checkLoops(const std::vector<Wire>& made) const {
    index();
    // Any loop goes through a new wire, so it's met from a new wire's target. One walk for them
    // all: a node is `Open` until everything after it is walked
    enum class State : uint8_t { Open, Done };
    std::map<NodeId, State> seen;
    auto loops = [&](const NodeId& start) {
        std::vector<std::pair<NodeId, size_t>> path; // a node, and its next wire out
        if (seen.emplace(start, State::Open).second) path.emplace_back(start, 0);
        while (!path.empty()) {
            auto& [id, next] = path.back();
            auto out = out_.find(id);
            if (out == out_.end() || next == out->second.size()) {
                seen[id] = State::Done;
                path.pop_back();
                continue;
            }
            const NodeId& to = wires_[out->second[next++]].to.node;
            auto [at, fresh] = seen.emplace(to, State::Open);
            if (!fresh && at->second == State::Open) return true;
            if (fresh) path.emplace_back(to, 0);
        }
        return false;
    };
    bool found = false;
    for (auto& w : made) found = found || loops(w.to.node);
    if (!found) return;
    for (auto& w : made) {
        if (reaches(w.to.node, w.from.node))
            graphError(engine_errors::graphCycle, {{"node", w.from.node}});
    }
}

void Graph::place(const Wire& w) {
    checkEnds(w);
    if (wireInto(w.to.node, w.to.port)) {
        graphError(engine_errors::graphPortTaken, {{"node", w.to.node}, {"port", w.to.port}});
    }
    // The index takes the wire as it is, so many wires aren't indexed again for each
    wires_.push_back(w);
    if (indexed_) {
        size_t i = wires_.size() - 1;
        into_.emplace(w.to, i);
        out_[w.from.node].push_back(i);
        in_[w.to.node].push_back(i);
    }
}

void Graph::connect(const Wire& w) {
    place(w);
    // A node's types follow from what's upstream of it: the wire changes its target's and those
    // of the nodes after it, and no other node's (a long run of ops loads without each wire
    // working out every type before it again)
    {
        index();
        std::vector<NodeId> stack{w.to.node};
        std::set<NodeId> seen;
        while (!stack.empty()) {
            NodeId id = stack.back();
            stack.pop_back();
            if (!seen.insert(id).second) continue;
            types_.erase(id);
            auto it = out_.find(id);
            if (it == out_.end()) continue;
            for (size_t i : it->second) stack.push_back(wires_[i].to.node);
        }
    }
    // With the wire in place (the target's typing reads it), and every node after it: a list
    // flowing on may reach an op that would give a list per item
    try {
        checkLoops({w});
        checkWire(w);
        checkTypesFrom({w.to.node});
    } catch (...) {
        wires_.pop_back();
        invalidate();
        throw;
    }
}

void Graph::connectAll(const std::vector<Wire>& wires) {
    // Upstream first: a wire's types are checked against what its source gives now, so a node's
    // own inputs are connected before the wires out of it (a node run per item gives a list only
    // once its list is wired in, and what reads that list takes a list)
    std::map<std::string, std::vector<const Wire*>> into;
    for (auto& w : wires) into[w.to.node].push_back(&w);
    std::set<std::string> done;
    struct Step {
        const std::vector<const Wire*>* wires;
        size_t next = 0;
    };
    std::vector<Step> steps;
    auto visit = [&](const std::string& node) {
        if (!done.insert(node).second) return;
        if (auto it = into.find(node); it != into.end()) steps.push_back({&it->second});
    };
    for (auto& w : wires) {
        visit(w.to.node);
        while (!steps.empty()) {
            Step& step = steps.back();
            if (step.next < step.wires->size()) {
                visit((*step.wires)[step.next++]->from.node);
                continue;
            }
            for (const Wire* ready : *step.wires) connect(*ready);
            steps.pop_back();
        }
    }
}

void Graph::loadWires(const std::vector<Wire>& wires) {
    for (auto& w : wires) place(w);
    invalidate();
    checkLoops(wires);
}

void Graph::validate() const {
    for (auto& [id, n] : nodes_) {
        checkBypass(n, false);
        checkRepeat(n, false);
    }
    for (auto& w : wires_) checkEnds(w);
}

const Wire* Graph::wireInto(const NodeId& n, const std::string& port) const {
    index();
    auto it = into_.find(PortRef{n, port});
    return it == into_.end() ? nullptr : &wires_[it->second];
}

std::vector<const Wire*> Graph::wiresInto(const NodeId& n) const {
    index();
    std::vector<const Wire*> out;
    auto it = in_.find(n);
    if (it == in_.end()) return out;
    for (size_t i : it->second) out.push_back(&wires_[i]);
    return out;
}

std::vector<const Wire*> Graph::readers(const NodeId& n, const std::string& port) const {
    index();
    std::vector<const Wire*> out;
    auto it = out_.find(n);
    if (it == out_.end()) return out;
    for (size_t i : it->second) {
        if (wires_[i].from.port == port) out.push_back(&wires_[i]);
    }
    return out;
}

size_t Graph::readerCount(const NodeId& n, const std::string& port) const {
    index();
    auto it = out_.find(n);
    if (it == out_.end()) return 0;
    return static_cast<size_t>(std::count_if(it->second.begin(), it->second.end(), [&](size_t i) {
        return wires_[i].from.port == port;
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

void Graph::relink() {
    invalidate();
    for (auto& [id, n] : nodes_) {
        if (n.kind != Node::Kind::Chain) continue;
        auto it = chains_.find(n.chain);
        n.def = it == chains_.end() || it->second->failure ? nullptr : it->second;
    }
}

void Graph::setChain(const std::string& name, std::shared_ptr<const ChainDef> def) {
    Unchecked left;
    putChain(name, std::move(def), left);
    judgeRefused(left);
    check(left);
}

void Graph::putChain(const std::string& name, std::shared_ptr<const ChainDef> def,
                     Unchecked& left) {
    if (!def) graphError(engine_errors::chainUnknown, {{"chain", name}});
    chains_[name] = std::move(def);
    relink();
    left.chains.insert(name);
    left.judge = true;
}

Graph Graph::chainsAsWritten() const {
    Graph g;
    g.chains_ = chains_;
    for (auto& [name, def] : g.chains_) {
        if (def->written) def = def->written;
    }
    return g;
}

std::shared_ptr<const ChainDef> Graph::judged(std::shared_ptr<const ChainDef> def) const {
    try {
        checkChain(*def);
        return def;
    } catch (const OpError& e) {
        auto refused = std::make_shared<ChainDef>();
        refused->id = def->id;
        refused->failure = ChainFailure{e.id(), e.values()};
        refused->written = std::move(def);
        return refused;
    }
}

void Graph::judgeRefused(Unchecked& left) {
    if (!left.judge) return;
    const Graph all = chainsAsWritten();
    for (auto& [name, def] : chains_) {
        if (!def->written) continue;
        def = all.judged(def->written);
        if (!def->failure) left.chains.insert(name); // its instances' wires have ports now
    }
    relink();
}

void Graph::checkChains(const std::set<std::string>& set) const {
    const Graph all = chainsAsWritten();
    for (auto& name : set) {
        if (const ChainDef* def = chain(name)) all.checkChain(*def);
    }
    // The definitions that use them are checked again at their interface with them
    for (auto& [other, d] : chains_) {
        if (set.count(other) || d->failure) continue;
        bool uses = std::any_of(d->nodes.begin(), d->nodes.end(), [&](const auto& kv) {
            return kv.second.kind == Node::Kind::Chain && set.count(kv.second.chain);
        });
        if (uses) all.checkChain(*d);
    }
    std::vector<NodeId> instances;
    for (auto& [id, n] : nodes_) {
        if (n.kind == Node::Kind::Chain && set.count(n.chain)) instances.push_back(id);
    }
    if (instances.empty()) return;
    const std::set<NodeId> theirs(instances.begin(), instances.end());
    for (auto& w : wires_) {
        if (theirs.count(w.from.node) || theirs.count(w.to.node)) checkWire(w);
    }
    checkTypesFrom(std::move(instances));
}

void Graph::loadChains(ChainMap chains) {
    chains_ = std::move(chains);
    const Graph all = chainsAsWritten();
    for (auto& [name, def] : chains_) {
        if (!def->failure) def = all.judged(def);
    }
    relink();
}

void Graph::check(const Unchecked& left) const {
    // The wires a later edit didn't take out again
    std::vector<Wire> wires;
    for (auto& w : left.wires) {
        const Wire* now = wireInto(w.to.node, w.to.port);
        if (now && now->from == w.from) wires.push_back(w);
    }
    checkLoops(wires); // first: no type follows from a loop
    if (!left.chains.empty()) checkChains(left.chains);
    for (auto& id : left.repeats) {
        if (const Node* n = node(id)) checkInstanceRepeat(*n);
    }
    for (auto& id : left.bypasses) {
        if (const Node* n = node(id)) checkInstanceBypass(*n);
    }
    std::vector<NodeId> nodes = left.nodes;
    for (auto& w : wires) {
        checkWire(w);
        nodes.push_back(w.to.node);
    }
    checkTypesFrom(std::move(nodes));
}

Graph Graph::applied(const std::vector<Edit>& edits) const {
    Graph g = *this;
    g.invalidate();
    Unchecked left;
    for (auto& e : edits) g.apply(e, left);
    // What the edits asked of the graph on the way says nothing of its types now
    g.invalidate();
    g.judgeRefused(left);
    g.check(left);
    return g;
}

void Graph::apply(const Edit& e, Unchecked& left) {
    auto connectLater = [&](const Wire& w) {
        place(w);
        left.wires.push_back(w);
    };
    auto target = [&]() -> Node& {
        auto it = nodes_.find(e.nodeId);
        if (it == nodes_.end()) graphError(engine_errors::graphUnknownNode, {{"node", e.nodeId}});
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
        connectLater(e.wire);
        break;
    case Edit::Kind::Disconnect:
        disconnect(e.wire.to);
        break;
    case Edit::Kind::AddNode:
        // Kept as the document has it, as a load does: a repeat or bypass it can't do fails its run
        addNode(e.node);
        for (auto& w : e.wires) connectLater(w);
        break;
    case Edit::Kind::RemoveNode:
        removeNode(e.nodeId);
        // One added again under the id is as its edit has it
        left.repeats.erase(e.nodeId);
        left.bypasses.erase(e.nodeId);
        break;
    case Edit::Kind::SetBypass: {
        Node& n = target();
        n.bypass = e.flag;
        checkBypass(n, true);
        left.bypasses.insert(n.id);
        break;
    }
    case Edit::Kind::SetLimits:
        target().limits = e.limits;
        break;
    case Edit::Kind::SetRepeat: {
        Node& n = target();
        n.repeat = e.repeat;
        checkRepeat(n, true);
        left.repeats.insert(n.id);
        break;
    }
    case Edit::Kind::SetInput: {
        Node& n = target();
        if (n.kind != Node::Kind::Input) {
            graphError(engine_errors::graphUnknownPort, {{"node", n.id}, {"port", kInputPort}});
        }
        n.value = e.input;
        // Its type may have changed: what's after it must still match
        left.nodes.push_back(n.id);
        break;
    }
    case Edit::Kind::SetChain:
        putChain(e.chainName, e.chainDef, left);
        break;
    case Edit::Kind::DropChain:
        // Its instances give no value (chainUnknown) until they name another definition
        if (!chains_.erase(e.chainName))
            graphError(engine_errors::chainUnknown, {{"chain", e.chainName}});
        left.judge = true;
        relink();
        break;
    case Edit::Kind::SetNodeChain: {
        Node& n = target();
        if (n.kind != Node::Kind::Chain) {
            graphError(engine_errors::chainUnknown, {{"chain", e.chainName}, {"node", n.id}});
        }
        auto it = chains_.find(e.chainName);
        if (it == chains_.end())
            graphError(engine_errors::chainUnknown, {{"chain", e.chainName}, {"node", n.id}});
        n.chain = e.chainName;
        n.def = it->second->failure ? nullptr : it->second;
        // The promoted values the new version still has stay; the others go with their rows
        for (auto p = n.params.begin(); p != n.params.end();) {
            p = n.def && n.def->param(p->first) ? std::next(p) : n.params.erase(p);
        }
        // Its wires are the ones the update keeps: every other wire into or out of it goes
        NodeId id = n.id;
        wires_.erase(
            std::remove_if(wires_.begin(), wires_.end(),
                           [&](const Wire& w) { return w.from.node == id || w.to.node == id; }),
            wires_.end());
        invalidate();
        for (auto& w : e.wires) {
            if (w.from.node != id && w.to.node != id)
                graphError(engine_errors::graphUnknownPort, {{"node", id}, {"port", w.to.port}});
            connectLater(w);
        }
        left.nodes.push_back(id);
        break;
    }
    }
}

} // namespace bineye::bitsmixer
