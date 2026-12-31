#include "group.h"

#include "engine/errors.h"

#include <algorithm>
#include <chrono>
#include <cstring>
#include <functional>
#include <set>

namespace bineye::bitsmixer {

// ---- repeat's rules -----------------------------------------------------------------------------

// Repeat's text rule: valid UTF-8 (no overlongs, surrogates or code points past
// U+10FFFF) with no control characters but tab, LF and CR (C0, DEL and C1 are refused)
bool readableText(const Rope& v) {
    std::vector<uint8_t> buf(static_cast<size_t>(std::min<uint64_t>(64 * 1024, v.size() + 1)));
    int need = 0;
    uint32_t cp = 0, min = 0;
    for (uint64_t at = 0; at < v.size();) {
        size_t n = v.read(at, buf.size(), buf.data());
        if (!n) return false;
        at += n;
        for (size_t i = 0; i < n; ++i) {
            uint8_t b = buf[i];
            if (need == 0) {
                if (b < 0x80) {
                    if ((b < 0x20 && b != 0x09 && b != 0x0a && b != 0x0d) || b == 0x7f)
                        return false;
                } else if ((b & 0xe0) == 0xc0) {
                    need = 1, cp = b & 0x1fu, min = 0x80;
                } else if ((b & 0xf0) == 0xe0) {
                    need = 2, cp = b & 0x0fu, min = 0x800;
                } else if ((b & 0xf8) == 0xf0) {
                    need = 3, cp = b & 0x07u, min = 0x10000;
                } else {
                    return false;
                }
                continue;
            }
            if ((b & 0xc0) != 0x80) return false;
            cp = cp << 6 | (b & 0x3fu);
            if (--need) continue;
            if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return false;
            if (cp >= 0x80 && cp <= 0x9f) return false;
        }
    }
    return need == 0;
}

// Two values' bytes are equal (repeat's `same`)
bool sameBytes(const Rope& a, const Rope& b) {
    if (a.size() != b.size()) return false;
    size_t room = static_cast<size_t>(std::min<uint64_t>(64 * 1024, a.size() + 1));
    std::vector<uint8_t> x(room), y(room);
    for (uint64_t at = 0; at < a.size();) {
        size_t n = a.read(at, x.size(), x.data());
        if (!n || b.read(at, n, y.data()) != n || std::memcmp(x.data(), y.data(), n) != 0)
            return false;
        at += n;
    }
    return true;
}

// A list's items are each readable text (repeat's text rule on a list)
bool readableItems(const Rope& v) {
    try {
        list::Reader r(v);
        for (uint64_t i = 0; i < r.count(); ++i) {
            if (!readableText(r.itemRope(i))) return false;
        }
        return true;
    } catch (const SourceReadError&) {
        throw; // says nothing about the items
    } catch (const OpError&) {
        return false;
    }
}

// Two lists have the same items (repeat's `same` on a list): their layouts may differ (a
// Split's list shares its input, a list made per item holds its items)
bool sameItems(const Rope& a, const Rope& b) {
    try {
        list::Reader x(a), y(b);
        if (x.count() != y.count() || x.itemType() != y.itemType()) return false;
        for (uint64_t i = 0; i < x.count(); ++i) {
            if (!sameBytes(x.itemRope(i), y.itemRope(i))) return false;
        }
        return true;
    } catch (const SourceReadError&) {
        throw; // says nothing about the items
    } catch (const OpError&) {
        return false;
    }
}

void pairList(std::vector<std::string>& lists, const std::string& pairPort) {
    if (std::find(lists.begin(), lists.end(), pairPort) == lists.end()) lists.push_back(pairPort);
}

bool samePass(const Rope& before, const Rope& after, bool list, bool oneInput) {
    if (!oneInput) return list ? sameItems(before, after) : sameBytes(before, after);
    try {
        list::Reader r(after);
        for (uint64_t i = 0; i < r.count(); ++i) {
            if (!sameBytes(before, r.itemRope(i))) return false;
        }
        return true;
    } catch (const SourceReadError&) {
        throw; // says nothing about the items
    } catch (const OpError&) {
        return false;
    }
}

// ---- the program --------------------------------------------------------------------------------

namespace {

using Slot = GroupProgram::Slot;
using Step = GroupProgram::Step;

std::shared_ptr<const GroupFailure> failureOf(const std::string& key,
                                              std::vector<ErrorValue> values, NodeId node,
                                              bool closed = false) {
    return std::make_shared<const GroupFailure>(
        GroupFailure{key, cappedErrorValues(std::move(values)), node, closed});
}

// The main input of an op: the bypass pair's input, else its first input
int mainInputOf(const OpSpec& s) {
    int from, to;
    if (s.bypassPair(from, to)) return from;
    return s.inputs.empty() ? -1 : 0;
}

EffectiveLimits nodeLimits(const NodeLimits& l) {
    // An instance has no spec of its own: its limits are only what it sets
    EffectiveLimits e;
    if (l.outputAbsolute.kind == LimitOverride::Kind::Value)
        e.outputAbsolute = static_cast<int64_t>(l.outputAbsolute.value);
    if (l.outputRatio.kind == LimitOverride::Kind::Value) e.outputRatio = l.outputRatio.value;
    if (l.maxInput.kind == LimitOverride::Kind::Value)
        e.maxInput = static_cast<int64_t>(l.maxInput.value);
    if (l.timeMs.kind == LimitOverride::Kind::Value)
        e.timeMs = static_cast<int64_t>(l.timeMs.value);
    return e;
}

bool repeatsOk(const Node& n) {
    int from, to;
    return n.spec && n.spec->repeatPair(from, to) &&
           (n.repeat->until != RepeatMode::Until::Fails || n.spec->failsOnInput);
}

struct Compiler {
    const ChainMap& chains;
    GroupProgram& p;
    const Graph* body = nullptr;   // the definition expanded
    std::map<PortRef, int> slotOf; // a node's output in `body`, and the slot that holds it
    std::set<NodeId> portNodes;    // the placeholder nodes of the instance's ports
    bool stops = false;            // a wire or a port in it brings nothing

    int add(Slot s) {
        p.slots.push_back(std::move(s));
        return static_cast<int>(p.slots.size()) - 1;
    }
    int fail(std::shared_ptr<const GroupFailure> f) {
        Slot s;
        s.kind = Slot::Kind::Fail;
        s.failure = std::move(f);
        return add(std::move(s));
    }
    int none() { return add(Slot{}); }
    int empty(std::shared_ptr<const GroupFailure> f) {
        int k = fail(std::move(f));
        p.slots.back().empty = true;
        return k;
    }
    // Nothing is in the port `name` of the node at `path`
    int missing(const std::string& name, const std::string& path) {
        return empty(failureOf("engine.errors.inputMissing", {{"name", name}}, path));
    }
    bool isEmpty(int slot) const { return slot >= 0 && p.slots[static_cast<size_t>(slot)].empty; }

    std::string pathOf(const NodeId& local) const { return p.path + "/" + local; }

    // The slot a wire's source gives, -1 when nothing is wired
    int wired(const NodeId& node, const std::string& port) const {
        const Wire* w = body->wireInto(node, port);
        if (!w) return -1;
        auto it = slotOf.find(w->from);
        return it == slotOf.end() ? -1 : it->second;
    }

    // Every node of the expanded definition, upstream first
    std::vector<NodeId> order() const {
        std::map<NodeId, size_t> waits;
        std::map<NodeId, std::vector<NodeId>> next;
        for (auto& [id, n] : body->nodes()) waits[id] = 0;
        for (auto& w : body->wires()) {
            if (!waits.count(w.from.node) || !waits.count(w.to.node)) continue;
            ++waits[w.to.node];
            next[w.from.node].push_back(w.to.node);
        }
        std::vector<NodeId> ready, out;
        for (auto& [id, k] : waits) {
            if (!k) ready.push_back(id);
        }
        while (!ready.empty()) {
            NodeId id = ready.back();
            ready.pop_back();
            out.push_back(id);
            for (auto& to : next[id]) {
                if (--waits[to] == 0) ready.push_back(to);
            }
        }
        return out;
    }

    // The slot that keeps an op from running in any run: an empty one it reads, or a needed input
    // with no wire; -1 when it runs
    int emptyInput(const NodeId& id, const Node& n, const Typing& ty) {
        const OpSpec& s = *n.spec;
        int from = -1, to = -1;
        if (n.repeat) s.repeatPair(from, to);
        for (size_t i = 0; i < s.inputs.size(); ++i) {
            const PortSpec& in = s.inputs[i];
            int slot = wired(id, in.id);
            bool lifted = std::find(ty.liftedPorts.begin(), ty.liftedPorts.end(), in.id) !=
                          ty.liftedPorts.end();
            bool goesOn = in.absentWhenFailed && !lifted && static_cast<int>(i) != from;
            if (slot < 0 && (!in.optional || (!goesOn && body->wireInto(id, in.id))))
                return missing(in.id, pathOf(id));
            if (isEmpty(slot) && !goesOn) return slot;
        }
        for (auto& pp : s.params) {
            if (!pp.wirable || !body->wireInto(id, pp.id)) continue;
            int slot = wired(id, pp.id);
            if (slot < 0) return missing(pp.id, pathOf(id));
            if (isEmpty(slot)) return slot;
        }
        return -1;
    }

