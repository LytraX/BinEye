// The cover (engine/cover.h) against a model. Random graphs of ops, lists, chains (nested, per
// item, repeating, bypassed), hidden and promoted parameters are made here with their wires, and a
// walk from each output back over those wires says which secrets it is made from. The session must
// say the same of every output, inside the chains too, and refuse exactly those.
//
// - Without the model: another value in a secret may change nothing that isn't covered, neither a
//   value nor a size, an error or a status, but that a covered node before it fails.
// - Secrets and ordinary inputs share a few values, so equal bytes are at covered and at uncovered
//   nodes. A control marks the values instead of the nodes, and must disagree with the model.
// - A few graphs are also asked of a session with threads.
// - Requests that wait while an edit wires a secret in are refused with the others.
#include "check.h"
#include "engine/container.h"
#include "session/replies.h"
#include "session/session.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <map>
#include <memory>
#include <optional>
#include <random>
#include <set>
#include <string>
#include <thread>
#include <utility>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

using Ids = std::set<std::string>;

enum class Type { Bytes, Number, Bool };
struct ValueOf {
    Type type = Type::Bytes;
    bool list = false;
};

struct End {
    std::string node, port;
    std::string text() const { return node + "." + port; }
};

struct Definition;

struct ModelNode {
    std::string id;
    enum class Kind { Input, Secret, ChainIn, Op, Chain } kind = Kind::Op;
    std::string op;
    json params = json::object();
    std::map<std::string, End> ins; // by port or parameter
    std::vector<std::pair<std::string, ValueOf>> outs;
    std::set<std::string> lifted;
    bool bypass = false, repeat = false;
    int value = 0; // an input's or a secret's, of kValues; -1: a secret without one
    const Definition* definition = nullptr;
};

// Whether a node gives this output: one with Bypass gives only its pair's, and a wire from another
// has no type
bool gives(const ModelNode& n, const std::string& port) {
    return !n.bypass || port == n.outs[0].first;
}
// The tag comes in a mode that no graph here has
bool isRead(const ModelNode& n, const std::string& port) {
    return gives(n, port) && port != "tag";
}

struct Body {
    std::vector<ModelNode> nodes;
    bool isDefinition = false;
    const ModelNode* node(const std::string& id) const {
        for (auto& n : nodes)
            if (n.id == id) return &n;
        return nullptr;
    }
};

struct Definition {
    std::string name;
    Body body;
    std::vector<std::pair<std::string, End>> outputs;
    // A promoted parameter: its id, its target and what is wired into it; Bool for `mode`, which
    // takes no wire
    struct Promoted {
        std::string id;
        End target;
        std::optional<Type> port;
    };
    std::vector<Promoted> promoted;
};

// The last is an initialization vector's length, and its other value isn't
const char* const kValues[] = {"6162636465", "00112233", "6162636465666768", "ff",
                               "000102030405060708090a0b0c0d0e0f"};
const char* const kOther[] = {"0102030405060708090a0b0c", "aa", "77777777777777", "10203040",
                              "0a0b0c"};

// ---- the graphs ---------------------------------------------------------------------------------

struct Port {
    const char* id;
    Type type;
    bool list = false;
    bool isParam = false;
};
struct OpModel {
    const char* id;
    std::vector<Port> ins;
    std::vector<std::pair<const char*, ValueOf>> outs;
    const char* passes = nullptr; // the input that Bypass gives as the first output
    // The parameter that hides another one, which is shown when it has `shown`. The hidden one
    // covers all the same: what is wired in is checked before anyone looks whether it is hidden
    const char* by = nullptr;
    json shown{}, hidden{};
    json params = json::object();
};

const std::vector<OpModel>& opModels() {
    const ValueOf bytes{}, number{Type::Number, false}, truth{Type::Bool, false};
    static const std::vector<OpModel> all = {
        {"bytes.order.reverse",
         {{"in", Type::Bytes}, {"unit", Type::Number, false, true}},
         {{"out", bytes}},
         "in"},
        {"bytes.join.concat", {{"a", Type::Bytes}, {"b", Type::Bytes}}, {{"out", bytes}}, "a"},
        {"bytes.test.equal",
         {{"a", Type::Bytes}, {"b", Type::Bytes}},
         {{"out", truth}, {"same", number}}},
        {"bytes.range.slice",
         {{"in", Type::Bytes}, {"length", Type::Number, false, true}},
         {{"out", bytes}},
         "in",
         "toEnd",
         false,
         true},
        {"hash.blake3.digest",
         {{"in", Type::Bytes}, {"key", Type::Bytes, false, true}},
         {{"out", bytes}},
         "in",
         "mode",
         "keyed",
         "hash"},
        // Takes 16 bytes there, and no other length
        {"cipher.aes.encrypt",
         {{"in", Type::Bytes}, {"iv", Type::Bytes, false, true}},
         {{"out", bytes}, {"tag", bytes}},
         nullptr,
         "mode",
         "cbc",
         "ecb",
         {{"key", {{"hex", "000102030405060708090a0b0c0d0e0f"}}}}},
        // A number with a fraction, which no parameter here takes
        {"analyse.bytes.entropy",
         {{"in", Type::Bytes}},
         {{"entropy", number}, {"blocks", {Type::Number, true}}}},
        {"list.split.chunk", {{"in", Type::Bytes}}, {{"out", {Type::Bytes, true}}}},
        {"list.shape.count", {{"in", Type::Bytes, true}}, {{"out", number}}},
        {"list.join.join", {{"in", Type::Bytes, true}}, {{"out", bytes}}},
        {"list.shape.first", {{"in", Type::Bytes, true}}, {{"out", bytes}}},
    };
    return all;
}

const OpModel& modelOf(const std::string& op) {
    for (auto& m : opModels())
        if (op == m.id) return m;
    throw std::logic_error("no model of " + op);
}

// No list of lists: a run per item leaves out the output that is a list itself
bool isLeftOut(const ModelNode& n, const std::string& port) {
    if (n.kind != ModelNode::Kind::Op || n.lifted.empty()) return false;
    for (auto& [id, value] : modelOf(n.op).outs)
        if (port == id) return value.list;
    return false;
}

