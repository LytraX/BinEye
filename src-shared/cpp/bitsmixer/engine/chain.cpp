#include "chain.h"

#include "engine/errors.h"

#include <algorithm>
#include <set>

namespace bineye::bitsmixer {

// ---- definitions --------------------------------------------------------------------------------

const Node* ChainDef::inputNode(const std::string& port) const {
    auto it = inputPorts.find(port);
    if (it == inputPorts.end()) return nullptr;
    auto n = nodes.find(it->second);
    return n == nodes.end() ? nullptr : &n->second;
}

const ChainOutput* ChainDef::output(const std::string& port) const {
    for (auto& o : outputs) {
        if (o.port == port) return &o;
    }
    return nullptr;
}

const ChainParam* ChainDef::param(const std::string& name) const {
    for (auto& p : params) {
        if (p.id == name) return &p;
    }
    return nullptr;
}

std::optional<VType> parseVType(const std::string& name) {
    auto base = [](const std::string& n) -> std::optional<ValueType> {
        if (n == "bytes") return ValueType::Bytes;
        if (n == "text") return ValueType::Text;
        if (n == "number") return ValueType::Number;
        if (n == "bool") return ValueType::Bool;
        if (n == "record") return ValueType::Record;
        if (n == "image") return ValueType::Image;
        return std::nullopt;
    };
    if (name.size() > 6 && name.rfind("list<", 0) == 0 && name.back() == '>') {
        auto item = base(name.substr(5, name.size() - 6));
        if (!item || !listItemType(*item)) return std::nullopt;
        return VType::listOf(*item);
    }
    auto t = base(name);
    if (!t) return std::nullopt;
    return VType(*t);
}

void finishChain(ChainDef& def) {
    def.inputPorts.clear();
    for (auto& [id, n] : def.nodes) {
        if (n.kind == Node::Kind::ChainInput) def.inputPorts.emplace(n.port, id);
        // An inner op's spec, as Graph::addNode resolves it: an unknown id or a newer version is
        // opaque, and gives no value inside as on a sheet
        if (n.kind == Node::Kind::Op) {
            const OpSpec* s = findOp(n.op);
            n.spec = s && n.opVersion <= s->version ? s : nullptr;
        }
    }
    for (auto& p : def.params) {
        p.wirable = !p.targets.empty();
        for (size_t i = 0; i < p.targets.size(); ++i) {
            const PortRef& t = p.targets[i];
            auto n = def.nodes.find(t.node);
            const OpSpec* s = n == def.nodes.end() || n->second.kind != Node::Kind::Op
                                  ? nullptr
                                  : findOp(n->second.op);
            const ParamSpec* ps = s ? s->param(t.port) : nullptr;
            if (!ps || !ps->wirable) p.wirable = false;
            if (ps && i == 0) p.portType = ps->portType;
        }
    }
    if (def.pairFrom.empty() && def.pairTo.empty() && def.inputPorts.size() == 1 &&
        def.outputs.size() == 1) {
        const Node* in = def.inputNode(def.inputPorts.begin()->first);
        if (in && in->valueType == def.outputs[0].valueType) {
            def.pairFrom = in->port;
            def.pairTo = def.outputs[0].port;
        }
    }
}

void Graph::checkChain(const ChainDef& def) const {
    // Its nodes and wires as a graph of their own: each wire checked as on a sheet, a Chain
    // input giving its declared type, a nested instance its definition's
    Graph body;
    body.chains_ = chains_;
    std::set<std::string> ports;
    for (auto& [id, n] : def.nodes) {
        if (n.kind == Node::Kind::ChainInput && !ports.insert(n.port).second)
            graphError(engine_errors::graphDuplicateNode, {{"node", n.port}});
        body.addNode(n);
    }
    body.connectAll(def.wires);
    for (auto& [id, n] : def.nodes) {
        if (!n.defaultFrom) continue;
        const PortRef& fallback = *n.defaultFrom;
        const Node* op = body.node(fallback.node);
        const auto actual = op ? body.outputType(*op, fallback.port) : std::nullopt;
        const auto wires = body.wiresInto(fallback.node);
        const Node* text = wires.size() == 1 ? body.node(wires.front()->from.node) : nullptr;
        // A default reads its own constant. It cannot depend on the boundary it supplies.
        if (!op || op->op != "list.make.lines" || !text || text->kind != Node::Kind::Input ||
            actual != n.valueType)
            graphError(engine_errors::chainInvalid,
                       {{"chain", def.id}, {"detail", "invalid list default for " + n.port}});
    }
    std::set<std::string> outs;
    for (auto& o : def.outputs) {
        if (!outs.insert(o.port).second)
            graphError(engine_errors::graphDuplicateNode, {{"node", o.port}});
        if (o.from.node.empty()) continue;
        const Node* src = body.node(o.from.node);
        if (!src) graphError(engine_errors::graphUnknownNode, {{"node", o.from.node}});
        if (src->kind == Node::Kind::Op && src->spec) {
            const Typing& ty = body.typing(*src);
            if (!ty.ok) graphError(*ty.error, ty.values);
        }
        auto t = body.outputType(*src, o.from.port);
        if (t && *t != o.valueType) {
            graphError(engine_errors::graphTypeMismatch, {{"from", o.from.node + "." + o.from.port},
                                                          {"fromType", typeName(*t)},
                                                          {"to", o.port},
                                                          {"toType", typeName(o.valueType)}});
        }
    }
    std::set<std::string> ids;
    for (auto& p : def.params) {
        if (!ids.insert(p.id).second || ports.count(p.id))
            graphError(engine_errors::graphDuplicateNode, {{"node", p.id}});
        if (p.targets.empty()) graphError(engine_errors::paramUnknown, {{"name", p.id}});
        const ParamSpec* first = nullptr;
        for (auto& t : p.targets) {
            const Node* n = body.node(t.node);
            if (!n) graphError(engine_errors::graphUnknownNode, {{"node", t.node}});
            if (n->kind != Node::Kind::Op)
                graphError(engine_errors::graphUnknownPort, {{"node", t.node}, {"port", t.port}});
            // A target's parameter takes the instance's value, so nothing inside may wire it
            if (body.wireInto(t.node, t.port))
                graphError(engine_errors::graphPortTaken, {{"node", t.node}, {"port", t.port}});
            if (!n->spec) continue; // opaque: its parameters are unknown here
            const ParamSpec* ps = n->spec->param(t.port);
            if (!ps) graphError(engine_errors::paramUnknown, {{"name", t.node + "." + t.port}});
            // One value for every target: the same parameter type
            if (first && ps->type != first->type)
                graphError(engine_errors::paramType,
                           {{"name", t.node + "." + t.port}, {"type", paramTypeName(first->type)}});
            if (!first) first = ps;
        }
    }
    if (!def.pairFrom.empty() || !def.pairTo.empty()) {
        const Node* in = def.inputNode(def.pairFrom);
        const ChainOutput* out = def.output(def.pairTo);
        if (!in || !out || in->valueType != out->valueType)
            graphError(engine_errors::bypassNoPair, {{"node", def.pairFrom}, {"op", def.id}});
    }
}

// ---- expansion ----------------------------------------------------------------------------------

namespace {

constexpr uint64_t kCountCap = UINT64_MAX / 4;

uint64_t addCount(uint64_t a, uint64_t b) {
    return a >= kCountCap || b >= kCountCap - a ? kCountCap : a + b;
}

ChainFailure failure(const ErrorId& e, std::vector<ErrorValue> values) {
    return ChainFailure{e, std::move(values)};
}

// The smaller of two limits; one left at its default takes the other
LimitOverride capOf(const LimitOverride& a, const LimitOverride& b) {
    if (a.kind != LimitOverride::Kind::Value) return b.kind == LimitOverride::Kind::Value ? b : a;
    if (b.kind != LimitOverride::Kind::Value) return a;
    return a.value <= b.value ? a : b;
}

NodeLimits capsOf(const NodeLimits& outer, const NodeLimits& own) {
    NodeLimits c;
    c.outputRatio = capOf(outer.outputRatio, own.outputRatio);
    c.outputAbsolute = capOf(outer.outputAbsolute, own.outputAbsolute);
    c.maxInput = capOf(outer.maxInput, own.maxInput);
    c.timeMs = capOf(outer.timeMs, own.timeMs);
    return c;
}

// An inner op's limits under its instances' caps: a cap below its own limit (or where it has
// none) replaces it; a node whose limits don't change keeps its key
void applyCaps(Node& n, const NodeLimits& caps) {
    const OpSpec* s = findOp(n.op);
    if (!s || n.opVersion > s->version) return;
    EffectiveLimits e = effectiveLimits(*s, n.limits);
    auto cap = [](const LimitOverride& c, double own, bool none, LimitOverride& out) {
        if (c.kind != LimitOverride::Kind::Value || c.value < 0) return;
        if (none || c.value < own) out = LimitOverride::of(c.value);
    };
    cap(caps.outputRatio, e.outputRatio, e.outputRatio <= 0, n.limits.outputRatio);
    cap(caps.outputAbsolute, static_cast<double>(e.outputAbsolute), e.outputAbsolute < 0,
        n.limits.outputAbsolute);
    cap(caps.maxInput, static_cast<double>(e.maxInput), e.maxInput < 0, n.limits.maxInput);
    cap(caps.timeMs, static_cast<double>(e.timeMs), e.timeMs < 0, n.limits.timeMs);
}

struct Expander {
    const Graph& g;
    Expansion& out;