    // The port that has a single value where the definition has a list: the types held as it
    // joined the graph, so a list that never comes made what is before the port run once
    const Wire* lostList(const NodeId& id, const Typing& ty) const {
        if (!stops || ty.error != &engine_errors::graphTypeMismatch) return nullptr;
        for (const Wire* w : body->wiresInto(id)) {
            for (auto& v : ty.values) {
                if (v.name == "to" && v.value == id + "." + w->to.port) return w;
            }
        }
        return nullptr;
    }

    void opNode(const NodeId& id, const Node& n) {
        std::string path = pathOf(id);
        auto allGive = [&](int slot) {
            for (auto& o : n.spec->outputs) slotOf[{id, o.id}] = slot;
            p.stoppedOps[path] = n.spec->id;
        };
        auto failAll = [&](std::shared_ptr<const GroupFailure> f) {
            if (!n.spec) {
                slotOf[{id, "out"}] = fail(f);
                return;
            }
            for (auto& o : n.spec->outputs) slotOf[{id, o.id}] = fail(f);
        };
        if (!n.spec) {
            failAll(failureOf("engine.errors.opUnknown",
                              {{"op", n.op}, {"version", std::to_string(n.opVersion)}}, path));
            return;
        }
        if (n.failure) {
            allGive(empty(failureOf(std::string("engine.errors.") + n.failure->error.name,
                                    n.failure->values, path)));
            return;
        }
        const OpSpec& s = *n.spec;
        if (n.bypass) {
            int from, to;
            if (!s.bypassPair(from, to)) {
                failAll(
                    failureOf("engine.errors.bypassNoPair", {{"node", path}, {"op", s.id}}, path));
                return;
            }
            for (size_t o = 0; o < s.outputs.size(); ++o) {
                if (static_cast<int>(o) == to) {
                    int in = wired(id, s.inputs[static_cast<size_t>(from)].id);
                    slotOf[{id, s.outputs[o].id}] =
                        in >= 0 ? in : missing(s.inputs[static_cast<size_t>(from)].id, path);
                } else {
                    slotOf[{id, s.outputs[o].id}] = fail(failureOf(
                        "engine.errors.bypassNoValue", {{"port", s.outputs[o].id}}, path));
                }
            }
            return;
        }
        if (auto* port = n.stoppedBy()) {
            allGive(missing(*port, path));
            return;
        }
        if (n.repeat && !repeatsOk(n)) {
            int from, to;
            bool pair = s.repeatPair(from, to);
            failAll(
                failureOf(pair ? "engine.errors.repeatNeverFails" : "engine.errors.repeatNoPair",
                          {{"node", path}, {"op", s.id}}, path));
            return;
        }
        if (n.repeat) {
            int from, to;
            s.repeatPair(from, to);
            const auto& input = s.inputs[static_cast<size_t>(from)].id;
            if (wired(id, input) < 0) {
                allGive(missing(input, path));
                return;
            }
        }
        const Typing& ty = body->typing(n);
        if (int slot = emptyInput(id, n, ty); slot >= 0) {
            allGive(slot);
            return;
        }
        if (!ty.ok) {
            if (const Wire* w = lostList(id, ty)) {
                allGive(missing(w->to.port, path));
                return;
            }
            failAll(failureOf(std::string("engine.errors.") + ty.error->name, ty.values, path));
            return;
        }
        opStep(id, n, ty, -1);
        for (size_t o = 0; o < s.outputs.size() && !ty.lifted; ++o)
            if (s.outputs[o].apart) opStep(id, n, ty, static_cast<int>(o));
    }

    // The step that runs the op, or the one that makes its output `part` apart
    void opStep(const NodeId& id, const Node& n, const Typing& ty, int part) {
        const OpSpec& s = *n.spec;
        const std::string path = pathOf(id);
        Step st;
        st.kind = Step::Kind::Op;
        st.path = path;
        st.spec = &s;
        st.part = part;
        st.params = n.params;
        st.limits = effectiveLimits(s, n.limits);
        st.mainIndex = mainInputOf(s);
        for (auto& in : s.inputs) st.ins.emplace_back(in.id, wired(id, in.id));
        const std::vector<int> none;
        const auto& unread = part < 0 ? none : s.outputs[static_cast<size_t>(part)].without;
        for (size_t k = 0; k < s.params.size(); ++k) {
            const ParamSpec& pp = s.params[k];
            if (std::find(unread.begin(), unread.end(), static_cast<int>(k)) != unread.end())
                st.params.erase(pp.id);
            else if (pp.wirable)
                st.ins.emplace_back(pp.id, wired(id, pp.id));
        }
        bool all = true;
        for (size_t o = 0; o < s.outputs.size(); ++o) {
            const bool made =
                !ty.leftOutAt(o) && (part < 0 ? !s.outputs[o].apart : static_cast<int>(o) == part);
            st.absent.push_back(!made);
            all = all && made;
        }
        if (all) st.absent.clear();
        for (size_t o = 0; o < ty.outputs.size(); ++o)
            st.outTypes.push_back(ty.lifted && !ty.leftOutAt(o) ? VType(ty.outputs[o].base)
                                                                : ty.outputs[o]);
        st.inTypes = ty.inputs;
        st.listParams = ty.listParams;
        st.lifted = ty.lifted;
        st.liftedPorts = ty.liftedPorts;
        for (auto& t : ty.outputs) st.outItems.push_back(t.base);
        if (s.skipParam >= 0) {
            const ParamSpec& sp = s.params[static_cast<size_t>(s.skipParam)];
            std::string v = sp.type == ParamType::Bool ? (sp.defaultValue.b ? "true" : "false")
                                                       : sp.defaultValue.s;
            if (auto it = n.params.find(sp.id); it != n.params.end()) {
                if (it->second.kind == RawParam::Kind::String) v = it->second.s;
                if (it->second.kind == RawParam::Kind::Bool) v = it->second.b ? "true" : "false";
            }
            st.skip = v == s.skipEquals;
        }
        if (n.repeat) {
            st.repeat = *n.repeat;
            s.repeatPair(st.pairIn, st.pairOut);
            ValueType t = s.outputs[static_cast<size_t>(st.pairOut)].type;
            st.textRule = n.repeat->text && (t == ValueType::Bytes || t == ValueType::Text);
        }
        size_t index = p.steps.size();
        for (size_t o = 0; o < s.outputs.size(); ++o) {
            Slot sl;
            sl.kind = Slot::Kind::Out;
            sl.step = index;
            sl.out = o;
            int k = add(std::move(sl));
            st.outs.push_back(k);
            if (st.makes(o))
                slotOf[{id, s.outputs[o].id}] = k;
            else if (const ErrorId* why = ty.leftOutAt(o))
                slotOf[{id, s.outputs[o].id}] = empty(failureOf(
                    std::string("engine.errors.") + why->name, Graph::leftOutValues(n), path));
        }
        p.steps.push_back(std::move(st));
    }