bool hasLeftOutWire(const Body& body) {
    return std::any_of(body.nodes.begin(), body.nodes.end(), [&](const ModelNode& n) {
        return std::any_of(n.ins.begin(), n.ins.end(), [&](const auto& in) {
            return isLeftOut(*body.node(in.second.node), in.second.port);
        });
    });
}

class Maker {
public:
    explicit Maker(uint32_t seed) : random_(seed) {}

    size_t below(size_t n) { return std::uniform_int_distribution<size_t>(0, n - 1)(random_); }
    bool oneIn(size_t n) { return below(n) == 0; }

    // An output of the body that a port of the type takes; a list where a single value goes runs
    // the node per item
    std::optional<End> source(const Body& body, Type type, bool list, bool orItems, bool& isList) {
        std::vector<std::pair<End, bool>> found;
        for (auto& n : body.nodes)
            for (auto& [port, value] : n.outs)
                if (isRead(n, port) && value.type == type &&
                    // A wire from it leaves a sheet's reader without a value, but in a definition
                    // it refuses the whole chain, whose inner nodes aren't there then
                    !(body.isDefinition && isLeftOut(n, port)) &&
                    (value.list == list || (orItems && value.list)))
                    found.push_back({{n.id, port}, value.list});
        if (found.empty()) return std::nullopt;
        // The newest more often: long paths, not a fan
        const size_t k = oneIn(2) ? found.size() - 1 - below(std::min<size_t>(3, found.size()))
                                  : below(found.size());
        isList = found[k].second;
        return found[k].first;
    }

    bool addOp(Body& body, const std::string& id) {
        const OpModel& m = opModels()[below(opModels().size())];
        ModelNode n;
        n.id = id;
        n.op = m.id;
        n.params = m.params;
        if (n.op == "list.split.chunk") n.params["size"] = 1 + below(4);
        if (m.by) n.params[m.by] = oneIn(2) ? m.shown : m.hidden;
        const bool givesList = m.outs[0].second.list;
        for (auto& in : m.ins) {
            if (in.isParam && !oneIn(2)) continue;
            bool isList = false;
            auto from = source(body, in.type, in.list, !in.list && !givesList && oneIn(3), isList);
            if (!from) {
                if (in.isParam) continue;
                return false;
            }
            if (isList && !in.list) n.lifted.insert(in.id);
            n.ins[in.id] = *from;
        }
        for (auto& [port, value] : m.outs)
            n.outs.push_back({port, {value.type, value.list || !n.lifted.empty()}});
        if (m.passes && n.lifted.empty()) {
            n.bypass = oneIn(6);
            n.repeat = !n.bypass && oneIn(6);
        }
        body.nodes.push_back(std::move(n));
        return true;
    }

    bool addInstance(Body& body, const std::string& id, const Definition& d) {
        ModelNode n;
        n.id = id;
        n.kind = ModelNode::Kind::Chain;
        n.definition = &d;
        const bool isBare = oneIn(6);
        for (const char* port : {"i1", "i2"}) {
            if (isBare) break;
            bool isList = false;
            auto from = source(body, Type::Bytes, false, oneIn(2), isList);
            if (!from) return false;
            if (isList) n.lifted.insert(port);
            n.ins[port] = *from;
        }
        for (auto& p : d.promoted) {
            if (!p.port) {
                const OpModel& m = modelOf(d.body.node(p.target.node)->op);
                if (oneIn(2)) n.params[p.id] = oneIn(2) ? m.shown : m.hidden;
                continue;
            }
            bool isList = false;
            auto from =
                !isBare && oneIn(2) ? source(body, *p.port, false, oneIn(3), isList) : std::nullopt;
            if (!from) continue;
            if (isList) n.lifted.insert(p.id);
            n.ins[p.id] = *from;
        }
        n.bypass = n.lifted.empty() && oneIn(6);
        n.repeat = !n.bypass && n.lifted.empty() && oneIn(3);
        for (auto& [port, from] : d.outputs) {
            const auto& outs = d.body.node(from.node)->outs;
            auto of = std::find_if(outs.begin(), outs.end(),
                                   [&](auto& o) { return o.first == from.port; });
            n.outs.push_back({port, {of->second.type, !n.lifted.empty()}});
        }
        body.nodes.push_back(std::move(n));
        return true;
    }

    std::unique_ptr<Definition> definition(const std::string& name, const Definition* inside) {
        auto d = std::make_unique<Definition>();
        d->name = name;
        d->body.isDefinition = true;
        for (const char* port : {"i1", "i2"}) {
            ModelNode n;
            n.id = std::string("in") + port[1];
            n.kind = ModelNode::Kind::ChainIn;
            n.op = port;
            n.outs = {{"out", {}}};
            d->body.nodes.push_back(std::move(n));
        }
        d->body.nodes.push_back(input("c", false));
        size_t k = 0;
        while (k < 3 + below(4)) k += addOp(d->body, "o" + std::to_string(k));
        if (inside && addInstance(d->body, "x", *inside)) k += addOp(d->body, "after");
        // The first output is of the main input's type, for the pair
        std::vector<End> bytes, any;
        for (auto& n : d->body.nodes)
            for (auto& [port, value] : n.outs) {
                if (value.list || !isRead(n, port)) continue;
                any.push_back({n.id, port});
                if (value.type == Type::Bytes) bytes.push_back({n.id, port});
            }
        d->outputs = {{"o1", bytes[bytes.size() - 1 - below(std::min<size_t>(3, bytes.size()))]},
                      {"o2", any[below(any.size())]}};
        for (auto& n : d->body.nodes) {
            if (n.kind != ModelNode::Kind::Op) continue;
            const OpModel& m = modelOf(n.op);
            const auto id = [&] { return "p" + std::to_string(d->promoted.size() + 1); };
            for (auto& in : m.ins)
                if (in.isParam && !n.ins.count(in.id) && oneIn(2))
                    d->promoted.push_back({id(), {n.id, in.id}, in.type});
            if (m.by && oneIn(2)) d->promoted.push_back({id(), {n.id, m.by}, std::nullopt});
        }
        return d;
    }

