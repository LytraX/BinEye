#include "graph_json.h"

#include "vectors.h"

#include <stdexcept>

namespace bm::test {

using json = nlohmann::json;

namespace {

uint64_t splitmix64(uint64_t x) {
    uint64_t z = x + 0x9E3779B97F4A7C15ull;
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
}

uint8_t mixByte(uint64_t seed, uint64_t i) {
    return static_cast<uint8_t>(splitmix64(seed + i / 8) >> (8 * (i % 8)));
}

} // namespace

GeneratedSource::GeneratedSource(std::string pattern, uint64_t size, uint64_t seed)
    : pattern_(std::move(pattern)), size_(size), seed_(seed) {
    if (pattern_ != "counter" && pattern_ != "mix" && pattern_ != "base64") {
        throw std::runtime_error("unknown lazy pattern " + pattern_);
    }
}

void GeneratedSource::fill(const std::string& pattern, uint64_t seed, uint64_t offset, uint8_t* dst,
                           size_t n) {
    if (pattern == "counter") {
        for (size_t k = 0; k < n; ++k) dst[k] = static_cast<uint8_t>(offset + k);
    } else if (pattern == "mix") {
        size_t k = 0;
        // Whole words where it can
        while (k < n && (offset + k) % 8) {
            dst[k] = mixByte(seed, offset + k);
            ++k;
        }
        for (; k + 8 <= n; k += 8) {
            uint64_t v = splitmix64(seed + (offset + k) / 8);
            for (int b = 0; b < 8; ++b) dst[k + b] = static_cast<uint8_t>(v >> (8 * b));
        }
        for (; k < n; ++k) dst[k] = mixByte(seed, offset + k);
    } else {
        static const char* a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        for (size_t k = 0; k < n; ++k) {
            uint64_t p = offset + k, group = p / 4;
            uint32_t v = static_cast<uint32_t>(mixByte(seed, group * 3)) << 16 |
                         static_cast<uint32_t>(mixByte(seed, group * 3 + 1)) << 8 |
                         mixByte(seed, group * 3 + 2);
            dst[k] = static_cast<uint8_t>(a[(v >> (18 - 6 * (p % 4))) & 63]);
        }
    }
}

bool GeneratedSource::readAt(uint64_t offset, uint8_t* dst, size_t n) const {
    if (offset > size_ || n > size_ - offset) return false;
    fill(pattern_, seed_, offset, dst, n);
    return true;
}

std::shared_ptr<const InputValue> readInputValue(Store& store, const json& v) {
    ValueType type =
        v.value("valueType", std::string("bytes")) == "text" ? ValueType::Text : ValueType::Bytes;
    if (v.contains("lazy")) {
        const json& g = v["lazy"];
        auto pattern = g.at("pattern").get<std::string>();
        auto size = g.at("size").get<uint64_t>();
        auto seed = g.value("seed", uint64_t{0});
        auto src = std::make_shared<GeneratedSource>(pattern, size, seed);
        return InputValue::source(
            store, src, "lazy:" + pattern + ":" + std::to_string(size) + ":" + std::to_string(seed),
            type);
    }
    std::vector<uint8_t> bytes;
    if (v.contains("text")) {
        auto s = v["text"].get<std::string>();
        bytes.assign(s.begin(), s.end());
    } else if (v.contains("hex")) {
        auto s = v["hex"].get<std::string>();
        for (size_t i = 0; i + 1 < s.size(); i += 2) {
            bytes.push_back(static_cast<uint8_t>(std::stoi(s.substr(i, 2), nullptr, 16)));
        }
    } else if (v.contains("generate")) {
        const json& g = v["generate"];
        bytes = generate(g.at("pattern").get<std::string>(), g.at("size").get<uint64_t>(),
                         g.value("seed", uint64_t{0}), g.value("lineLength", uint64_t{0}));
    } else {
        throw std::runtime_error("an input value needs text, hex, generate or lazy");
    }
    return InputValue::bytes(store, bytes.data(), bytes.size(), type);
}

RawParam readRawParam(const json& v) {
    if (v.is_boolean()) return RawParam::ofBool(v.get<bool>());
    if (v.is_number_integer()) return RawParam::ofInt(v.get<int64_t>());
    if (v.is_number()) return RawParam::ofNumber(v.get<double>());
    if (v.is_string()) return RawParam::ofString(v.get<std::string>());
    if (v.is_object() && v.contains("hex")) {
        std::vector<uint8_t> b;
        auto s = v["hex"].get<std::string>();
        for (size_t i = 0; i + 1 < s.size(); i += 2) {
            b.push_back(static_cast<uint8_t>(std::stoi(s.substr(i, 2), nullptr, 16)));
        }
        return RawParam::ofBytes(std::move(b));
    }
    throw std::runtime_error("a parameter must be a bool, a number, a string or {hex}: " +
                             v.dump());
}

NodeLimits readLimits(const json& v) {
    NodeLimits l;
    auto one = [](const json& o, const char* name, LimitOverride& out) {
        if (!o.contains(name)) return;
        out = o[name].is_null() ? LimitOverride::none() : LimitOverride::of(o[name].get<double>());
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
        } else {
            one(b, "ratio", l.outputRatio);
            one(b, "absolute", l.outputAbsolute);
        }
    }
    one(v, "maxInput", l.maxInput);
    one(v, "time", l.timeMs);
    return l;
}