    void chainNode(const NodeId& id, const Node& n) {
        std::string path = pathOf(id);
        const ChainDef* def = n.def.get();
        if (n.failure || !def) {
            // Kept with its reason: what reads it fails with it
            std::shared_ptr<const GroupFailure> f;
            if (n.failure)
                f = failureOf(std::string("engine.errors.") + n.failure->error.name,
                              n.failure->values, path);
            else
                f = failureOf("engine.errors.chainUnknown", {{"chain", n.chain}}, path);
            p.refusals[path] = f;
            for (auto& w : body->wires()) {
                if (w.from.node == id && !slotOf.count(w.from))
                    slotOf[w.from] = n.failure ? empty(f) : fail(f);
            }
            return;
        }
        if (n.bypass) {
            for (auto& o : def->outputs) {
                if (o.port == def->pairTo) {
                    int in = wired(id, def->pairFrom);
                    slotOf[{id, o.port}] = in >= 0 ? in : missing(def->pairFrom, path);
                } else {
                    slotOf[{id, o.port}] =
                        fail(failureOf("engine.errors.bypassNoValue", {{"port", o.port}}, path));
                }
            }
            return;
        }
        std::set<std::string> empty;
        for (const Wire* w : body->wiresInto(id)) {
            if (isEmpty(wired(id, w->to.port))) empty.insert(w->to.port);
        }
        Step st;
        st.kind = Step::Kind::Group;
        st.path = path;
        st.sub = compileGroup(*body, id, chains, path, std::move(empty));
        const GroupProgram& sub = *st.sub;
        for (auto& port : sub.ports) st.ins.emplace_back(port, wired(id, port));
        st.lifted = !sub.liftedPorts.empty();
        st.liftedPorts = sub.liftedPorts;
        for (auto& t : sub.outTypes) {
            st.outTypes.push_back(t);
            st.outItems.push_back(t.base);
        }
        st.limits = sub.limits;
        // Without a value in its pair input or from its pair output no pass runs: only a request
        // on a node inside does, which runs it once
        const auto runs = std::find_if(st.ins.begin(), st.ins.end(),
                                       [&](auto& in) { return in.first == sub.pairFrom; });
        if (n.repeat && runs != st.ins.end() && !sub.emptyOutput(static_cast<size_t>(sub.pairTo))) {
            st.repeat = *n.repeat;
            for (size_t i = 0; i < st.ins.size(); ++i) {
                if (st.ins[i].first == sub.pairFrom) st.pairIn = static_cast<int>(i);
            }
            st.pairOut = sub.pairTo;
            VType t = def->outputs[static_cast<size_t>(sub.pairTo)].valueType;
            st.repeatList = st.lifted || t.list;
            st.textRule =
                n.repeat->text && (t.base == ValueType::Bytes || t.base == ValueType::Text);
        }
        size_t index = p.steps.size();
        for (size_t o = 0; o < def->outputs.size(); ++o) {
            Slot sl;
            sl.kind = Slot::Kind::Out;
            sl.step = index;
            sl.out = o;
            int k = add(std::move(sl));
            st.outs.push_back(k);
            if (sub.emptyOutput(o)) {
                k = add(sub.slots[static_cast<size_t>(sub.outputs[o].second)]);
            }
            slotOf[{id, def->outputs[o].port}] = k;
        }
        p.steps.push_back(std::move(st));
    }
};

} // namespace

std::shared_ptr<const GroupProgram> compileGroup(const Graph& around, const NodeId& id,
                                                 const ChainMap& chains, const NodeId& path,
                                                 std::set<std::string> empty) {
    auto prog = std::make_shared<GroupProgram>();
    GroupProgram& p = *prog;
    const Node& g = *around.node(id);
    const ChainDef& def = *g.def;
    empty.insert(g.noValue.begin(), g.noValue.end());
    auto given = [&](const std::string& port) {
        return around.wireInto(id, port) && !empty.count(port);
    };
    p.chain = g.chain;
    p.path = path;
    p.limits = nodeLimits(g.limits);
    const Typing& ty = around.typing(g);
    // The items are those of the lists that come; with none of them there is nothing to run on
    std::string noItems;
    if (ty.ok) {
        for (auto& port : ty.liftedPorts) {
            if (!empty.count(port)) p.liftedPorts.push_back(port);
        }
        if (p.liftedPorts.empty())
            noItems = ty.liftedPorts.empty() ? g.liftedPort : ty.liftedPorts.front();
        p.outTypes = ty.outputs;
    }
    if (p.outTypes.size() != def.outputs.size()) {
        p.outTypes.clear();
        for (auto& o : def.outputs) p.outTypes.push_back(o.valueType);
    }
    p.pairFrom = def.pairFrom;
    for (size_t o = 0; o < def.outputs.size(); ++o) {
        if (def.outputs[o].port == def.pairTo) p.pairTo = static_cast<int>(o);
    }
    auto lifted = [&](const std::string& port) {
        return std::find(p.liftedPorts.begin(), p.liftedPorts.end(), port) != p.liftedPorts.end();
    };
    // A port's value in one run: its item's type when it runs per item
    auto placeholder = [&](const std::string& port, VType declared) {
        auto v = std::make_shared<InputValue>();
        auto t = around.inputType(id, port);
        VType one = t ? *t : declared;
        if (lifted(port)) one = VType(one.base);
        v->type = one;
        v->key = itemPlaceholder(port);
        return std::shared_ptr<const InputValue>(std::move(v));
    };

    // The definition as a sheet of its own: each given port a placeholder input, an unwired one
    // its default (or nothing), the promoted values in their targets, a wired promoted parameter
    // a placeholder wired into each target
    Graph sheet;
    sheet.useChains(chains);
    std::map<NodeId, std::optional<PortRef>> redirect; // a Chain input read through another node
    std::set<NodeId> ports;
    for (auto& [nid, n] : def.nodes) {
        if (n.kind == Node::Kind::ChainInput) {
            if (empty.count(n.port)) {
                redirect[nid] = std::nullopt;
                continue;
            }
            bool pass = g.repeat && !g.bypass && n.port == def.pairFrom;
            if (pass && !given(n.port)) p.pairDefault = n.value;
            if (given(n.port) || (pass && n.value)) {
                Node in;
                in.id = nid;
                in.kind = Node::Kind::Input;
                in.value = placeholder(n.port, n.valueType);
                sheet.addExpanded(std::move(in));
                ports.insert(nid);
                p.ports.push_back(n.port);
            } else if (n.defaultFrom) {
                redirect[nid] = *n.defaultFrom;
            } else if (n.value) {
                Node in;
                in.id = nid;
                in.kind = Node::Kind::Input;
                in.value = n.value;
                sheet.addExpanded(std::move(in));
            } else {
                redirect[nid] = std::nullopt; // its readers have no input
            }
            continue;
        }
        Node c = n;
        if (c.kind == Node::Kind::Chain) {
            auto it = chains.find(c.chain);
            c.def = it == chains.end() || it->second->failure ? nullptr : it->second;
        }
        sheet.addExpanded(std::move(c));
    }
    std::map<NodeId, std::vector<std::pair<std::string, RawParam>>> promoted;
    for (auto& pp : def.params) {
        auto v = g.params.find(pp.id);
        if (v == g.params.end()) continue;
        for (auto& t : pp.targets) promoted[t.node].emplace_back(t.port, v->second);
    }
    for (auto& pp : def.params) {
        if (empty.count(pp.id)) {
            for (auto& t : pp.targets) sheet.stopExpanded(t);
            continue;
        }
        if (!pp.wirable || !given(pp.id)) continue;
        Node in;
        in.id = "@" + pp.id;
        in.kind = Node::Kind::Input;
        in.value = placeholder(pp.id, VType(pp.portType));
        ports.insert(in.id);
        sheet.addExpanded(std::move(in));
        p.ports.push_back(pp.id);
        for (auto& t : pp.targets) sheet.wireExpanded({{"@" + pp.id, kInputPort}, t});
    }
    if (!promoted.empty()) {
        // The values go into a copy of each target (Graph keeps its nodes const to callers)
        Graph again;
        again.useChains(chains);
        for (auto& [nid, n] : sheet.nodes()) {
            Node c = n;
            if (auto it = promoted.find(nid); it != promoted.end()) {
                for (auto& [param, value] : it->second) c.params[param] = value;
            }
            again.addExpanded(std::move(c));
        }
        for (auto& w : sheet.wires()) again.wireExpanded(w);
        sheet = std::move(again);
    }
    for (auto& w : def.wires) {
        Wire c = w;
        if (auto r = redirect.find(w.from.node); r != redirect.end()) {
            if (!r->second) {
                sheet.stopExpanded(w.to);
                continue;
            }
            c.from = *r->second;
        }
        sheet.wireExpanded(c);
    }

    Expansion ex = expand(sheet, true);
    Compiler cc{chains, p, &ex.graph, {}, ports};
    for (auto& [nid, n] : ex.graph.nodes()) cc.stops = cc.stops || !n.noValue.empty();
    for (auto& nid : cc.order()) {
        const Node& n = *ex.graph.node(nid);
        switch (n.kind) {
        case Node::Kind::Input:
            if (ports.count(nid)) {
                Slot s;
                s.kind = Slot::Kind::Port;
                s.port = nid.rfind('@', 0) == 0 ? nid.substr(1) : def.nodes.at(nid).port;
                cc.slotOf[{nid, kInputPort}] = cc.add(std::move(s));
            } else if (n.value && n.value->failure) {
                cc.slotOf[{nid, kInputPort}] =
                    cc.fail(failureOf(std::string("engine.errors.") + n.value->failure->error.name,
                                      n.value->failure->values, innerId(path, nid)));
            } else if (n.value) {
                Slot s;
                s.kind = Slot::Kind::Const;
                s.value = n.value;
                cc.slotOf[{nid, kInputPort}] = cc.add(std::move(s));
            }
            break;
        case Node::Kind::Op:
            cc.opNode(nid, n);
            break;
        case Node::Kind::Chain:
            cc.chainNode(nid, n);
            break;
        case Node::Kind::ChainInput:
            break;
        }
    }
    auto sourceSlot = [&](const PortRef& from) {
        if (auto it = cc.slotOf.find(from); it != cc.slotOf.end()) return it->second;
        if (auto it = p.refusals.find(innerId(path, from.node)); it != p.refusals.end())
            return cc.fail(it->second);
        return -1;
    };
    for (auto& [nid, n] : ex.graph.nodes()) {
        auto& outputs = p.probeOutputs[innerId(path, nid)];
        if (n.kind == Node::Kind::Op && n.spec) {
            for (auto& o : n.spec->outputs) outputs.emplace_back(o.id, sourceSlot({nid, o.id}));
        } else if (n.kind == Node::Kind::Chain && n.def) {
            for (auto& o : n.def->outputs) outputs.emplace_back(o.port, sourceSlot({nid, o.port}));
        } else {
            const char* port = n.kind == Node::Kind::Input ? kInputPort : "out";
            outputs.emplace_back(port, sourceSlot({nid, port}));
        }
    }
    for (auto& [nid, ref] : redirect) ex.inputs[nid] = ref;
    for (auto& [nid, source] : ex.inputs) {
        p.probeOutputs[innerId(path, nid)] = {{kInputPort, source ? sourceSlot(*source) : -1}};
    }
    for (auto& [nid, instance] : ex.instances) {
        if (instance.mode != ChainInstance::Mode::Inlined || instance.failure) continue;
        auto nested = chains.find(instance.chain);
        if (nested == chains.end()) continue;
        auto& outputs = p.probeOutputs[innerId(path, nid)];
        for (auto& o : nested->second->outputs) {
            auto from = instance.outputs.find(o.port);
            outputs.emplace_back(o.port,
                                 from == instance.outputs.end() ? -1 : sourceSlot(from->second));
        }
    }
    // The outputs' sources, through what the definition's level became
    for (auto& o : def.outputs) {
        int slot = -1;
        if (!o.from.node.empty()) {
            PortRef from = o.from;
            auto src = def.nodes.find(from.node);
            if (src != def.nodes.end() && src->second.kind == Node::Kind::ChainInput) {
                if (auto r = redirect.find(from.node); r != redirect.end()) {
                    if (r->second)
                        from = *r->second;
                    else
                        from = PortRef{};
                } else {
                    from.port = kInputPort;
                }
            } else if (src != def.nodes.end() && src->second.kind == Node::Kind::Chain) {
                auto in = ex.instances.find(from.node);
                if (in != ex.instances.end() && !in->second.failure) {
                    auto out = in->second.outputs.find(from.port);
                    from = out == in->second.outputs.end() ? PortRef{} : out->second;
                }
            }
            if (!from.node.empty()) slot = sourceSlot(from);
        }
        const ErrorId* left = p.liftedPorts.empty() ? nullptr : ty.leftOutAt(p.outputs.size());
        if (!noItems.empty())
            slot = cc.missing(noItems, path);
        else if (left && !g.bypass)
            slot = cc.empty(failureOf(std::string("engine.errors.") + left->name,
                                      Graph::leftOutValues(g), path));
        else if (slot < 0)
            slot = cc.missing(o.port, path);
        p.outputs.emplace_back(o.port, slot);
    }
    if (g.repeat && !g.bypass && p.pairTo >= 0) {
        const bool noInput = std::find(p.ports.begin(), p.ports.end(), p.pairFrom) == p.ports.end();
        const int out = p.outputs[static_cast<size_t>(p.pairTo)].second;
        if (noInput || cc.isEmpty(out)) {
            const int slot = noInput ? cc.missing(p.pairFrom, path) : out;
            for (auto& output : p.outputs) output.second = slot;
        }
    }
    // The step whose outputs are the definition's, in their order, read by nothing else: a run
    // per item writes them straight into its lists
    for (Step& st : p.steps) {
        if (st.kind != Step::Kind::Op || st.lifted || st.repeat || !st.absent.empty() ||
            st.outs.size() != p.outputs.size())
            continue;
        bool same = true;
        for (size_t k = 0; k < st.outs.size(); ++k)
            same = same && p.outputs[k].second == st.outs[k];
        for (const Step& other : p.steps) {
            for (auto& [port, slot] : other.ins) {
                for (int out : st.outs) same = same && slot != out;
            }
        }
        st.writesOutputs = same;
    }
    return prog;
}

ValueKey itemPlaceholder(const std::string& port) {
    KeyHasher h;
    h.add(std::string("bm.group.item")).add(port);
    return h.finish();
}

static std::vector<std::optional<ValueKey>> recipeSlots(
    const GroupProgram& p, ChunkHashAlgo algo, const std::map<std::string, ValueKey>& portKeys,
    bool probe = false) {
    std::vector<std::optional<ValueKey>> keys(p.slots.size());
    for (size_t i = 0; i < p.slots.size(); ++i) {
        const Slot& s = p.slots[i];
        switch (s.kind) {
        case Slot::Kind::Port: {
            auto it = portKeys.find(s.port);
            keys[i] = it != portKeys.end() ? it->second : itemPlaceholder(s.port);
            break;
        }
        case Slot::Kind::Const:
            keys[i] = s.value->key;
            break;
        case Slot::Kind::Fail: {
            KeyHasher h;
            h.add(std::string("bm.group.fail")).add(s.failure->key).add(s.failure->node);
            if (probe) {
                for (auto& v : s.failure->values) h.add(v.name).add(v.value);
            }
            keys[i] = h.finish();
            break;
        }
        case Slot::Kind::Out:
        case Slot::Kind::None:
            break;
        }
    }
    auto modeKey = [](KeyHasher& h, const std::optional<RepeatMode>& m) {
        if (!m) return;
        h.add(std::string("bm.repeat")).add(std::string(repeatUntilName(m->until)));
        h.add(m->max).add(uint64_t{m->text}).add(m->pass).add(m->maxSize);
    };
    for (const Step& st : p.steps) {
        ValueKey run;
        if (st.kind == Step::Kind::Op) {
            std::vector<KeyInput> inputs;
            for (auto& [port, slot] : st.ins) {
                KeyInput in;
                in.id = port;
                if (slot >= 0 && keys[static_cast<size_t>(slot)]) {
                    in.present = true;
                    in.key = *keys[static_cast<size_t>(slot)];
                }
                inputs.push_back(in);
            }
            KeyHasher h;
            h.add(opRunKey(*st.spec, algo, st.params, inputs, st.limits,
                           {st.inTypes, st.outTypes, st.liftedPorts, st.listParams, st.part}));
            modeKey(h, st.repeat);
            run = h.finish();
        } else {
            std::map<std::string, ValueKey> sub;
            KeyHasher h;
            h.add(std::string("bm.group"));
            for (auto& [port, slot] : st.ins) {
                if (slot < 0 || !keys[static_cast<size_t>(slot)]) continue;
                bool liftedPort = std::find(st.liftedPorts.begin(), st.liftedPorts.end(), port) !=
                                  st.liftedPorts.end();
                // The step fails with any input that failed, also one that no output reads. A port
                // run per item is the recipe's placeholder.
                h.add(port).add(*keys[static_cast<size_t>(slot)]);
                if (!liftedPort) sub[port] = *keys[static_cast<size_t>(slot)];
            }
            if (st.sub->pairDefault && !sub.count(st.sub->pairFrom))
                sub[st.sub->pairFrom] = st.sub->pairDefault->key;
            h.add(recipeKey(*st.sub, algo, sub));
            h.add(static_cast<uint64_t>(st.limits.outputAbsolute))
                .add(static_cast<uint64_t>(st.limits.timeMs));
            if (st.repeat) h.add(st.sub->pairFrom).add(static_cast<uint64_t>(st.sub->pairTo));
            modeKey(h, st.repeat);
            run = h.finish();
        }
        for (size_t o = 0; o < st.outs.size(); ++o)
            keys[static_cast<size_t>(st.outs[o])] = outputKey(run, o);
    }
    return keys;
}

ValueKey recipeKey(const GroupProgram& p, ChunkHashAlgo algo,
                   const std::map<std::string, ValueKey>& portKeys) {
    auto keys = recipeSlots(p, algo, portKeys);
    KeyHasher h;
    h.add(std::string("bm.group.recipe"));
    // A list of an output's values has its type in it
    for (auto& t : p.outTypes) h.add(static_cast<uint64_t>(t.base)).add(uint64_t{t.list});
    for (auto& [port, slot] : p.outputs) {
        h.add(port);
        if (slot >= 0 && keys[static_cast<size_t>(slot)])
            h.add(*keys[static_cast<size_t>(slot)]);
        else
            h.add(std::string("none"));
    }
    return h.finish();
}

static void collectProbeRecipes(const GroupProgram& p, ChunkHashAlgo algo,
                                const std::map<std::string, ValueKey>& portKeys,
                                ProbeRecipes& recipes, const ValueKey* context) {
    auto keys = recipeSlots(p, algo, portKeys, true);
    for (auto& [node, outs] : p.probeOutputs) {
        auto& ports = recipes[node];
        for (auto& [port, slot] : outs) {
            KeyHasher h;
            h.add(port);
            if (context) h.add(*context);
            if (slot >= 0 && keys[static_cast<size_t>(slot)])
                h.add(*keys[static_cast<size_t>(slot)]);
            ports.push_back(h.finish());
        }
    }
    for (auto& [node, f] : p.refusals) {
        KeyHasher h;
        h.add(f->key).add(f->node);
        if (context) h.add(*context);
        for (auto& v : f->values) h.add(v.name).add(v.value);
        recipes[node] = {h.finish()};
    }
    for (auto& st : p.steps) {
        if (!st.sub) continue;
        std::map<std::string, ValueKey> sub;
        for (auto& [port, slot] : st.ins) {
            if (slot >= 0 && keys[static_cast<size_t>(slot)])
                sub[port] = *keys[static_cast<size_t>(slot)];
        }
        if (st.sub->pairDefault && !sub.count(st.sub->pairFrom))
            sub[st.sub->pairFrom] = st.sub->pairDefault->key;
        KeyHasher h;
        if (context) h.add(*context);
        // A probe inside the step observes its selected run, including its Repeat mode.
        if (!st.outs.empty()) h.add(*keys[static_cast<size_t>(st.outs.front())]);
        const auto nestedContext = h.finish();
        collectProbeRecipes(*st.sub, algo, sub, recipes, &nestedContext);
    }
}

void probeRecipes(const GroupProgram& p, ChunkHashAlgo algo,
                  const std::map<std::string, ValueKey>& portKeys, ProbeRecipes& recipes) {
    collectProbeRecipes(p, algo, portKeys, recipes, nullptr);
}

const GroupProgram::Step* GroupProgram::step(const NodeId& at) const {
    for (const Step& st : steps) {
        if (st.path == at) return &st;
        if (st.kind == Step::Kind::Group && at.compare(0, st.path.size() + 1, st.path + "/") == 0)
            return st.sub->step(at);
    }
    return nullptr;
}

std::string GroupProgram::opOf(const NodeId& at) const {
    if (auto it = stoppedOps.find(at); it != stoppedOps.end()) return it->second;
    for (const Step& st : steps) {
        if (st.path == at) return st.spec ? st.spec->id : std::string();
        if (st.sub && at.compare(0, st.path.size() + 1, st.path + "/") == 0)
            return st.sub->opOf(at);
    }
    return std::string();
}

const GroupFailure* GroupProgram::emptyOutput(size_t output) const {
    if (output >= outputs.size() || outputs[output].second < 0) return nullptr;
    const Slot& slot = slots[static_cast<size_t>(outputs[output].second)];
    return slot.empty ? slot.failure.get() : nullptr;
}

const GroupFailure* GroupProgram::probeEmpty(const NodeId& node, size_t port) const {
    if (auto it = probeOutputs.find(node); it != probeOutputs.end()) {
        if (port >= it->second.size() || it->second[port].second < 0) return nullptr;
        const Slot& slot = slots[static_cast<size_t>(it->second[port].second)];
        return slot.empty ? slot.failure.get() : nullptr;
    }
    for (const Step& st : steps) {
        if (st.sub && node.compare(0, st.path.size() + 1, st.path + "/") == 0)
            return st.sub->probeEmpty(node, port);
    }
    return nullptr;
}

// ---- the runner ---------------------------------------------------------------------------------

namespace {

// An op run's cost in a slice's budget, its bytes aside (as an item's of a node run per item)
constexpr uint64_t kRunCost = 256;
// The first chunk of an item's value: short values stay short in memory
constexpr size_t kItemChunk = 4096;

using Failed = std::shared_ptr<const GroupFailure>;

// Adds the item's number to a failure, as a node run per item names its item
Failed withItem(const Failed& f, uint64_t item, uint64_t items) {
    auto g = std::make_shared<GroupFailure>(*f);
    for (auto it = g->values.begin(); it != g->values.end();) {
        it = it->name == "item" || it->name == "items" ? g->values.erase(it) : std::next(it);
    }
    g->values.push_back({"item", std::to_string(item + 1)});
    g->values.push_back({"items", std::to_string(items)});
    return g;
}

} // namespace

struct GroupRunner::Work {
    virtual ~Work() = default;
    // About `room` bytes; adds what it took to `spent`. True once done: `out` and `failed` hold
    // each output's value or failure.
    virtual bool advance(uint64_t room, uint64_t& spent) = 0;
    std::vector<Rope> out;
    std::vector<Failed> failed;
    // The failure is the op's own input error: Items that don't fit: Skip may leave it out
    bool own = false;
    // With `keep`: a nested group node's run whose inner values a request reads (its first item,
    // or its last pass)
    virtual std::unique_ptr<GroupRunner> takeKept() { return nullptr; }
};

namespace {

using Work = GroupRunner::Work;

// One op's run on whole values, in steps: a streaming op is fed its main input's pieces, a whole
// op is stepped (WholeOp::step)
struct OpRun : Work {
    Store& store;
    const Step& st;
    const CancelToken& cancel;
    CancelToken timed;
    RunInputs given;
    std::unique_ptr<PreparedRun> pr;
    std::vector<ChunkSink> sinks;
    std::unique_ptr<OpContext> ctx;
    std::unique_ptr<Op> op;
    Progress progress;
    uint64_t fed = 0;
    bool begun = false;
    // Writing into the job's lists (GroupRunner::writeOutputsTo): each output's start there
    std::vector<ChunkSink>* lists = nullptr;
    std::vector<uint64_t> starts;

