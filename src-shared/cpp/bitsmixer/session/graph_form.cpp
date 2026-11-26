#include "graph_form.h"

#include "engine/errors.h"
#include "engine/op_spec.h"

#include <functional>
#include <map>
#include <set>
#include <vector>

namespace bineye::bitsmixer {

using json = nlohmann::json;

namespace {

std::vector<uint8_t> hexBytes(const std::string& s) {
    if (s.size() % 2) throw FormError("hex needs an even number of digits");
    std::vector<uint8_t> b;
    b.reserve(s.size() / 2);
    auto digit = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        throw FormError("not a hex digit");
    };
    for (size_t i = 0; i < s.size(); i += 2) {
        b.push_back(static_cast<uint8_t>(digit(s[i]) << 4 | digit(s[i + 1])));
    }
    return b;
}

const json& member(const json& o, const char* name) {
    if (!o.is_object()) throw FormError(std::string("an object was expected around ") + name);
    auto it = o.find(name);
    if (it == o.end()) throw FormError(std::string("missing: ") + name);
    return *it;
}

std::string str(const json& o, const char* name) {
    const json& v = member(o, name);
    if (!v.is_string()) throw FormError(std::string(name) + " must be a string");
    return v.get<std::string>();
}

Node readNode(const std::string& id, const json& n, const InputResolver& inputs) {
    Node node;
    node.id = id;
    auto type = str(n, "type");
    if (type == "input") {
        node.kind = Node::Kind::Input;
        json value = member(n, "value");
        if (n.contains("valueType")) {
            if (!value.is_object()) throw FormError("an input's value must be an object");
            value["valueType"] = n["valueType"];
        }
        node.value = inputs(value);
        if (!node.value) throw FormError("input " + id + ": its value was refused");
        return node;
    }
    if (type != "op") throw FormError("a node's type is input or op: " + type);
    node.op = str(n, "op");
    if (n.contains("opVersion")) {
        const json& v = n["opVersion"];
        if (!v.is_number_integer()) throw FormError("opVersion must be an integer");
        node.opVersion = v.get<int>();
    }
    if (n.contains("params")) {
        const json& params = n["params"];
        if (!params.is_object()) throw FormError("params must be an object");
        for (auto& [k, v] : params.items()) node.params[k] = readRawParam(v);
    }
    if (n.contains("bypass")) {
        if (!n["bypass"].is_boolean()) throw FormError("bypass must be a bool");
        node.bypass = n["bypass"].get<bool>();
    }
    if (n.contains("repeat") && !n["repeat"].is_null()) node.repeat = readRepeat(n["repeat"]);
    if (n.contains("limits")) node.limits = readLimits(n["limits"]);
    return node;
}

// A wire, or with a chip: the chip's node and its two wires
void readWire(const json& w, const InputResolver& inputs, std::vector<Node>& nodes,
              std::vector<Wire>& out) {
    PortRef from = readPortRef(str(w, "from"));
    PortRef to = readPortRef(str(w, "to"));
    if (!w.contains("chip")) {
        out.push_back({from, to});
        return;
    }
    const json& c = w["chip"];
    json node{{"type", "op"}, {"op", member(c, "op")}};
    if (c.contains("params")) node["params"] = c["params"];
    if (c.contains("bypass")) node["bypass"] = c["bypass"];
    Node chip = readNode(str(c, "id"), node, inputs);
    chip.chip = true;
    const OpSpec* s = findOp(chip.op);
    if (!s || s->inputs.empty() || s->outputs.empty()) throw FormError("a chip needs a known op");
    out.push_back({from, {chip.id, s->inputs[0].id}});
    out.push_back({{chip.id, s->outputs[0].id}, to});
    nodes.push_back(std::move(chip));
}

template <typename F>
auto guarded(F f) -> decltype(f()) {
    try {
        return f();
    } catch (const json::exception& e) {
        throw FormError(e.what());
    }
}

} // namespace