    ModelNode input(const std::string& id, bool secret) {
        ModelNode n;
        n.id = id;
        n.kind = secret ? ModelNode::Kind::Secret : ModelNode::Kind::Input;
        n.value = static_cast<int>(below(std::size(kValues)));
        n.outs = {{"out", {}}};
        return n;
    }

private:
    std::mt19937 random_;
};

struct Sheet {
    std::vector<std::unique_ptr<Definition>> definitions;
    Body body;
};

Sheet makeSheet(Maker& make) {
    Sheet s;
    for (int k = 0; k < 2; ++k)
        s.definitions.push_back(make.definition(
            "def" + std::to_string(k), k && !make.oneIn(4) ? s.definitions[0].get() : nullptr));
    for (size_t k = 0, n = 2 + make.below(2); k < n; ++k)
        s.body.nodes.push_back(make.input("in" + std::to_string(k), false));
    for (size_t k = 0, n = 1 + make.below(3); k < n; ++k)
        s.body.nodes.push_back(make.input("key" + std::to_string(k), true));
    if (make.oneIn(5)) s.body.nodes.back().value = -1;
    for (size_t k = 0, n = 6 + make.below(8); k < n; ++k) {
        const std::string id = "n" + std::to_string(k);
        if (make.oneIn(3))
            make.addInstance(s.body, id, *s.definitions[make.below(2)]);
        else
            make.addOp(s.body, id);
    }
    return s;
}

// ---- their form ---------------------------------------------------------------------------------

json inputValue(const ModelNode& n, const char* const* secrets) {
    if (n.value < 0) return {{"missing", n.id}, {"valueType", "bytes"}};
    const bool secret = n.kind == ModelNode::Kind::Secret;
    return {{"hex", (secret ? secrets : kValues)[n.value]}, {"valueType", "bytes"}};
}

json formOf(const ModelNode& n, const char* const* secrets) {
    switch (n.kind) {
    case ModelNode::Kind::Input:
        return {{"type", "input"}, {"value", inputValue(n, secrets)}};
    case ModelNode::Kind::Secret:
        return {{"type", "input"}, {"secret", true}, {"value", inputValue(n, secrets)}};
    case ModelNode::Kind::ChainIn:
        return {{"type", "chainInput"}, {"port", n.op}, {"valueType", "bytes"}};
    default:
        break;
    }
    json form{{"params", n.params}};
    if (n.definition) {
        form["type"] = "chain";
        form["chain"] = n.definition->name;
    } else {
        form["type"] = "op";
        form["op"] = n.op;
    }
    if (n.bypass) form["bypass"] = true;
    if (n.repeat) form["repeat"] = {{"until", "count"}, {"max", 2}};
    return form;
}

const char* typeWord(Type t) {
    return t == Type::Bytes ? "bytes" : t == Type::Number ? "number" : "bool";
}

void putBody(json& to, const Body& body, const char* const* secrets) {
    to["nodes"] = json::object();
    to["wires"] = json::array();
    for (auto& n : body.nodes) {
        to["nodes"][n.id] = formOf(n, secrets);
        for (auto& [port, from] : n.ins)
            to["wires"].push_back({{"from", from.text()}, {"to", n.id + "." + port}});
    }
}

json chainOf(const Definition& d, const char* const* secrets) {
    json c;
    putBody(c, d.body, secrets);
    c["outputs"] = json::array();
    c["params"] = json::array();
    for (auto& [port, from] : d.outputs) {
        const auto& outs = d.body.node(from.node)->outs;
        auto of =
            std::find_if(outs.begin(), outs.end(), [&](auto& o) { return o.first == from.port; });
        c["outputs"].push_back(
            {{"port", port}, {"from", from.text()}, {"valueType", typeWord(of->second.type)}});
    }
    for (auto& p : d.promoted)
        c["params"].push_back({{"id", p.id}, {"targets", {p.target.text()}}});
    c["pair"] = {{"from", "i1"}, {"to", "o1"}};
    return c;
}

json graphOf(const Sheet& s, const char* const* secrets = kValues) {
    json g;
    putBody(g, s.body, secrets);
    for (auto& d : s.definitions) g["chains"][d->name] = chainOf(*d, secrets);
    return g;
}

// ---- the model ----------------------------------------------------------------------------------

// Where a node is: a sheet, or a definition under one of its instances
struct Place {
    const Body* body;
    const Place* outer = nullptr;
    const ModelNode* instance = nullptr;
    std::string prefix{};
};

void add(Ids& to, const Ids& from) {
    to.insert(from.begin(), from.end());
}

Ids madeOf(const Place& at, const End& from);

// The wire into a node's port, through the promoted parameters, with the place it comes from
std::optional<std::pair<const Place*, End>> wireInto(const Place& at, const ModelNode& n,
                                                     const std::string& port) {
    if (auto in = n.ins.find(port); in != n.ins.end()) return std::pair{&at, in->second};
    if (!at.instance) return std::nullopt;
    for (auto& p : at.instance->definition->promoted)
        if (p.target.node == n.id && p.target.port == port)
            return wireInto(*at.outer, *at.instance, p.id);
    return std::nullopt;
}

// Whether the graph alone lets an output have a value: with an input missing before it, it never
// has
bool canCome(const Place& at, const End& from) {
    const ModelNode& n = *at.body->node(from.node);
    const auto into = [&](const std::string& port, bool isNeeded) {
        auto wire = wireInto(at, n, port);
        return wire ? canCome(*wire->first, wire->second) : !isNeeded;
    };
    switch (n.kind) {
    case ModelNode::Kind::Input:
    case ModelNode::Kind::Secret:
        return true;
    case ModelNode::Kind::ChainIn: {
        auto wire = wireInto(*at.outer, *at.instance, n.op);
        return wire && canCome(*wire->first, wire->second);
    }
    case ModelNode::Kind::Chain: {
        if (n.bypass) return from.port == "o1" && into("i1", true);
        const Place inside{&n.definition->body, &at, &n, at.prefix + n.id + "/"};
        // Without any of its lists it has no items to run on
        if (!n.lifted.empty() && std::none_of(n.lifted.begin(), n.lifted.end(),
                                              [&](const auto& port) { return into(port, true); }))
            return false;
        // Each pass takes what the one before gave. What never comes into another port stops only
        // the outputs made from it
        if (n.repeat && !into("i1", true)) return false;
        return std::all_of(
            n.definition->outputs.begin(), n.definition->outputs.end(), [&](const auto& o) {
                const bool isNeeded = o.first == from.port || (n.repeat && o.first == "o1");
                return !isNeeded || canCome(inside, o.second);
            });
    }
    case ModelNode::Kind::Op:
        break;
    }
    const OpModel& m = modelOf(n.op);
    if (n.bypass) return gives(n, from.port) && into(m.passes, true);
    if (isLeftOut(n, from.port)) return false;
    return std::all_of(m.ins.begin(), m.ins.end(),
                       [&](const Port& in) { return into(in.id, !in.isParam); });
}