    OpRun(Store& s, const Step& step, RunInputs in, const CancelToken& c)
        : store(s), st(step), cancel(c), timed(&c), given(std::move(in)) {}

    std::vector<ChunkSink>& outs() { return lists ? *lists : sinks; }

    void failWith(const OpError& e) {
        auto f =
            failureOf(e.key(st.spec->id), e.values(), sourceErrorNode(e, st.path), sourceClosed(e));
        own = !e.id().engine && e.kind() == OpError::Kind::Input;
        out.assign(st.spec->outputs.size(), Rope());
        failed.assign(st.spec->outputs.size(), f);
    }

    bool advance(uint64_t room, uint64_t& spent) override {
        uint64_t start = spent;
        try {
            if (!begun) {
                spent += kRunCost;
                timed.setDeadline(st.limits.timeMs);
                pr = std::make_unique<PreparedRun>(
                    prepareRun(*st.spec, st.params, given, st.limits, {}, st.listParams));
                if (lists) {
                    starts.reserve(lists->size());
                    for (auto& sink : *lists) {
                        starts.push_back(sink.written());
                        const auto owned = sink.ownBytes();
                        const auto budget = pr->limits.outputBudget;
                        sink.setBudget(owned + std::min(budget, UINT64_MAX - owned));
                    }
                } else {
                    sinks.reserve(st.spec->outputs.size());
                    for (size_t p = 0; p < st.spec->outputs.size(); ++p)
                        sinks.emplace_back(store, pr->limits.outputBudget, kItemChunk);
                }
                ctx = std::make_unique<OpContext>(*st.spec, pr->params, pr->inputs, outs(),
                                                  progress, st.limits.timeMs >= 0 ? timed : cancel,
                                                  pr->limits, &store, st.outTypes, st.inTypes);
                if (!lists) ctx->setAbsent(st.absent);
                op = st.spec->make();
                begun = true;
                if (st.spec->shape == Shape::Streaming)
                    static_cast<StreamingOp*>(op.get())->begin(*ctx);
            }
            if (spent - start >= room) return false;
            if (st.spec->shape == Shape::Streaming) {
                auto* sop = static_cast<StreamingOp*>(op.get());
                const Rope* main =
                    st.mainIndex >= 0 && static_cast<size_t>(st.mainIndex) < pr->inputs.size()
                        ? &pr->inputs[static_cast<size_t>(st.mainIndex)].rope()
                        : nullptr;
                if (main) {
                    for (size_t k = main->findPiece(fed); k < main->pieceCount(); ++k) {
                        if (spent - start >= room) return false;
                        ctx->checkCancel();
                        const Piece& pc = main->piece(k);
                        auto skip = static_cast<size_t>(fed - main->pieceStart(k));
                        ChunkPin pin(pc.chunk);
                        sop->push(*ctx, ByteSpan{pin.data() + pc.offset + skip, pc.length - skip});
                        fed += pc.length - skip;
                        spent += pc.length - skip;
                    }
                }
                ctx->checkCancel();
                sop->end(*ctx);
                ctx->checkCancel();
                if (ctx->hasOutputFailure()) ctx->checkInputSources();
            } else {
                auto* wop = dynamic_cast<WholeOp*>(op.get());
                if (!wop) throw std::logic_error(st.spec->id + ": a whole op must be a WholeOp");
                ctx->checkCancel();
                const uint64_t remaining = room - (spent - start);
                if (!wop->stepWithSourceCache(*ctx, remaining)) {
                    ctx->checkCancel();
                    spent = std::max(spent, start + room);
                    return false;
                }
                for (auto& v : pr->inputs) spent += v.size();
            }
            ctx->checkCancel();
        } catch (const OpError& e) {
            cancel.check();
            if (lists && lists->size() == 1 && lists->front().wholeBudgetExceeded()) {
                out.resize(1);
                failed.resize(1);
            } else {
                failWith(e);
            }
            drop();
            return true;
        }
        size_t n = outs().size();
        out.resize(n);
        failed.assign(n, nullptr);
        for (size_t p = 0; p < n; ++p) {
            if (auto* f = ctx->outputFailure(p)) {
                failed[p] = failureOf(f->key, f->values, st.path);
                own = f->key.rfind(st.spec->id + ".", 0) == 0;
                continue;
            }
            if (!lists) out[p] = sinks[p].finish();
        }
        drop();
        return true;
    }