    // What a definition's tree is, the same wherever it's used: the ids of the definitions in it
    // (its own too), how deep it nests (1: no instance inside), its size in engine nodes, and the
    // first reason it can't be expanded
    struct Facts {
        enum class State : uint8_t { New, Visiting, Done } state = State::New;
        std::set<std::string> ids;
        int height = 1;
        uint64_t size = 0;
        std::optional<ChainFailure> failure;
    };
    std::map<std::string, Facts> facts;

    const Facts& factsOf(const std::string& name) {
        Facts& f = facts[name];
        if (f.state != Facts::State::New) return f;
        f.state = Facts::State::Visiting;
        const ChainDef* def = g.chain(name);
        Facts r;
        if (def->failure) {
            f.state = Facts::State::Done;
            f.failure = def->failure;
            // Its wire's ends are ids of its own, which an instance further out can have too
            if (std::string(f.failure->error.name) == engine_errors::graphTypeMismatch.name)
                f.failure->values.push_back({"in", name});
            return f;
        }
        r.ids.insert(def->id);
        std::set<std::string> below;
        for (auto& [id, n] : def->nodes) {
            switch (n.kind) {
            case Node::Kind::Op:
            case Node::Kind::Input:
                r.size = addCount(r.size, 1);
                break;
            case Node::Kind::ChainInput:
                // Its default becomes an input node of its own
                if (n.value) r.size = addCount(r.size, 1);
                break;
            case Node::Kind::Chain: {
                if (r.failure) break;
                if (!g.chain(n.chain)) {
                    r.failure =
                        failure(engine_errors::chainUnknown, {{"chain", n.chain}, {"in", name}});
                    break;
                }
                if (auto why = modeRefusal(n, id, name)) {
                    r.failure = std::move(why);
                    break;
                }
                if (facts[n.chain].state == Facts::State::Visiting) {
                    // Reached again while its own tree is walked: it contains itself
                    r.failure =
                        failure(engine_errors::chainCycle, {{"chain", n.chain}, {"through", name}});
                    break;
                }
                const Facts& c = factsOf(n.chain);
                if (c.failure) {
                    r.failure = c.failure;
                    break;
                }
                below.insert(c.ids.begin(), c.ids.end());
                r.height = std::max(r.height, c.height + 1);
                r.size = addCount(r.size, c.size);
                break;
            }
            }
        }
        // A chain inside itself by id, at another version too
        if (!r.failure && below.count(def->id))
            r.failure = failure(engine_errors::chainCycle, {{"chain", name}, {"through", name}});
        r.ids.insert(below.begin(), below.end());
        r.state = Facts::State::Done;
        f = std::move(r);
        return f;
    }