RawParam readRawParam(const json& v) {
    if (v.is_boolean()) return RawParam::ofBool(v.get<bool>());
    // Past INT64_MAX (task 150): nlohmann reads a JSON integer to 2^64 - 1 as unsigned
    if (v.is_number_unsigned()) return RawParam::ofUInt(v.get<uint64_t>());
    if (v.is_number_integer()) return RawParam::ofInt(v.get<int64_t>());
    if (v.is_number()) return RawParam::ofNumber(v.get<double>());
    if (v.is_string()) return RawParam::ofString(v.get<std::string>());
    if (v.is_object() && v.contains("hex") && v["hex"].is_string()) {
        return RawParam::ofBytes(hexBytes(v["hex"].get<std::string>()));
    }
    throw FormError("a parameter must be a bool, a number, a string or {hex}");
}

RepeatMode readRepeat(const json& v) {
    if (!v.is_object()) throw FormError("repeat must be an object or null");
    for (auto& [name, value] : v.items()) {
        if (name != "until" && name != "max" && name != "text" && name != "pass" &&
            name != "maxSize")
            throw FormError("repeat has no " + name);
        (void)value;
    }
    RepeatMode r;
    if (v.contains("until")) {
        const json& u = v["until"];
        std::string s = u.is_string() ? u.get<std::string>() : "";
        if (s == "fails")
            r.until = RepeatMode::Until::Fails;
        else if (s == "same")
            r.until = RepeatMode::Until::Same;
        else if (s == "count")
            r.until = RepeatMode::Until::Count;
        else
            throw FormError("repeat: until is fails, same or count");
    }
    auto count = [](const json& x, const char* name) -> uint64_t {
        if (!x.is_number_integer() || x.get<int64_t>() < 1 ||
            x.get<uint64_t>() > kRepeatMaxPasses) {
            throw FormError(std::string("repeat: ") + name + " is a whole number from 1 to " +
                            std::to_string(kRepeatMaxPasses));
        }
        return x.get<uint64_t>();
    };
    if (v.contains("max")) r.max = count(v["max"], "max");
    if (v.contains("maxSize")) {
        const json& x = v["maxSize"];
        if (!x.is_number_integer() || x.get<int64_t>() < 1 || x.get<uint64_t>() > kRepeatSizeLimit)
            throw FormError("repeat: maxSize is a whole number of bytes, from 1");
        r.maxSize = x.get<uint64_t>();
    }
    if (v.contains("text")) {
        if (!v["text"].is_boolean()) throw FormError("repeat: text must be a bool");
        r.text = v["text"].get<bool>();
    }
    if (v.contains("pass")) {
        const json& p = v["pass"];
        if (p.is_string() && p.get<std::string>() == "last")
            r.pass = 0;
        else if (p.is_number_integer())
            r.pass = count(p, "pass");
        else
            throw FormError("repeat: pass is \"last\" or a number from 1");
    }
    return r;
}

NodeLimits readLimits(const json& v) {
    if (!v.is_object()) throw FormError("limits must be an object");
    NodeLimits l;
    auto one = [](const json& o, const char* name, LimitOverride& out) {
        if (!o.contains(name)) return;
        const json& x = o[name];
        if (x.is_null()) {
            out = LimitOverride::none();
        } else if (x.is_number()) {
            out = LimitOverride::of(x.get<double>());
        } else {
            throw FormError(std::string("limit ") + name + " must be a number or null");
        }
    };
    for (auto& [name, value] : v.items()) {
        if (name != "outputBudget" && name != "maxInput" && name != "time") {
            throw InputError(engine_errors::limitUnknown, {{"name", name}});
        }
        (void)value;
    }
    if (v.contains("outputBudget")) {
        const json& b = v["outputBudget"];
        if (b.is_null()) {
            l.outputRatio = LimitOverride::none();
            l.outputAbsolute = LimitOverride::none();
        } else if (b.is_object()) {
            one(b, "ratio", l.outputRatio);
            one(b, "absolute", l.outputAbsolute);
        } else {
            throw FormError("outputBudget must be an object or null");
        }
    }
    one(v, "maxInput", l.maxInput);
    one(v, "time", l.timeMs);
    return l;
}

PortRef readPortRef(const std::string& s) {
    auto dot = s.rfind('.');
    if (dot == std::string::npos || dot == 0) throw FormError("a port is node.port: " + s);
    return PortRef{s.substr(0, dot), s.substr(dot + 1)};
}