    void drop() {
        ctx.reset();
        op.reset();
        pr.reset();
        sinks.clear();
        if (lists) {
            for (auto& l : *lists) l.setBudget(UINT64_MAX);
        }
    }
};

// Writes an item's value into a list's payload: a short one copied (a list of many short items
// stays a few chunks), a long one shared
void appendItemImpl(ChunkSink& sink, const Rope& v) {
    if (v.size() >= 64 * 1024) {
        sink.appendShared(v);
        return;
    }
    for (size_t k = 0; k < v.pieceCount(); ++k) {
        const Piece& pc = v.piece(k);
        ChunkPin pin(pc.chunk);
        sink.write(pin.data() + pc.offset, pc.length);
    }
}

// Runs one item after another, each a Work made for it, and writes each output's items into a
// list (a node run per item inside the item, or a nested group node per item)
struct ListRun : Work {
    Store& store;
    std::vector<list::Reader> lists;
    std::vector<std::string> ports;
    std::vector<ValueType> outItems;
    std::function<std::unique_ptr<Work>(uint64_t i)> make;
    bool skip = false;
    std::vector<bool> absent; // Step::absent
    NodeId node;              // for listLengths
    uint64_t count = 0, next = 0, skipped = 0, firstSkipped = 0;
    std::vector<ChunkSink> sinks;
    std::vector<std::unique_ptr<list::Builder>> builders;
    std::unique_ptr<Work> cur;
    std::vector<Failed> alone; // why an output has no value where the others do
    bool begun = false;
    SourceChunkWalk inputChunks;