    struct Scope {
        const std::map<NodeId, Node>* nodes = nullptr;
        const std::vector<Wire>* wires = nullptr;
        std::map<PortRef, const Wire*> into; // the wires into ports, in this scope
        std::string prefix;                  // "" on the sheet, else "<path>/"
        Scope* parent = nullptr;
        const Node* instance = nullptr; // a node of the parent's
        const ChainDef* def = nullptr;
        std::string chainName; // the definition's name
        NodeLimits caps;
        ChainInstance* info = nullptr;
        std::map<NodeId, std::unique_ptr<Scope>> children; // by the instance's id here
        std::set<NodeId> kept; // the instances here kept as one node (group or bypassed)
        // The promoted values for each inner node: (parameter, value)
        std::map<NodeId, std::vector<std::pair<std::string, RawParam>>> promoted;
    };

    // How an instance runs: kept as one node when it's bypassed, repeats, or runs per item (its
    // ports' types, from the sheet's graph or from its definition's own)
    ChainInstance::Mode modeOf(const Scope& s, const Node& n) {
        if (n.bypass) return ChainInstance::Mode::Bypassed;
        if (n.repeat || !liftedPortOf(s, n).empty()) return ChainInstance::Mode::Group;
        return ChainInstance::Mode::Inlined;
    }