PortRef readPortRef(const std::string& s) {
    auto dot = s.rfind('.');
    if (dot == std::string::npos) throw std::runtime_error("a port is node.port: " + s);
    return PortRef{s.substr(0, dot), s.substr(dot + 1)};
}

static Node readNode(Store& store, const std::string& id, const json& n) {
    Node node;
    node.id = id;
    auto type = n.at("type").get<std::string>();
    if (type == "input") {
        node.kind = Node::Kind::Input;
        json value = n.at("value");
        if (n.contains("valueType")) value["valueType"] = n["valueType"];
        node.value = readInputValue(store, value);
        return node;
    }
    if (type != "op") throw std::runtime_error("a node's type is input or op: " + type);
    node.op = n.at("op").get<std::string>();
    node.opVersion = n.value("opVersion", 1);
    const json params = n.value("params", json::object());
    for (auto& [k, v] : params.items()) node.params[k] = readRawParam(v);
    node.bypass = n.value("bypass", false);
    if (n.contains("limits")) node.limits = readLimits(n["limits"]);
    return node;
}

// A wire, or with a chip: the chip's node and its two wires
static void readWire(Store& store, const json& w, std::vector<Node>& nodes,
                     std::vector<Wire>& out) {
    PortRef from = readPortRef(w.at("from").get<std::string>());
    PortRef to = readPortRef(w.at("to").get<std::string>());
    if (!w.contains("chip")) {
        out.push_back({from, to});
        return;
    }
    const json& c = w["chip"];
    Node chip = readNode(store, c.at("id").get<std::string>(),
                         json{{"type", "op"},
                              {"op", c.at("op")},
                              {"params", c.value("params", json::object())},
                              {"bypass", c.value("bypass", false)}});
    chip.chip = true;
    const OpSpec* s = findOp(chip.op);
    if (!s || s->inputs.empty() || s->outputs.empty())
        throw std::runtime_error("a chip needs a known op");
    out.push_back({from, {chip.id, s->inputs[0].id}});
    out.push_back({{chip.id, s->outputs[0].id}, to});
    nodes.push_back(std::move(chip));
}

Graph readGraph(Store& store, const json& g) {
    Graph graph;
    std::vector<Node> chips;
    std::vector<Wire> wires;
    const json gw = g.value("wires", json::array());
    for (auto& w : gw) readWire(store, w, chips, wires);
    for (auto& [id, n] : g.at("nodes").items()) graph.addNode(readNode(store, id, n));
    for (auto& c : chips) graph.addNode(std::move(c));
    for (auto& w : wires) graph.connect(w);
    graph.validate();
    return graph;
}

Edit readEdit(Store& store, const json& e) {
    Edit ed;
    if (e.contains("setParam")) {
        const json& x = e["setParam"];
        ed.kind = Edit::Kind::SetParam;
        ed.nodeId = x.at("node").get<std::string>();
        ed.param = x.at("param").get<std::string>();
        ed.value = readRawParam(x.at("value"));
    } else if (e.contains("resetParam")) {
        const json& x = e["resetParam"];
        ed.kind = Edit::Kind::ResetParam;
        ed.nodeId = x.at("node").get<std::string>();
        ed.param = x.at("param").get<std::string>();
    } else if (e.contains("connect")) {
        ed.kind = Edit::Kind::Connect;
        ed.wire = {readPortRef(e["connect"].at("from").get<std::string>()),
                   readPortRef(e["connect"].at("to").get<std::string>())};
    } else if (e.contains("disconnect")) {
        ed.kind = Edit::Kind::Disconnect;
        ed.wire.to = readPortRef(e["disconnect"].at("to").get<std::string>());
    } else if (e.contains("addNode")) {
        const json& x = e["addNode"];
        ed.kind = Edit::Kind::AddNode;
        ed.node = readNode(store, x.at("id").get<std::string>(), x);
        std::vector<Node> chips;
        const json xw = x.value("wires", json::array());
        for (auto& w : xw) readWire(store, w, chips, ed.wires);
        if (!chips.empty()) throw std::runtime_error("addNode: no chips on its wires");
    } else if (e.contains("removeNode")) {
        ed.kind = Edit::Kind::RemoveNode;
        ed.nodeId = e["removeNode"].get<std::string>();
    } else if (e.contains("setBypass")) {
        ed.kind = Edit::Kind::SetBypass;
        ed.nodeId = e["setBypass"].at("node").get<std::string>();
        ed.flag = e["setBypass"].at("bypass").get<bool>();
    } else if (e.contains("setLimits")) {
        ed.kind = Edit::Kind::SetLimits;
        ed.nodeId = e["setLimits"].at("node").get<std::string>();
        ed.limits = readLimits(e["setLimits"].at("limits"));
    } else if (e.contains("setInput")) {
        ed.kind = Edit::Kind::SetInput;
        ed.nodeId = e["setInput"].at("node").get<std::string>();
        ed.input = readInputValue(store, e["setInput"].at("value"));
    } else {
        throw std::runtime_error("unknown edit " + e.dump());
    }
    return ed;
}

} // namespace bm::test