    std::unique_ptr<GroupRunner> kept;

    explicit ListRun(Store& s) : store(s) {}
    std::unique_ptr<GroupRunner> takeKept() override { return std::move(kept); }

    bool advance(uint64_t room, uint64_t& spent) override {
        SourceChunkWalk::Scope inputScope(inputChunks, &spent);
        uint64_t start = spent;
        if (!begun) {
            begun = true;
            for (size_t k = 1; k < lists.size(); ++k) {
                if (lists[k].count() != lists[0].count()) {
                    auto f = failureOf("engine.errors.listLengths",
                                       {{"a", ports[0]},
                                        {"aCount", std::to_string(lists[0].count())},
                                        {"b", ports[k]},
                                        {"bCount", std::to_string(lists[k].count())}},
                                       node);
                    failed.assign(outItems.size(), f);
                    out.assign(outItems.size(), Rope());
                    return true;
                }
            }
            count = lists.empty() ? 0 : lists[0].count();
            sinks.reserve(outItems.size());
            for (size_t p = 0; p < outItems.size(); ++p)
                sinks.emplace_back(store, UINT64_MAX, kItemChunk);
            for (size_t p = 0; p < outItems.size(); ++p) {
                auto& builder = builders.emplace_back();
                if (p >= absent.size() || !absent[p])
                    builder = std::make_unique<list::Builder>(store, sinks[p], outItems[p]);
            }
            alone.resize(outItems.size());
        }
        try {
            while (next < count) {
                if (!cur) cur = make(next);
                if (!cur->advance(room - std::min(room, spent - start), spent)) return false;
                if (next == 0) kept = cur->takeKept();
                bool bad = false;
                for (auto& f : cur->failed) bad = bad || f;
                if (bad && skip && cur->own) {
                    ++skipped;
                    if (!firstSkipped) firstSkipped = next + 1;
                } else {
                    // An output that failed alone has no value, and the others go on
                    bool some = false;
                    for (size_t p = 0; p < sinks.size(); ++p) {
                        if (!builders[p]) continue;
                        if (cur->failed[p]) {
                            alone[p] = withItem(cur->failed[p], next, count);
                            builders[p].reset();
                            sinks[p].finish();
                            continue;
                        }
                        some = true;
                        uint64_t at = sinks[p].written();
                        appendItemImpl(sinks[p], cur->out[p]);
                        builders[p]->add(at, sinks[p].written() - at);
                    }
                    if (!some) {
                        failed = alone;
                        out.assign(outItems.size(), Rope());
                        inputChunks.clear();
                        return true;
                    }
                }
                cur.reset();
                ++next;
                if (spent - start >= room && next < count) return false;
            }
            out.clear();
            for (size_t p = 0; p < sinks.size(); ++p) {
                out.emplace_back();
                if (!builders[p]) continue;
                builders[p]->setSkipped(skipped, firstSkipped);
                builders[p]->finish();
                out.back() = sinks[p].finish();
            }
            failed = alone;
        } catch (const OpError& e) {
            if (e.kind() == OpError::Kind::Cancelled || e.id().name == std::string("limitTime"))
                throw;
            // Around the items: the list's count limit, the store's budget
            auto f = failureOf(e.key(""), e.values(), node, sourceClosed(e));
            failed.assign(outItems.size(), f);
            out.assign(outItems.size(), Rope());
        }
        inputChunks.clear();
        return true;
    }
};

// A nested group node's one run (an item's, or a pass's): its own GroupRunner
struct SubRun : Work {
    std::unique_ptr<GroupRunner> runner;
    std::unique_ptr<GroupRunner> takeKept() override {
        runner->retainValues();
        return std::move(runner);
    }
    bool advance(uint64_t room, uint64_t& spent) override {
        if (!runner->advance(room, spent)) return false;
        out = runner->outputs();
        failed.assign(out.size(), runner->failure());
        if (!runner->failure()) failed.assign(out.size(), nullptr);
        return true;
    }
};

// A nested instance has a deadline for the run (one pass of Repeat) and a budget per whole output.
struct GroupLimits : Work {
    const Step& st;
    const CancelToken& parent;
    CancelToken token;
    std::unique_ptr<Work> inner;
    bool started = false;
    std::vector<bool> overBudget;

    GroupLimits(const Step& step, const CancelToken& cancel)
        : st(step), parent(cancel), token(&cancel) {}

    std::unique_ptr<GroupRunner> takeKept() override { return inner->takeKept(); }

    bool advance(uint64_t room, uint64_t& spent) override {
        if (!started) {
            token.setDeadline(st.limits.timeMs);
            started = true;
        }
        try {
            token.check();
            bool done = inner->advance(room, spent);
            token.check();
            if (!done) return false;
            out = std::move(inner->out);
            failed = std::move(inner->failed);
            own = inner->own;
            overBudget.resize(out.size());
            for (size_t p = 0; p < out.size(); ++p) {
                if (!failed[p] && st.limits.outputAbsolute >= 0 &&
                    out[p].size() > static_cast<uint64_t>(st.limits.outputAbsolute)) {
                    overBudget[p] = true;
                    failed[p] =
                        failureOf("engine.errors.limitOutput",
                                  {{"budget", byteCount(st.limits.outputAbsolute)}}, st.path);
                }
            }
        } catch (const OpError& e) {
            parent.check();
            out.assign(st.outs.size(), Rope());
            failed.assign(st.outs.size(),
                          failureOf(e.key(""), e.values(), st.path, sourceClosed(e)));
        }
        return true;
    }
};

// Repeat inside an item's run: the step's run again on its own pair output, with the rules of an
// op's Repeat (ENGINE.md, "Repeat"). The passes aren't cached: they're the item's values.
struct RepeatRun : Work {
    RepeatMode mode;
    int pairOut = -1;
    bool textRule = false, list = false, oneInput = false;
    int64_t timeMs = -1;
    std::chrono::steady_clock::time_point started;
    Rope input;
    std::function<std::unique_ptr<Work>(const Rope& main, bool laterPass)> make;
    uint64_t pass = 0;
    std::unique_ptr<Work> cur;
    struct Pass {
        std::vector<Rope> values;
        std::vector<Failed> failures;
    };
    Pass prev, chosen;
    std::unique_ptr<GroupRunner> kept, selected;

    std::unique_ptr<GroupRunner> takeKept() override { return std::move(kept); }

    uint64_t sizeLimit() const {
        if (mode.maxSize) return mode.maxSize;
        uint64_t in = input.size();
        return std::max<uint64_t>(kRepeatDefaultSize, in > UINT64_MAX / 4 ? UINT64_MAX : in * 4);
    }

    bool stopsAt(const Failed& f) const {
        return mode.until == RepeatMode::Until::Fails && endsRepeat(f->key);
    }