// What the number of a place's runs is made from
Ids runsOf(const Place& at) {
    Ids ids;
    if (!at.outer) return ids;
    for (auto& [port, from] : at.instance->ins)
        if (at.instance->repeat || (at.instance->lifted.count(port) && canCome(*at.outer, from)))
            add(ids, madeOf(*at.outer, from));
    add(ids, runsOf(*at.outer));
    return ids;
}

std::optional<Ids> cameInto(const Place& at, const ModelNode& n, const std::string& port) {
    auto wire = wireInto(at, n, port);
    return wire ? std::optional(madeOf(*wire->first, wire->second)) : std::nullopt;
}

Ids madeOf(const Place& at, const End& from) {
    const ModelNode& n = *at.body->node(from.node);
    Ids ids = runsOf(at);
    switch (n.kind) {
    case ModelNode::Kind::Input:
        return ids;
    case ModelNode::Kind::Secret:
        if (n.value >= 0) ids.insert(n.id);
        return ids;
    case ModelNode::Kind::ChainIn:
        if (auto in = cameInto(*at.outer, *at.instance, n.op)) add(ids, *in);
        return ids;
    case ModelNode::Kind::Chain: {
        if (n.bypass) {
            if (from.port == "o1")
                if (auto in = cameInto(at, n, "i1")) add(ids, *in);
            return ids;
        }
        const Place inside{&n.definition->body, &at, &n, at.prefix + n.id + "/"};
        for (auto& [port, source] : n.definition->outputs)
            if (port == from.port) add(ids, madeOf(inside, source));
        return ids;
    }
    case ModelNode::Kind::Op:
        break;
    }
    const OpModel& m = modelOf(n.op);
    for (auto& in : m.ins) {
        if (n.bypass && std::string(in.id) != m.passes) continue;
        if (auto came = cameInto(at, n, in.id)) add(ids, *came);
    }
    return ids;
}

struct Output {
    std::string path, port;
    Ids secrets;
    bool grouped = false; // under a chain run per item or per pass
};

void outputsOf(const Place& at, std::vector<Output>& out, bool grouped = false) {
    for (auto& n : at.body->nodes) {
        for (auto& [port, value] : n.outs) {
            (void)value;
            out.push_back({at.prefix + n.id, port, madeOf(at, {n.id, port}), grouped});
        }
        if (n.definition && !n.bypass)
            outputsOf({&n.definition->body, &at, &n, at.prefix + n.id + "/"}, out,
                      grouped || n.repeat || !n.lifted.empty());
    }
}

std::vector<Output> outputsOf(const Sheet& s) {
    std::vector<Output> out;
    outputsOf(Place{&s.body}, out);
    return out;
}

// ---- the session --------------------------------------------------------------------------------

class Asker {
public:
    explicit Asker(const std::string& spillRoot, bool isSliced = true)
        : isSliced(isSliced), session(config(spillRoot, isSliced)) {}

    uint64_t ask(const std::string& node, const std::string& port, const Ids& shown = {},
                 uint64_t item = 0, uint64_t pass = 0, bool runCovered = false) {
        Request rq;
        rq.node = node;
        rq.port = port;
        rq.length = 4096;
        rq.format = true;
        rq.item = item;
        rq.pass = pass;
        rq.shown.assign(shown.begin(), shown.end());
        rq.runCovered = runCovered;
        session.request(++last_, rq, 0);
        return last_;
    }

    uint64_t lastAsked() const { return last_; }

    // Every request's answer, with its bytes in `value`
    std::map<uint64_t, json> answers() {
        std::map<uint64_t, json> all;
        for (int idle = 0; session.pendingCount() && idle < (isSliced ? 1000 : 30000);) {
            const size_t before = all.size();
            for (auto& c : session.takeCompletions()) {
                json r = completionReply(c, 4096);
                if (c.outcome == Ticket::Outcome::Value) {
                    std::string bytes(static_cast<size_t>(c.window.size()), '\0');
                    c.window.read(0, bytes.size(), reinterpret_cast<uint8_t*>(bytes.data()));
                    r["value"] = json::binary({bytes.begin(), bytes.end()});
                }
                all[c.rid] = std::move(r);
            }
            if (!isSliced && all.size() == before)
                std::this_thread::sleep_for(std::chrono::milliseconds(1));
            idle = session.pump(64) || all.size() > before ? 0 : idle + 1;
        }
        return all;
    }

    json answer(uint64_t rid) {
        auto all = answers();
        return all.count(rid) ? all[rid] : json();
    }

    json status(const std::string& node) {
        return session.command({{"cmd", "status"}, {"nodes", {node}}})["nodes"][node];
    }

    const bool isSliced;
    Session session;

private:
    static SessionConfig config(const std::string& spillRoot, bool isSliced) {
        SessionConfig c;
        c.store.memoryBudget = 64u << 20;
        c.store.spillRoot = spillRoot;
        c.sliced = isSliced;
        return c;
    }
    uint64_t last_ = 0;
};

const std::string kCovered = "engine.errors.covered";

bool isRefused(const json& r) {
    return r.contains("error") && r["error"]["key"] == kCovered;
}

Ids idsIn(const json& r) {
    return r.contains("covered") ? r["covered"].get<Ids>() : Ids{};
}