Graph readGraph(const json& g, const InputResolver& inputs) {
    return guarded([&] {
        Graph graph;
        std::vector<Node> chips;
        std::vector<Wire> wires;
        if (g.contains("wires")) {
            const json& gw = g["wires"];
            if (!gw.is_array()) throw FormError("wires must be an array");
            for (auto& w : gw) readWire(w, inputs, chips, wires);
        }
        const json& nodes = member(g, "nodes");
        if (!nodes.is_object()) throw FormError("nodes must be an object");
        for (auto& [id, n] : nodes.items()) graph.addNode(readNode(id, n, inputs));
        for (auto& c : chips) graph.addNode(std::move(c));
        // Upstream first (task 134): a wire's types are checked against what its source gives
        // now, so a node's own inputs are connected before the wires out of it (a node run per item
        // gives a list only once its list is wired in, and what reads that list takes a list)
        std::map<std::string, std::vector<const Wire*>> into;
        for (auto& w : wires) into[w.to.node].push_back(&w);
        std::set<std::string> done;
        std::function<void(const std::string&)> visit = [&](const std::string& node) {
            if (!done.insert(node).second) return;
            auto it = into.find(node);
            if (it == into.end()) return;
            for (const Wire* w : it->second) visit(w->from.node);
            for (const Wire* w : it->second) graph.connect(*w);
        };
        for (auto& w : wires) visit(w.to.node);
        graph.validate();
        return graph;
    });
}

Edit readEdit(const json& e, const InputResolver& inputs) {
    return guarded([&] {
        if (!e.is_object()) throw FormError("an edit must be an object");
        Edit ed;
        if (e.contains("setParam")) {
            const json& x = e["setParam"];
            ed.kind = Edit::Kind::SetParam;
            ed.nodeId = str(x, "node");
            ed.param = str(x, "param");
            ed.value = readRawParam(member(x, "value"));
        } else if (e.contains("resetParam")) {
            const json& x = e["resetParam"];
            ed.kind = Edit::Kind::ResetParam;
            ed.nodeId = str(x, "node");
            ed.param = str(x, "param");
        } else if (e.contains("connect")) {
            ed.kind = Edit::Kind::Connect;
            ed.wire = {readPortRef(str(e["connect"], "from")),
                       readPortRef(str(e["connect"], "to"))};
        } else if (e.contains("disconnect")) {
            ed.kind = Edit::Kind::Disconnect;
            ed.wire.to = readPortRef(str(e["disconnect"], "to"));
        } else if (e.contains("addNode")) {
            const json& x = e["addNode"];
            ed.kind = Edit::Kind::AddNode;
            ed.node = readNode(str(x, "id"), x, inputs);
            std::vector<Node> chips;
            if (x.contains("wires")) {
                if (!x["wires"].is_array()) throw FormError("wires must be an array");
                for (auto& w : x["wires"]) readWire(w, inputs, chips, ed.wires);
            }
            if (!chips.empty()) throw FormError("addNode: no chips on its wires");
        } else if (e.contains("removeNode")) {
            ed.kind = Edit::Kind::RemoveNode;
            if (!e["removeNode"].is_string()) throw FormError("removeNode takes a node id");
            ed.nodeId = e["removeNode"].get<std::string>();
        } else if (e.contains("setBypass")) {
            const json& x = e["setBypass"];
            ed.kind = Edit::Kind::SetBypass;
            ed.nodeId = str(x, "node");
            const json& b = member(x, "bypass");
            if (!b.is_boolean()) throw FormError("bypass must be a bool");
            ed.flag = b.get<bool>();
        } else if (e.contains("setRepeat")) {
            const json& x = e["setRepeat"];
            ed.kind = Edit::Kind::SetRepeat;
            ed.nodeId = str(x, "node");
            const json& r = member(x, "repeat");
            if (!r.is_null()) ed.repeat = readRepeat(r);
        } else if (e.contains("setLimits")) {
            const json& x = e["setLimits"];
            ed.kind = Edit::Kind::SetLimits;
            ed.nodeId = str(x, "node");
            ed.limits = readLimits(member(x, "limits"));
        } else if (e.contains("setInput")) {
            const json& x = e["setInput"];
            ed.kind = Edit::Kind::SetInput;
            ed.nodeId = str(x, "node");
            ed.input = inputs(member(x, "value"));
            if (!ed.input) throw FormError("setInput: the value was refused");
        } else {
            throw FormError("unknown edit");
        }
        return ed;
    });
}

} // namespace bineye::bitsmixer