    // The first port whose list runs an instance per item, or ""
    std::string liftedPortOf(const Scope& s, const Node& n) {
        const Graph& types = s.def ? bodyOf(s.chainName) : g;
        const Node* own = types.node(n.id);
        if (!own) return {};
        const Typing& t = types.typing(*own);
        return t.ok && t.lifted ? t.liftedPorts.front() : std::string();
    }

    void indexWires(Scope& s) {
        for (auto& w : *s.wires) s.into.emplace(w.to, &w);
    }

    void record(Scope& s, const NodeId& id) {
        for (Scope* p = &s; p && p->info; p = p->parent) p->info->inner.push_back(id);
    }

    // Repeat or bypass on an instance whose definition has no pair; repeating until it fails a
    // definition no input fails. `in`: the definition holding it, "" on the sheet.
    std::optional<ChainFailure> modeRefusal(const Node& n, const NodeId& id,
                                            const std::string& in) {
        const ChainDef* def = g.chain(n.chain);
        if (!def || def->failure || (!n.repeat && !n.bypass)) return std::nullopt;
        std::vector<ErrorValue> where{{"node", id}, {"chain", n.chain}};
        if (!in.empty()) where.push_back({"in", in});
        if (def->pairFrom.empty())
            return failure(n.bypass ? engine_errors::chainBypass : engine_errors::chainRepeat,
                           where);
        if (!n.bypass && n.repeat->until == RepeatMode::Until::Fails &&
            !chainFailsOnInput(*def, g.chains())) {
            where[1] = {"op", n.chain};
            return failure(engine_errors::repeatNeverFails, where);
        }
        return std::nullopt;
    }

    // Each definition's own graph (Graph::chainBody), for its inner instances' types
    std::map<std::string, Graph> bodies;
    bool collectInputs;
    const Graph& bodyOf(const std::string& name) {
        auto it = bodies.find(name);
        if (it == bodies.end()) it = bodies.emplace(name, g.chainBody(*g.chain(name))).first;
        return it->second;
    }

    // An instance on the sheet: why it can't be expanded, or nothing
    std::optional<ChainFailure> refusal(const Node& n, uint64_t& total) {
        if (!g.chain(n.chain)) return failure(engine_errors::chainUnknown, {{"chain", n.chain}});
        if (auto why = modeRefusal(n, n.id, "")) return why;
        const Facts& f = factsOf(n.chain);
        if (f.failure) return f.failure;
        if (f.height > kChainMaxDepth) {
            return failure(engine_errors::chainTooDeep,
                           {{"chain", n.chain}, {"depth", std::to_string(kChainMaxDepth)}});
        }
        // A wire whose type the instance doesn't take, or a list that would make lists of what
        // has none
        if (const Typing& t = g.typing(n); !collectInputs && !n.bypass && !t.ok)
            return failure(*t.error, t.values);
        uint64_t after = addCount(total, f.size);
        if (after > kChainMaxNodes) {
            return failure(engine_errors::chainTooLarge,
                           {{"chain", n.chain},
                            {"nodes", after >= kCountCap ? "?" : std::to_string(after)},
                            {"limit", std::to_string(kChainMaxNodes)}});
        }
        total = after;
        return std::nullopt;
    }