// A covered node's status has its state and a share, and an error without values
bool isBare(const json& status) {
    for (const char* fact : {"cut", "repeat", "lift", "search", "frames"})
        if (status.contains(fact)) return false;
    if (status.contains("total") && status["total"] != 100) return false;
    if (!status.contains("error")) return true;
    // These name nodes, ports, parameters and types, not values
    static const std::set<std::string> ofTheGraph = {
        "inputMissing",  "bypassNoValue", "repeatNoPair",     "paramType",
        "secretMissing", "covered",       "graphUnknownNode", "graphTypeMismatch"};
    const std::string key = status["error"]["key"];
    const bool isOfTheGraph = ofTheGraph.count(key.substr(key.rfind('.') + 1)) > 0;
    for (auto& [name, value] : status["error"]["values"].items()) {
        // Any error of a run per item or pass can have these, and they tell how many there were
        static const std::set<std::string> ofTheRun = {"item", "items", "pass", "passes"};
        if ((ofTheRun.count(name) || !isOfTheGraph) && value != "\u2026") return false;
    }
    return true;
}

struct Totals {
    int covered = 0, open = 0, inside = 0, turned = 0, markedWrong = 0;
};

// Whether the session says of every output what the model does
std::string disagreement(Asker& asker, const Sheet& s, Maker& make, Totals& totals) {
    std::map<std::string, std::map<std::string, Ids>> byNode;
    const auto outputs = outputsOf(s);
    struct Asked {
        const Output* output;
        Ids shown;
        bool refused;
    };
    // One output asked for with everything shown, and for its state alone
    struct Pair {
        const Output* output;
        uint64_t shown, state;
    };
    std::vector<Pair> pairs;
    std::map<uint64_t, Asked> asked;
    for (auto& o : outputs) {
        byNode[o.path][o.port] = o.secrets;
        const uint64_t item = o.grouped ? make.below(3) : 0;
        const uint64_t pass = o.grouped ? make.below(3) : 0;
        auto ask = [&](const Ids& shown, bool refused) {
            asked[asker.ask(o.path, o.port, shown, item, pass)] = {&o, shown, refused};
        };
        ask({}, !o.secrets.empty());
        ask(o.secrets, false);
        const uint64_t all = asker.lastAsked();
        pairs.push_back({&o, all, asker.ask(o.path, o.port, {}, item, pass, true)});
        if (o.secrets.empty()) continue;
        ask({"in0", o.path + "x"}, true);
        if (o.secrets.size() > 1) ask({*o.secrets.begin()}, true);
    }
    const auto answers = asker.answers();
    // The control: a mark on the value, put there by the first node that made it
    std::map<json, bool> marks;
    for (auto& [rid, what] : asked) {
        const Output& o = *what.output;
        const std::string name = o.path + "." + o.port;
        auto it = answers.find(rid);
        if (it == answers.end()) return name + ": no answer";
        const json& r = it->second;
        if (isRefused(r) != what.refused)
            return name + (what.refused ? " isn't refused: " : " is refused: ") + r.dump() +
                   ", shown " + asker.answer(asker.ask(o.path, o.port, idsIn(r))).dump();
        if (what.refused && (idsIn(r) != o.secrets || r.contains("size")))
            return name + ": refused for other secrets: " + r.dump();
        if (!what.refused && r.contains("value")) {
            const bool covered = !o.secrets.empty();
            totals.markedWrong += marks.emplace(r["value"], covered).first->second != covered;
        }
        if (what.shown.empty()) {
            ++(o.secrets.empty() ? totals.open : totals.covered);
            totals.inside += o.path.find('/') != std::string::npos;
        }
    }
    for (auto& [o, all, state] : pairs) {
        const std::string name = o->path + "." + o->port;
        json full = answers.at(all), r = answers.at(state);
        // With threads, one can be answered before all formats have been looked for
        if (!asker.isSliced && o->secrets.empty()) {
            full.erase("formats");
            r.erase("formats");
        }
        if (o->secrets.empty()) {
            if (r != full) return name + ": open, and not the same: " + r.dump();
            continue;
        }
        const bool hasFacts = r.contains("value") || r.contains("size") || r.contains("formats") ||
                              r.contains("repeat") || r.contains("lift") || !r.contains("error");
        if (hasFacts || idsIn(r) != o->secrets || !isBare({{"error", r["error"]}}))
            return name + ": more than its state: " + r.dump();
        if (isRefused(r) != full.contains("value") ||
            (!isRefused(r) && r["error"]["key"] != full["error"]["key"]))
            return name + ": another state: " + r.dump() + " for " + full.dump();
    }
    for (auto& [node, ports] : byNode) {
        const json status = asker.status(node);
        std::map<std::string, Ids> covered, said;
        for (auto& [port, secrets] : ports)
            if (!secrets.empty()) covered[port] = secrets;
        if (status.contains("covered")) said = status["covered"].get<std::map<std::string, Ids>>();
        if (said != covered) return node + ": its status says " + status.dump();
        if (!covered.empty() && !isBare(status)) return node + ": facts in " + status.dump();
    }
    return "";
}

// What a session tells of the outputs that aren't covered, and of their nodes
std::map<std::string, json> openFacts(Asker& asker, const Sheet& s) {
    std::map<std::string, json> facts;
    std::map<uint64_t, std::string> asked;
    std::set<std::string> nodes;
    for (auto& o : outputsOf(s)) {
        nodes.insert(o.path);
        if (!o.secrets.empty()) continue;
        for (uint64_t k : {1, 3})
            asked[asker.ask(o.path, o.port, {}, o.grouped ? k : 0, o.grouped ? k : 0)] =
                o.path + "." + o.port + " at " + std::to_string(k);
    }
    // That two items are equal, a secret's and another's, isn't covered
    const auto withoutReused = [](json fact) {
        if (fact.contains("lift")) fact["lift"].erase("reused");
        return fact;
    };
    for (auto& [rid, r] : asker.answers()) facts[asked[rid]] = withoutReused(r);
    for (auto& node : nodes) {
        json status = withoutReused(asker.status(node));
        // What is covered is asked by neither session, so how far it is says nothing
        if (!status.contains("covered")) facts[node] = std::move(status);
    }
    return facts;
}