    bool finish(const Pass& last, uint64_t lastPass) {
        bool past = mode.pass > lastPass;
        if (mode.pass == 0 || past || mode.pass == lastPass) {
            out = last.values;
            failed = last.failures;
        } else {
            out = chosen.values;
            failed = chosen.failures;
            kept = std::move(selected);
        }
        return true;
    }

    bool advance(uint64_t room, uint64_t& spent) override {
        uint64_t start = spent;
        if (pass == 0) {
            pass = 1;
            if (timeMs >= 0) started = std::chrono::steady_clock::now();
        }
        for (;;) {
            if (!cur)
                cur = make(pass == 1 ? input : prev.values[static_cast<size_t>(pairOut)], pass > 1);
            if (!cur->advance(room - std::min(room, spent - start), spent)) return false;
            auto candidate = cur->takeKept();
            uint64_t k = pass;
            Failed bad;
            const auto* limits = dynamic_cast<const GroupLimits*>(cur.get());
            for (size_t p = 0; p < cur->failed.size(); ++p) {
                if (cur->failed[p] &&
                    !(limits && p < limits->overBudget.size() && limits->overBudget[p])) {
                    bad = cur->failed[p];
                    break;
                }
            }
            if (bad) {
                if (stopsAt(bad) && k > 1) return finish(prev, k - 1);
                kept = std::move(candidate);
                failed = cur->failed;
                for (auto& f : failed) f = bad;
                out.assign(failed.size(), Rope());
                own = cur->own;
                return true;
            }
            Pass outs{std::move(cur->out), std::move(cur->failed)};
            cur.reset();
            auto keepCandidate = [&] {
                if (mode.pass && mode.pass == k - 1) selected = std::move(kept);
                kept = std::move(candidate);
            };
            if (const Failed& f = outs.failures[static_cast<size_t>(pairOut)]) {
                if (stopsAt(f) && k > 1) return finish(prev, k - 1);
                keepCandidate();
                return finish(outs, k);
            }
            const Rope& v = outs.values[static_cast<size_t>(pairOut)];
            if (k > 1 && v.size() > sizeLimit()) return finish(prev, k - 1);
            if (textRule && !(list ? readableItems(v) : readableText(v))) {
                if (k > 1) return finish(prev, k - 1);
                kept = std::move(candidate);
                return finish(outs, 1);
            }
            const Rope& before = k == 1 ? input : prev.values[static_cast<size_t>(pairOut)];
            if (mode.until == RepeatMode::Until::Same &&
                samePass(before, v, list, k == 1 && oneInput)) {
                if (k > 1) return finish(prev, k - 1);
                kept = std::move(candidate);
                return finish(outs, 1);
            }
            keepCandidate();
            if (mode.pass == k) chosen = outs;
            if (k >= mode.max || (timeMs >= 0 && std::chrono::steady_clock::now() - started >=
                                                     std::chrono::milliseconds(timeMs)))
                return finish(outs, k);
            prev = std::move(outs);
            pass = k + 1;
            if (spent - start >= room) return false;
        }
    }
};

} // namespace

void appendListItem(ChunkSink& sink, const Rope& v) {
    appendItemImpl(sink, v);
}

struct GroupRunner::State {
    std::vector<Rope> values;
    std::vector<Failed> failures;
    std::vector<char> set; // the slot has its value (or failure)
    std::vector<char> needed;
    size_t next = 0;
    std::unique_ptr<Work> cur;
    // With `keep`: a nested group step's first run, for its inner values
    std::map<size_t, std::unique_ptr<GroupRunner>> nested;
    bool done = false;
};

GroupRunner::GroupRunner(Store& store, std::shared_ptr<const GroupProgram> program,
                         std::map<std::string, Rope> ports, const CancelToken& cancel,
                         std::shared_ptr<const GroupProbe> keep)
    : store_(store),
      program_(std::move(program)),
      cancel_(&cancel),
      keep_(std::move(keep)),
      state_(std::make_unique<State>()) {
    const GroupProgram& p = *program_;
    State& s = *state_;
    s.values.resize(p.slots.size());
    s.failures.resize(p.slots.size());
    s.set.assign(p.slots.size(), 0);
    for (size_t i = 0; i < p.slots.size(); ++i) {
        const Slot& sl = p.slots[i];
        switch (sl.kind) {
        case Slot::Kind::Port:
            if (auto it = ports.find(sl.port); it != ports.end()) {
                s.values[i] = it->second;
                s.set[i] = 1;
            }
            break;
        case Slot::Kind::Const:
            s.values[i] = sl.value->rope;
            s.set[i] = 1;
            break;
        case Slot::Kind::Fail:
            s.failures[i] = sl.failure;
            s.set[i] = 1;
            break;
        case Slot::Kind::Out:
        case Slot::Kind::None:
            break;
        }
    }
    // The steps the outputs need, upstream through the wires. With `keep`: every step, but one that
    // makes an output apart only when the outputs or the request need it
    s.needed.assign(p.steps.size(), 0);
    std::vector<int> stack;
    for (auto& [port, slot] : p.outputs) stack.push_back(slot);
    if (keep_) {
        if (auto it = p.probeOutputs.find(keep_->node);
            it != p.probeOutputs.end() && keep_->port < it->second.size())
            stack.push_back(it->second[keep_->port].second);
        for (const Step& st : p.steps)
            if (st.part < 0) stack.insert(stack.end(), st.outs.begin(), st.outs.end());
    }
    while (!stack.empty()) {
        int k = stack.back();
        stack.pop_back();
        if (k < 0 || p.slots[static_cast<size_t>(k)].kind != Slot::Kind::Out) continue;
        size_t st = p.slots[static_cast<size_t>(k)].step;
        if (s.needed[st]) continue;
        s.needed[st] = 1;
        for (auto& [port, slot] : p.steps[st].ins) stack.push_back(slot);
    }
}

GroupRunner::~GroupRunner() = default;

void GroupRunner::writeOutputsTo(std::vector<ChunkSink>* sinks) {
    lists_ = keep_ ? nullptr : sinks;
}

void GroupRunner::retainValues() {
    state_->cur.reset();
    cancel_ = nullptr;
}

bool GroupRunner::written(size_t output, uint64_t& at, uint64_t& length) const {
    if (output >= inLists_.size() || !inLists_[output]) return false;
    at = ranges_[output].first;
    length = ranges_[output].second;
    return true;
}

bool GroupRunner::advance(uint64_t room, uint64_t& spent) {
    State& s = *state_;
    const GroupProgram& p = *program_;
    uint64_t start = spent;
    if (!cancel_) return true;
    cancel_->check();
    while (!s.done) {
        if (!s.cur) {
            while (s.next < p.steps.size() && !s.needed[s.next]) ++s.next;
            if (s.next == p.steps.size()) {
                s.done = true;
                at_.clear();
                break;
            }
            const Step& st = p.steps[s.next];
            at_ = st.path;
            // Its inputs: a failed one fails the step with the same failure (as on a sheet, what
            // reads a failed node fails with its error), unless the port takes a failure as absence
            RunInputs given;
            Failed upstream;
            for (auto& [port, slot] : st.ins) {
                if (slot < 0 || !s.set[static_cast<size_t>(slot)]) continue;
                if (const Failed& f = s.failures[static_cast<size_t>(slot)]) {
                    bool absent = false;
                    if (st.spec) {
                        for (const PortSpec& ps : st.spec->inputs) {
                            if (ps.id == port) absent = ps.absentWhenFailed;
                        }
                    }
                    bool lifted = std::find(st.liftedPorts.begin(), st.liftedPorts.end(), port) !=
                                  st.liftedPorts.end();
                    bool repeatMain = st.repeat && st.pairIn >= 0 &&
                                      st.ins[static_cast<size_t>(st.pairIn)].first == port;
                    if ((!absent || lifted || repeatMain || f->closed) && !upstream) upstream = f;
                    continue;
                }
                given[port] = s.values[static_cast<size_t>(slot)];
            }
            if (upstream) {
                for (int k : st.outs) {
                    s.failures[static_cast<size_t>(k)] = upstream;
                    s.set[static_cast<size_t>(k)] = 1;
                }
                ++s.next;
                continue;
            }
            s.cur = makeWork(st, std::move(given));
            if (lists_ && st.writesOutputs) {
                if (auto* run = dynamic_cast<OpRun*>(s.cur.get())) run->lists = lists_;
            }
        }
        if (!s.cur->advance(room - std::min(room, spent - start), spent)) return false;
        const Step& st = p.steps[s.next];
        if (auto* run = dynamic_cast<OpRun*>(s.cur.get()); run && run->lists) {
            // Its results are ranges of the lists: the outputs, in their order
            ranges_.assign(p.outputs.size(), {0, 0});
            inLists_.assign(p.outputs.size(), 0);
            for (size_t o = 0; o < p.outputs.size() && o < run->starts.size(); ++o) {
                if (run->failed[o]) continue;
                ranges_[o] = {run->starts[o], (*lists_)[o].written() - run->starts[o]};
                inLists_[o] = 1;
            }
        }
        for (size_t o = 0; o < st.outs.size(); ++o) {
            auto k = static_cast<size_t>(st.outs[o]);
            if (o < s.cur->failed.size() && s.cur->failed[o]) {
                s.failures[k] = s.cur->failed[o];
            } else if (o < s.cur->out.size()) {
                s.values[k] = std::move(s.cur->out[o]);
            }
            s.set[k] = 1;
        }
        if (keep_ && st.kind == Step::Kind::Group) {
            if (auto r = s.cur->takeKept()) s.nested[s.next] = std::move(r);
        }
        s.cur.reset();
        ++s.next;
        if (spent - start >= room) return false;
    }
    outputs_.assign(p.outputs.size(), Rope());
    for (size_t o = 0; o < p.outputs.size(); ++o) {
        int k = p.outputs[o].second;
        if (p.emptyOutput(o)) continue; // the job says so for that output
        if (s.failures[static_cast<size_t>(k)]) {
            if (!failure_) failure_ = s.failures[static_cast<size_t>(k)];
            continue;
        }
        outputs_[o] = s.values[static_cast<size_t>(k)];
    }
    return true;
}

std::optional<size_t> GroupProgram::probePort(const NodeId& node, const std::string& port) const {
    if (refusals.count(node)) return 0;
    if (auto it = probeOutputs.find(node); it != probeOutputs.end()) {
        if (port.empty() && !it->second.empty()) return 0;
        for (size_t i = 0; i < it->second.size(); ++i) {
            if (it->second[i].first == port) return i;
        }
        return std::nullopt;
    }
    for (const Step& st : steps) {
        if (st.sub && node.compare(0, st.path.size() + 1, st.path + "/") == 0)
            return st.sub->probePort(node, port);
    }
    return std::nullopt;
}

bool GroupRunner::value(const NodeId& path, size_t port, Rope& out, Failed& failed) const {
    const State& s = *state_;
    const GroupProgram& p = *program_;
    if (auto it = p.refusals.find(path); it != p.refusals.end()) {
        failed = it->second;
        return true;
    }
    if (auto it = p.probeOutputs.find(path); it != p.probeOutputs.end()) {
        if (port >= it->second.size() || it->second[port].second < 0) return false;
        auto k = static_cast<size_t>(it->second[port].second);
        if (!s.set[k]) return false;
        failed = s.failures[k];
        out = s.values[k];
        return true;
    }
    for (size_t i = 0; i < p.steps.size(); ++i) {
        const Step& st = p.steps[i];
        if (st.kind == Step::Kind::Group &&
            path.compare(0, st.path.size() + 1, st.path + "/") == 0) {
            auto it = s.nested.find(i);
            if (it != s.nested.end()) return it->second->value(path, port, out, failed);
            // Not reached, or failed before its run: what the step gave
            if (!st.outs.empty() && s.set[static_cast<size_t>(st.outs[0])] &&
                s.failures[static_cast<size_t>(st.outs[0])]) {
                failed = s.failures[static_cast<size_t>(st.outs[0])];
                return true;
            }
            return false;
        }
    }
    // An inner input node (a constant): its value as it is
    return false;
}

std::unique_ptr<GroupRunner::Work> GroupRunner::makeWork(const GroupProgram::Step& st,
                                                         RunInputs given) {
    Store* store = &store_;
    const CancelToken* parent = cancel_;
    const GroupProgram::Step* sp = &st;
    std::shared_ptr<const GroupProbe> keep = keep_;
    // One run of the step on these inputs (an item's, a pass's)
    std::string pairPort = st.pairIn >= 0 && static_cast<size_t>(st.pairIn) < st.ins.size()
                               ? st.ins[static_cast<size_t>(st.pairIn)].first
                               : std::string();
    auto once = [store, parent, sp, keep, pairPort](RunInputs in,
                                                    bool laterPass) -> std::unique_ptr<Work> {
        const GroupProgram::Step& st = *sp;
        // A pass after the first reads the list that the pass before gave
        auto liftedPorts = st.liftedPorts;
        if (laterPass && st.lifted) pairList(liftedPorts, pairPort);
        if (st.kind == Step::Kind::Op) {
            if (!st.lifted)
                return std::unique_ptr<Work>(new OpRun(*store, st, std::move(in), *parent));
            auto lr = std::make_unique<ListRun>(*store);
            lr->ports = liftedPorts;
            lr->outItems = st.outItems;
            lr->skip = st.skip;
            lr->absent = st.absent;
            lr->node = st.path;
            try {
                for (auto& port : liftedPorts) {
                    if (auto it = in.find(port); it != in.end())
                        lr->lists.emplace_back(it->second);
                    else
                        throw InputError(engine_errors::inputMissing, {{"name", port}});
                }
            } catch (const OpError& e) {
                auto f = failureOf(e.key(st.spec->id), e.values(), st.path, sourceClosed(e));
                lr->begun = true;
                lr->failed.assign(st.outItems.size(), f);
                lr->out.assign(st.outItems.size(), Rope());
                return std::unique_ptr<Work>(std::move(lr));
            }
            auto shared = std::make_shared<RunInputs>(std::move(in));
            ListRun* raw = lr.get();
            lr->make = [store, parent, sp, shared, raw](uint64_t i) {
                RunInputs one = *shared;
                for (size_t k = 0; k < raw->ports.size(); ++k)
                    one[raw->ports[k]] = raw->lists[k].itemRope(i);
                return std::unique_ptr<Work>(new OpRun(*store, *sp, std::move(one), *parent));
            };
            return std::unique_ptr<Work>(std::move(lr));
        }
        std::unique_ptr<GroupLimits> limits;
        if (st.limits.timeMs >= 0 || st.limits.outputAbsolute >= 0)
            limits = std::make_unique<GroupLimits>(st, *parent);
        const CancelToken* cancel = limits ? &limits->token : parent;
        auto wrap = [&](std::unique_ptr<Work> work) -> std::unique_ptr<Work> {
            if (!limits) return work;
            limits->inner = std::move(work);
            return std::move(limits);
        };
        std::map<std::string, Rope> ports(in.begin(), in.end());
        if (!st.lifted) {
            auto sr = std::make_unique<SubRun>();
            sr->runner =
                std::make_unique<GroupRunner>(*store, st.sub, std::move(ports), *cancel, keep);
            return wrap(std::move(sr));
        }
        auto lr = std::make_unique<ListRun>(*store);
        lr->ports = liftedPorts;
        lr->outItems = st.outItems;
        for (size_t o = 0; o < st.outItems.size(); ++o)
            lr->absent.push_back(st.sub->emptyOutput(o) != nullptr);
        lr->node = st.path;
        for (auto& port : liftedPorts) {
            try {
                if (auto it = ports.find(port); it != ports.end())
                    lr->lists.emplace_back(it->second);
                else
                    throw InputError(engine_errors::inputMissing, {{"name", port}});
            } catch (const OpError& e) {
                auto f = failureOf(e.key(""), e.values(), st.path, sourceClosed(e));
                lr->begun = true;
                lr->failed.assign(st.outItems.size(), f);
                lr->out.assign(st.outItems.size(), Rope());
                return std::unique_ptr<Work>(std::move(lr));
            }
        }
        auto shared = std::make_shared<std::map<std::string, Rope>>(std::move(ports));
        ListRun* raw = lr.get();
        lr->make = [store, cancel, sp, shared, raw, keep](uint64_t i) {
            auto one = *shared;
            for (size_t k = 0; k < raw->ports.size(); ++k)
                one[raw->ports[k]] = raw->lists[k].itemRope(i);
            auto sr = std::make_unique<SubRun>();
            sr->runner = std::make_unique<GroupRunner>(*store, sp->sub, std::move(one), *cancel,
                                                       i == 0 ? keep : nullptr);
            return std::unique_ptr<Work>(std::move(sr));
        };
        return wrap(std::move(lr));
    };
    if (!st.repeat) return once(std::move(given), false);
    auto rr = std::make_unique<RepeatRun>();
    rr->mode = *st.repeat;
    rr->pairOut = st.pairOut;
    rr->textRule = st.textRule;
    rr->list = st.lifted || st.repeatList;
    rr->oneInput = st.lifted && std::find(st.liftedPorts.begin(), st.liftedPorts.end(), pairPort) ==
                                    st.liftedPorts.end();
    rr->timeMs = st.limits.timeMs;
    if (auto it = given.find(pairPort); it != given.end())
        rr->input = it->second;
    else if (st.sub && st.sub->pairDefault)
        rr->input = st.sub->pairDefault->rope;
    auto shared = std::make_shared<RunInputs>(std::move(given));
    rr->make = [once, shared, pairPort](const Rope& main, bool laterPass) {
        RunInputs in = *shared;
        in[pairPort] = main;
        return once(std::move(in), laterPass);
    };
    return rr;
}

} // namespace bineye::bitsmixer