    void addNodes(Scope& s, uint64_t& total) {
        for (auto& [id, n] : *s.nodes) {
            NodeId path = s.prefix + id;
            switch (n.kind) {
            case Node::Kind::Op: {
                if (!s.def) {
                    out.graph.addExpanded(n);
                    break;
                }
                Node c = n;
                c.id = path;
                if (auto it = s.promoted.find(id); it != s.promoted.end()) {
                    for (auto& [param, value] : it->second) c.params[param] = value;
                }
                applyCaps(c, s.caps);
                out.graph.addExpanded(std::move(c));
                record(s, path);
                break;
            }
            case Node::Kind::Input: {
                Node c = n;
                c.id = path;
                out.graph.addExpanded(std::move(c));
                if (s.def) record(s, path);
                break;
            }
            case Node::Kind::ChainInput:
                if (n.value) {
                    Node c;
                    c.id = path;
                    c.kind = Node::Kind::Input;
                    c.value = n.value;
                    out.graph.addExpanded(std::move(c));
                    record(s, path);
                }
                break;
            case Node::Kind::Chain: {
                ChainInstance& info = out.instances[path];
                info.chain = n.chain;
                auto why = n.failure;
                if (!s.def)
                    if (auto r = refusal(n, total))
                        why = std::make_shared<const ChainFailure>(std::move(*r));
                if (why) {
                    // Kept as a node that gives no value, with its reason
                    Node c = n;
                    c.id = path;
                    c.def = nullptr;
                    c.failure = std::move(why);
                    info.failure = c.failure;
                    out.graph.addExpanded(std::move(c));
                    break;
                }
                ChainInstance::Mode mode = modeOf(s, n);
                if (mode != ChainInstance::Mode::Inlined) {
                    // One node: its definition runs in its group job, or its pair passes through
                    Node c = n;
                    c.id = path;
                    c.def = g.chains().at(n.chain);
                    c.failure = nullptr;
                    c.limits = capsOf(s.caps, n.limits);
                    c.liftedPort = liftedPortOf(s, n);
                    info.mode = mode;
                    for (auto& o : c.def->outputs) info.outputs[o.port] = PortRef{path, o.port};
                    out.graph.addExpanded(std::move(c));
                    record(s, path);
                    s.kept.insert(id);
                    break;
                }
                auto child = std::make_unique<Scope>();
                child->def = g.chain(n.chain);
                child->chainName = n.chain;
                child->nodes = &child->def->nodes;
                child->wires = &child->def->wires;
                child->prefix = path + "/";
                child->parent = &s;
                child->instance = &n;
                child->caps = capsOf(s.caps, n.limits);
                child->info = &info;
                for (auto& p : child->def->params) {
                    auto v = n.params.find(p.id);
                    if (v == n.params.end()) continue;
                    for (auto& t : p.targets)
                        child->promoted[t.node].emplace_back(t.port, v->second);
                }
                indexWires(*child);
                addNodes(*child, total);
                s.children.emplace(id, std::move(child));
                break;
            }
            }
        }
    }

    // Where a port of this scope's node really comes from in the expanded graph
    std::optional<PortRef> source(const Scope& s, const PortRef& local) {
        auto it = s.nodes->find(local.node);
        if (it == s.nodes->end()) return std::nullopt;
        const Node& n = it->second;
        switch (n.kind) {
        case Node::Kind::Op:
        case Node::Kind::Input:
            return PortRef{s.prefix + local.node, local.port};
        case Node::Kind::ChainInput: {
            if (s.parent) {
                // Wired outside, to nothing: its default isn't its value
                if (wiredToNothing(*s.instance, n.port)) return std::nullopt;
                auto w = s.parent->into.find(PortRef{s.instance->id, n.port});
                if (w != s.parent->into.end()) return source(*s.parent, w->second->from);
            }
            if (n.defaultFrom) return source(s, *n.defaultFrom);
            if (n.value) return PortRef{s.prefix + local.node, kInputPort};
            return std::nullopt;
        }
        case Node::Kind::Chain: {
            auto c = s.children.find(local.node);
            // Refused: its kept node, which gives no value
            if (c == s.children.end()) return PortRef{s.prefix + local.node, local.port};
            const ChainOutput* o = c->second->def->output(local.port);
            if (!o) return std::nullopt;
            return source(*c->second, o->from);
        }
        }
        return std::nullopt;
    }

    static bool wiredToNothing(const Node& n, const std::string& port) {
        return std::find(n.noValue.begin(), n.noValue.end(), port) != n.noValue.end();
    }

    // A wire of this scope into the expanded graph, from its real source, or none it has
    void addWire(const Scope& s, const PortRef& from, const PortRef& to) {
        if (auto src = source(s, from))
            out.graph.wireExpanded({*src, to});
        else
            out.graph.stopExpanded(to);
    }