// One edit of the sheet, in the model and in the form the session takes; none when it isn't
// possible
std::optional<json> change(Sheet& s, Maker& make) {
    if (make.oneIn(5)) {
        // In a definition: one of its nodes reads another of its inputs
        Definition& d = *s.definitions[make.below(s.definitions.size())];
        for (auto& n : d.body.nodes)
            for (auto& [port, from] : n.ins) {
                const auto& outs = d.body.node(from.node)->outs;
                auto of = std::find_if(outs.begin(), outs.end(),
                                       [&](auto& o) { return o.first == from.port; });
                if (of->second.type != Type::Bytes || of->second.list || !make.oneIn(3)) continue;
                from = {std::array{"in1", "in2", "c"}[make.below(3)], "out"};
                return json{{"setChain", {{"hash", d.name}, {"chain", chainOf(d, kValues)}}}};
            }
        return std::nullopt;
    }
    ModelNode& n = s.body.nodes[make.below(s.body.nodes.size())];
    if (n.kind == ModelNode::Kind::Secret) {
        n.value = static_cast<int>(make.below(std::size(kValues) + 1)) - 1;
        return json{{"setInput", {{"node", n.id}, {"value", inputValue(n, kValues)}}}};
    }
    if (n.kind == ModelNode::Kind::Input) return std::nullopt;
    if (n.kind == ModelNode::Kind::Op && make.oneIn(2)) {
        const OpModel& m = modelOf(n.op);
        if (!m.by) return std::nullopt;
        n.params[m.by] = n.params[m.by] == m.shown ? m.hidden : m.shown;
        return json{{"setParam", {{"node", n.id}, {"param", m.by}, {"value", n.params[m.by]}}}};
    }
    if (make.oneIn(2)) {
        if (!n.lifted.empty() || n.repeat ||
            (n.kind == ModelNode::Kind::Op && !modelOf(n.op).passes))
            return std::nullopt;
        for (auto& reader : s.body.nodes)
            for (auto& [port, from] : reader.ins)
                if (from.node == n.id && from.port != n.outs[0].first) return std::nullopt;
        n.bypass = !n.bypass;
        return json{{"setBypass", {{"node", n.id}, {"bypass", n.bypass}}}};
    }
    if (n.ins.empty()) return std::nullopt;
    // Another input or secret into one of its ports
    auto it = std::next(n.ins.begin(), static_cast<std::ptrdiff_t>(make.below(n.ins.size())));
    const auto& [port, was] = *it;
    const auto& outs = s.body.node(was.node)->outs;
    auto of = std::find_if(outs.begin(), outs.end(), [&](auto& o) { return o.first == was.port; });
    if (of->second.type != Type::Bytes || of->second.list) return std::nullopt;
    std::vector<std::string> inputs;
    for (auto& in : s.body.nodes)
        if (in.kind == ModelNode::Kind::Input || in.kind == ModelNode::Kind::Secret)
            inputs.push_back(in.id);
    const End to{n.id, port};
    it->second = {inputs[make.below(inputs.size())], "out"};
    return json::array({{{"disconnect", {{"to", to.text()}}}},
                        {{"connect", {{"from", it->second.text()}, {"to", to.text()}}}}});
}

void modelTests(Tally& t, const std::string& spillRoot) {
    Totals totals;
    std::string wrong;
    Asker asker(spillRoot), other(spillRoot);
    for (uint32_t seed = 1; seed <= 300 && wrong.empty(); ++seed) {
        Maker make(seed);
        Sheet s = makeSheet(make);
        auto fail = [&](const std::string& why) {
            if (!why.empty())
                wrong = "seed " + std::to_string(seed) + ": " + why + " in " + graphOf(s).dump();
        };
        asker.session.command({{"cmd", "load"}, {"graph", graphOf(s)}});
        fail(disagreement(asker, s, make, totals));
        if (!wrong.empty()) break;

#ifndef __EMSCRIPTEN__
        // Its threads answer in any order
        if (seed <= 40) {
            Asker threads(spillRoot, false);
            threads.session.command({{"cmd", "load"}, {"graph", graphOf(s)}});
            fail(disagreement(threads, s, make, totals));
        }
#endif

        // Another value in the secrets changes nothing that isn't covered
        Asker first(spillRoot);
        first.session.command({{"cmd", "load"}, {"graph", graphOf(s)}});
        Asker second(spillRoot);
        second.session.command({{"cmd", "load"}, {"graph", graphOf(s, kOther)}});
        const auto one = openFacts(first, s), two = openFacts(second, s);
        std::set<std::string> covered;
        for (auto& o : outputsOf(s))
            if (!o.secrets.empty()) covered.insert(o.path);
        // That a covered node failed is its state, which a status says
        const auto failedCovered = [&](const json& fact) {
            return fact.contains("error") && covered.count(fact["error"].value("node", "")) &&
                   isBare({{"error", fact["error"]}});
        };
        for (auto& [what, fact] : one)
            if (two.at(what) != fact && !failedCovered(fact) && !failedCovered(two.at(what)))
                fail(what + " follows a secret: " + fact.dump() + " and " + two.at(what).dump());

        for (int k = 0; k < 4 && wrong.empty(); ++k) {
            std::map<uint64_t, Output> waiting;
            for (auto& o : outputsOf(s))
                for (const bool stateOnly : {false, true}) {
                    if (!o.secrets.empty()) continue;
                    const uint64_t rid = asker.ask(o.path, o.port, {}, 0, 0, stateOnly);
                    waiting[rid] = o;
                }
            auto edit = change(s, make);
            if (!edit) {
                asker.answers();
                continue;
            }
            // What was answered before the edit has the value of before
            for (auto& c : asker.session.takeCompletions()) waiting.erase(c.rid);
            json command{{"cmd", "edit"}};
            command[edit->is_array() ? "edits" : "edit"] = *edit;
            try {
                asker.session.command(command);
            } catch (const InputError&) {
                // A load takes such a wire, and no edit before it: the page then loads the sheet
                if (!hasLeftOutWire(s.body)) throw;
                asker.session.command({{"cmd", "load"}, {"graph", graphOf(s)}});
            }
            std::map<std::string, Ids> now;
            for (auto& o : outputsOf(s)) now[o.path + "." + o.port] = o.secrets;
            for (auto& [rid, r] : asker.answers()) {
                const Output& o = waiting.at(rid);
                auto it = now.find(o.path + "." + o.port);
                if (it == now.end()) continue; // inside a chain that is bypassed now
                // Some edits end what waits, which is asked again then, and says nothing now
                if (r["outcome"] == "stale") continue;
                const bool isRight = it->second.empty()
                                         ? !isRefused(r) && !r.contains("covered")
                                         : idsIn(r) == it->second && !r.contains("size");
                if (!isRight) fail(o.path + "." + o.port + " waited: " + r.dump());
                totals.turned += isRefused(r);
            }
            if (wrong.empty()) fail(disagreement(asker, s, make, totals));
        }
    }
    t.check(wrong.empty(), "covers: " + wrong);
    t.check(totals.covered > 5000 && totals.open > 5000 && totals.inside > 5000,
            "covers: the graphs have covered and open outputs, inside chains too: " +
                std::to_string(totals.covered) + ", " + std::to_string(totals.open) + ", " +
                std::to_string(totals.inside));
    // How many are still waiting when the edit comes depends on the engine's speed
    t.check(totals.turned > 0, "covers: requests that waited were refused after an edit: " +
                                   std::to_string(totals.turned));
    t.check(totals.markedWrong > 100,
            "covers: a mark on the value says otherwise: " + std::to_string(totals.markedWrong));
}

// The ways out one by one
void wayTests(Tally& t, const std::string& spillRoot) {
    Asker asker(spillRoot);
    Session& s = asker.session;
    const auto load = [&](const json& nodes, const std::vector<json>& wires) {
        s.command({{"cmd", "load"}, {"graph", {{"nodes", nodes}, {"wires", wires}}}});
    };
    const auto wire = [](const char* from, const char* to) {
        return json{{"from", from}, {"to", to}};
    };
    const auto op = [](const char* id, const json& params = json::object()) {
        return json{{"type", "op"}, {"op", id}, {"params", params}};
    };
    const auto secret = [](const json& value) {
        return json{{"type", "input"}, {"secret", true}, {"value", value}};
    };

    // A PNG's start: evidence of a format is a fact about the value
    load({{"key", secret({{"hex", "89504e470d0a1a0a0000000d49484452"}})},
          {"n", op("bytes.order.reverse")},
          {"back", op("bytes.order.reverse")}},
         {wire("key.out", "n.in"), wire("n.out", "back.in")});
    const json refused = asker.answer(asker.ask("back", "out"));
    t.check(isRefused(refused) && !refused.contains("formats") && !refused.contains("size"),
            "covers: no evidence of a covered value's format: " + refused.dump());
    const json shown = asker.answer(asker.ask("back", "out", {"key"}));
    t.check(shown.contains("formats") && shown["size"] == 16,
            "covers: the evidence of one that is shown: " + shown.dump());

    // Written into a file as it is asked for
    const std::string path =
        spillRoot + "/bm-covers-" + std::to_string(plat::processId()) + "-written";
    s.addFile("out", FileSource::adopt(plat::openFile(path, plat::OpenMode::Create)), "out", true,
              true);
    json write{{"cmd", "valueWrite"}, {"node", "n"},   {"port", "out"}, {"file", "out"}, {"at", 0u},
               {"offset", 0u},        {"length", 16u}, {"last", true}};
    const auto written = [&](uint64_t rid) {
        s.write(rid, write, 0);
        for (int k = 0; k < 100000 && s.pendingCount(); ++k) {
            for (auto& c : s.takeCompletions())
                if (c.rid == rid) return writeReply(c);
            s.pump(16);
        }
        return json();
    };
    const json refusedWrite = written(1001);
    std::ifstream before(path, std::ios::binary);
    t.check(isRefused(refusedWrite) && before.peek() == std::ifstream::traits_type::eof(),
            "covers: a covered value isn't written: " + refusedWrite.dump());
    write["shown"] = {"key"};
    const json allowedWrite = written(1002);
    s.removeFile("out");
    std::ifstream after(path, std::ios::binary);
    const std::string bytes((std::istreambuf_iterator<char>(after)), {});
    t.check(bytes.size() == 16 && static_cast<uint8_t>(bytes[15]) == 0x89,
            "covers: a value that is shown is written: " + allowedWrite.dump());
    before.close();
    after.close();
    std::remove(path.c_str());

    // An op's error quotes what it read
    load({{"key", secret({{"text", "0g"}})}, {"n", op("encode.hex.decode")}},
         {wire("key.out", "n.in")});
    const json quoted = asker.answer(asker.ask("n", "out", {"key"}));
    const json status = asker.status("n");
    t.check(quoted.contains("error") && !isBare({{"error", quoted["error"]}}) &&
                status.contains("error") && isBare(status) &&
                status["error"]["key"] == quoted["error"]["key"],
            "covers: an error's sentence without its values: " + quoted.dump() + status.dump());

    // The passwords of a seed that is a secret are as secret
    load({{"key", secret({{"text", std::string(64, '0')}, {"valueType", "text"}})},
          {"n", op("generate.password.make", {{"give", "list"}})}},
         {wire("key.out", "n.seed")});
    for (const char* port : {"out", "list", "strength"}) {
        const json hidden = asker.answer(asker.ask("n", port));
        const json open = asker.answer(asker.ask("n", port, {"key"}));
        t.check(isRefused(hidden) && open["outcome"] == "value",
                std::string("covers: a password's ") + port + ": " + hidden.dump() + open.dump());
    }

    // An output made apart from a parameter isn't made from it
    load({{"key", secret({{"text", "a"}})},
          {"pieces", op("list.split.chunk", {{"size", 1}})},
          {"count", op("list.shape.count")},
          {"in", {{"type", "input"}, {"value", {{"hex", "00"}}}}},
          {"n", op("image.file.decode")}},
         {wire("key.out", "pieces.in"), wire("pieces.out", "count.in"), wire("in.out", "n.in"),
          wire("count.out", "n.frame")});
    t.check(!isRefused(asker.answer(asker.ask("n", "all"))) &&
                isRefused(asker.answer(asker.ask("n", "image"))),
            "covers: every frame is made without the frame's number");

    // What a wire brings is checked before anyone looks whether its parameter is hidden
    const auto refusedParam = [&](const char* what, const char* port, const json& typed,
                                  const json& node, const char* param) {
        // A picture of one pixel, for the op that reads one
        const char* gif = "47494638396101000100800000000000ffffff2c00000000010001000002024401003b";
        json nodes{{"key", secret(typed)},
                   {"in", {{"type", "input"}, {"value", {{"hex", gif}}}}},
                   {"n", node}};
        if (typed.contains("text")) {
            nodes["number"] = op("bridge.text.to-number");
            load(nodes,
                 {wire("in.out", "n.in"), wire("key.out", "number.in"), wire("number.out", param)});
        } else {
            load(nodes, {wire("in.out", "n.in"), wire("key.out", param)});
        }
        const json r = asker.answer(asker.ask("n", port));
        t.check(isRefused(r), std::string("covers: ") + what + ": " + r.dump());
        const json state = asker.status("n");
        t.check(isBare(state), std::string("covers: ") + what + ", its status: " + state.dump());
    };
    refusedParam("a hidden length that isn't whole", "out",
                 {{"text", "3.5"}, {"valueType", "text"}},
                 op("bytes.range.slice", {{"toEnd", true}}), "n.length");
    refusedParam("a hidden vector of a wrong length", "out", {{"hex", "0102030405"}},
                 op("cipher.aes.encrypt",
                    {{"mode", "ecb"}, {"key", {{"hex", "000102030405060708090a0b0c0d0e0f"}}}}),
                 "n.iv");

    // Asked for item after item, a chain inside one that runs per item would tell the list's count
    // by the item that there isn't, though nothing is wired into it
    const auto chain = [](const json& nodes, const char* from) {
        return json{{"nodes", nodes},
                    {"wires", json::array()},
                    {"outputs", {{{"port", "o"}, {"from", from}, {"valueType", "bytes"}}}},
                    {"params", json::array()}};
    };
    const json constant{{"type", "input"}, {"value", {{"hex", "01"}}}};
    json perItem{{"nodes",
                  {{"key", secret({{"hex", "010203"}})},
                   {"pieces", op("list.split.chunk", {{"size", 1}})},
                   {"n", {{"type", "chain"}, {"chain", "outer"}}}}},
                 {"wires", {wire("key.out", "pieces.in"), wire("pieces.out", "n.i")}}};
    perItem["chains"]["inner"] = chain({{"c", constant}}, "c.out");
    perItem["chains"]["outer"] =
        chain({{"in", {{"type", "chainInput"}, {"port", "i"}, {"valueType", "bytes"}}},
               {"x", {{"type", "chain"}, {"chain", "inner"}}}},
              "x.o");
    s.command({{"cmd", "load"}, {"graph", perItem}});
    for (const End& of : {End{"n/x", "o"}, End{"n/x/c", "out"}})
        for (uint64_t item : {0, 2, 3}) {
            const json r = asker.answer(asker.ask(of.node, of.port, {}, item));
            t.check(isRefused(r),
                    "covers: " + of.text() + " at item " + std::to_string(item) + ": " + r.dump());
        }

    // A wire from an output that is left out refuses the whole definition: nothing in it is there
    json refusedChain{
        {"nodes", {{"key", secret({{"hex", "01"}})}, {"n", {{"type", "chain"}, {"chain", "d"}}}}},
        {"wires", json::array({wire("key.out", "n.i")})}};
    refusedChain["chains"]["d"] = {
        {"nodes",
         {{"in", {{"type", "chainInput"}, {"port", "i"}, {"valueType", "bytes"}}},
          {"pieces", op("list.split.chunk", {{"size", 1}})},
          {"n", op("analyse.bytes.entropy")},
          {"back", op("bytes.order.reverse")}}},
        {"wires",
         {wire("in.out", "pieces.in"), wire("pieces.out", "n.in"), wire("in.out", "back.in"),
          wire("n.blocks", "back.unit")}},
        {"outputs", {{{"port", "o"}, {"from", "back.out"}, {"valueType", "bytes"}}}},
        {"params", json::array()}};
    s.command({{"cmd", "load"}, {"graph", refusedChain}});
    const json gives = asker.answer(asker.ask("n", "o", {"key"}));
    const json inner = asker.answer(asker.ask("n/in", "out", {"key"}));
    t.check(gives["error"]["key"] == "engine.errors.listOfLists" &&
                inner["error"]["key"] == "engine.errors.graphUnknownNode",
            "covers: a refused chain has no nodes inside: " + gives.dump() + inner.dump());

    // One nobody typed covers nothing, and says so by its name
    load({{"key", secret({{"missing", "API_KEY"}, {"valueType", "text"}})},
          {"n", op("bytes.order.reverse")}},
         {wire("key.out", "n.in")});
    const json missing = asker.answer(asker.ask("n", "out"));
    t.check(missing.contains("error") && missing["error"]["key"] == "engine.errors.secretMissing" &&
                missing["error"]["values"]["name"] == "API_KEY" &&
                !asker.status("n").contains("covered"),
            "covers: a secret without a value: " + missing.dump());

    std::string said;
    try {
        s.command(json::parse(R"({"cmd":"load","graph":{"text":"s3cret\q"}})"));
    } catch (const std::exception&) {
        said = caughtErrorReply().dump();
    }
    t.check(!said.empty() && said.find("s3cret") == std::string::npos,
            "covers: a broken command isn't quoted: " + said);

    json graph{{"nodes", {{"n", {{"type", "chain"}, {"chain", "c"}}}}}, {"wires", json::array()}};
    graph["chains"]["c"] = {{"nodes", {{"key", secret({{"text", "a"}})}}},
                            {"wires", json::array()},
                            {"outputs", {{{"port", "o"}, {"from", "key.out"}}}},
                            {"params", json::array()}};
    s.command({{"cmd", "load"}, {"graph", graph}});
    const json inside = asker.answer(asker.ask("n", "o"));
    t.check(inside["outcome"] == "error" && inside["error"]["key"] == "engine.errors.chainInvalid",
            "covers: no secret in a chain's definition: " + inside.dump());
}

} // namespace

void runCoverTests(Tally& t, const std::string& spillRoot) {
    wayTests(t, spillRoot);
    modelTests(t, spillRoot);
}

} // namespace bineye::bitsmixer::test