    void addWires(Scope& s) {
        for (auto& id : s.kept) {
            const NodeId path = s.prefix + id;
            const Node& n = *out.graph.node(path);
            if (!n.bypass || n.def->pairFrom.empty() || s.into.count({id, n.def->pairFrom}) ||
                wiredToNothing(n, n.def->pairFrom))
                continue;
            const Node& in = n.def->nodes.at(n.def->inputPorts.at(n.def->pairFrom));
            if (in.defaultFrom) {
                // A list default: the op that reads it, with its text (checkChain)
                const PortRef& list = *in.defaultFrom;
                auto copy = [&](const NodeId& inner) {
                    Node c = n.def->nodes.at(inner);
                    c.id = innerId(path, inner);
                    out.graph.addExpanded(std::move(c));
                };
                copy(list.node);
                for (auto& w : n.def->wires) {
                    if (w.to.node != list.node) continue;
                    copy(w.from.node);
                    out.graph.wireExpanded({{innerId(path, w.from.node), w.from.port},
                                            {innerId(path, w.to.node), w.to.port}});
                }
                out.graph.wireExpanded(
                    {{innerId(path, list.node), list.port}, {path, n.def->pairFrom}});
                continue;
            }
            if (!in.value) continue;
            Node value;
            value.id = innerId(path, "@" + n.def->pairFrom);
            value.kind = Node::Kind::Input;
            value.value = in.value;
            out.graph.wireExpanded({{value.id, kInputPort}, {path, n.def->pairFrom}});
            out.graph.addExpanded(std::move(value));
        }
        if (collectInputs && s.def) {
            for (auto& [id, n] : *s.nodes) {
                if (n.kind == Node::Kind::ChainInput)
                    out.inputs[s.prefix + id] = source(s, {id, kInputPort});
            }
        }
        for (auto& w : *s.wires) {
            auto t = s.nodes->find(w.to.node);
            if (t == s.nodes->end()) continue;
            if (t->second.kind == Node::Kind::Chain && s.kept.count(w.to.node)) {
                // Into a kept instance's port or promoted parameter, from its real source
                addWire(s, w.from, {s.prefix + w.to.node, w.to.port});
                continue;
            }
            if (t->second.kind != Node::Kind::Op) continue;
            if (!s.def) {
                // On the sheet: an op's wire as it is, unless it reads an instance
                auto from = s.nodes->find(w.from.node);
                if (from != s.nodes->end() && from->second.kind != Node::Kind::Chain) {
                    out.graph.wireExpanded(w);
                    continue;
                }
            }
            addWire(s, w.from, {s.prefix + w.to.node, w.to.port});
        }
        if (s.def && s.parent) {
            for (auto& p : s.def->params) {
                if (wiredToNothing(*s.instance, p.id)) {
                    for (auto& t : p.targets) out.graph.stopExpanded({s.prefix + t.node, t.port});
                    continue;
                }
                auto w = s.parent->into.find(PortRef{s.instance->id, p.id});
                if (w == s.parent->into.end()) continue;
                for (auto& t : p.targets)
                    addWire(*s.parent, w->second->from, {s.prefix + t.node, t.port});
            }
            for (auto& o : s.def->outputs) {
                if (auto src = source(s, o.from)) s.info->outputs[o.port] = *src;
            }
        }
        for (auto& [id, c] : s.children) addWires(*c);
    }
};

} // namespace

std::string groupOf(const std::map<NodeId, ChainInstance>& instances, const NodeId& path) {
    // The outermost group node on the path: what's inside it runs in its job
    for (size_t at = path.find('/'); at != std::string::npos; at = path.find('/', at + 1)) {
        auto it = instances.find(path.substr(0, at));
        if (it != instances.end() && it->second.mode == ChainInstance::Mode::Group)
            return it->first;
    }
    return "";
}

Expansion expand(const Graph& graph, bool collectInputs) {
    Expansion out;
    bool any = std::any_of(graph.nodes().begin(), graph.nodes().end(),
                           [](const auto& kv) { return kv.second.kind == Node::Kind::Chain; });
    if (!any) {
        out.graph = graph;
        return out;
    }
    Expander x{graph, out, {}, {}, collectInputs};
    Expander::Scope top;
    top.nodes = &graph.nodes();
    top.wires = &graph.wires();
    x.indexWires(top);
    // The sheet's own nodes count first; then each instance, in their ids' order
    uint64_t total = 0;
    for (auto& [id, n] : graph.nodes()) {
        if (n.kind != Node::Kind::Chain) total = addCount(total, 1);
    }
    x.addNodes(top, total);
    x.addWires(top);
    for (auto& [path, info] : out.instances) std::sort(info.inner.begin(), info.inner.end());
    return out;
}

} // namespace bineye::bitsmixer
