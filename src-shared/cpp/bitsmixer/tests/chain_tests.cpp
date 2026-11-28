// Chains at their sizes (engine/chain.h): a graph at the expanded limit loaded and edited, and an
// edit inside a definition used 50 times, which recomputes the changed inner nodes only. Their
// times are printed (natively and in WebAssembly, the same code); the report has the counts.
#include "check.h"
#include "engine/chain.h"
#include "engine/evaluator.h"
#include "graph_json.h"

#include <nlohmann/json.hpp>

#include <chrono>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

namespace {

using json = nlohmann::json;
using Clock = std::chrono::steady_clock;

double msSince(Clock::time_point t0) {
    return std::chrono::duration<double, std::milli>(Clock::now() - t0).count();
}

json op(const char* id, json params = json::object()) {
    return {{"type", "op"}, {"op", id}, {"opVersion", 1}, {"params", std::move(params)}};
}

json chainInput() {
    return {{"type", "chainInput"}, {"port", "i1"}, {"valueType", "bytes"}};
}

// `count` instances of one definition, each on its own input
json sheet(const std::string& name, json def, int count) {
    json nodes = json::object(), wires = json::array();
    for (int k = 0; k < count; ++k) {
        std::string in = "in" + std::to_string(k), n = "n" + std::to_string(k);
        nodes[in] = {{"type", "input"}, {"value", {{"text", "input " + std::to_string(k)}}}};
        nodes[n] = {{"type", "chain"}, {"chain", name}};
        wires.push_back({{"from", in + ".out"}, {"to", n + ".i1"}});
    }
    return {{"chains", {{name, std::move(def)}}}, {"nodes", nodes}, {"wires", wires}};
}

// A run of `n` Reverses in a row
json reverses(int n) {
    json nodes = {{"i1", chainInput()}}, wires = json::array();
    for (int k = 1; k <= n; ++k) {
        nodes["r" + std::to_string(k)] = op("bytes.order.reverse");
        wires.push_back(
            {{"from", k == 1 ? std::string("i1.out") : "r" + std::to_string(k - 1) + ".out"},
             {"to", "r" + std::to_string(k) + ".in"}});
    }
    return {
        {"nodes", nodes},
        {"wires", wires},
        {"outputs",
         {{{"port", "o1"}, {"from", "r" + std::to_string(n) + ".out"}, {"valueType", "bytes"}}}}};
}

// Two branches: Hex then Base64, and XOR (by `key`) then Hex
json branches(const std::string& key) {
    return {{"nodes",
             {{"i1", chainInput()},
              {"hx", op("encode.hex.encode")},
              {"b6", op("encode.base64.encode")},
              {"x", op("bits.logic.xor", {{"key", {{"hex", key}}}})},
              {"hy", op("encode.hex.encode")}}},
            {"wires",
             {{{"from", "i1.out"}, {"to", "hx.in"}},
              {{"from", "hx.out"}, {"to", "b6.in"}},
              {{"from", "i1.out"}, {"to", "x.in"}},
              {{"from", "x.out"}, {"to", "hy.in"}}}},
            {"outputs",
             {{{"port", "o1"}, {"from", "b6.out"}, {"valueType", "bytes"}},
              {{"port", "o2"}, {"from", "hy.out"}, {"valueType", "bytes"}}}}};
}

struct Rig {
    Store store;
    SlicedExecutor exec;
    Evaluator ev;
    explicit Rig(const StoreConfig& c) : store(c), exec(4), ev(store, exec) {}
};

StoreConfig config(const std::string& spillRoot) {
    StoreConfig c;
    c.memoryBudget = 256u << 20;
    c.spillRoot = spillRoot;
    c.spillLimit = 1ull << 30;
    return c;
}

void atTheLimit(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    // 50 instances of 199 Reverses, and their 50 inputs: 10,000 engine nodes
    json g = sheet("sha256:r199", reverses(199), 50);
    Rig r(config(spillRoot));
    auto t0 = Clock::now();
    Graph graph = readGraph(r.store, g);
    double parse = msSince(t0);
    t0 = Clock::now();
    Expansion x = expand(graph);
    double expandMs = msSince(t0);
    size_t nodes = x.graph.nodes().size();
    t0 = Clock::now();
    r.ev.load(graph);
    double load = msSince(t0);
    // An edit of a sheet's input: every instance expanded again, one generation
    t0 = Clock::now();
    Edit e;
    e.kind = Edit::Kind::SetInput;
    e.nodeId = "in7";
    std::string v = "another input";
    e.input = InputValue::bytes(r.store, reinterpret_cast<const uint8_t*>(v.data()), v.size());
    r.ev.edit(e);
    double edit = msSince(t0);
    Request q;
    q.node = "n7";
    TicketPtr tk = r.ev.request(q);
    bool ok = tk->wait(60000) && tk->outcome() == Ticket::Outcome::Value &&
              x.instances.size() == 50 && nodes == kChainMaxNodes;
    t.check(ok, "chains: a graph at the limit of " + std::to_string(kChainMaxNodes) +
                    " nodes loads, expands to " + std::to_string(nodes) + " and runs");
    std::printf(
        "chains: %zu nodes expanded: read and checked %.1f ms, expanded %.1f ms, loaded "
        "%.1f ms (expanded and keyed); an edit %.1f ms\n",
        nodes, parse, expandMs, load, edit);
    // The same nodes and wires as a sheet without chains, for the expansion's share
    {
        json flat = {{"nodes", json::object()}, {"wires", json::array()}};
        for (int k = 0; k < 50; ++k) {
            std::string in = "in" + std::to_string(k);
            flat["nodes"][in] = {{"type", "input"},
                                 {"value", {{"text", "input " + std::to_string(k)}}}};
            for (int j = 1; j <= 199; ++j) {
                std::string id = "n" + std::to_string(k) + "_r" + std::to_string(j);
                flat["nodes"][id] = op("bytes.order.reverse");
                std::string from =
                    j == 1 ? in : "n" + std::to_string(k) + "_r" + std::to_string(j - 1);
                flat["wires"].push_back({{"from", from + ".out"}, {"to", id + ".in"}});
            }
        }
        Rig f(config(spillRoot));
        auto f0 = Clock::now();
        Graph fg = readGraph(f.store, flat);
        double fparse = msSince(f0);
        f0 = Clock::now();
        f.ev.load(fg);
        double fload = msSince(f0);
        f0 = Clock::now();
        Edit fe = e;
        fe.input = InputValue::bytes(f.store, reinterpret_cast<const uint8_t*>(v.data()), v.size());
        f.ev.edit(fe);
        double fedit = msSince(f0);
        std::printf(
            "chains: the same %zu nodes without chains: read and checked %.1f ms, loaded "
            "%.1f ms; an edit %.1f ms\n",
            fg.nodes().size(), fparse, fload, fedit);
    }
    if (report && *report)
        *report << json{{"op", "chains"},
                        {"case", "a graph at the expanded limit"},
                        {"result", {{"nodes", nodes}, {"instances", x.instances.size()}}},
                        {"checks", {{"ok", ok}}}}
                       .dump()
                << "\n";
}

void editInside(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    const int count = 50;
    json g = sheet("sha256:two", branches("01"), count);
    Rig r(config(spillRoot));
    r.ev.load(readGraph(r.store, g));
    auto all = [&] {
        std::vector<TicketPtr> ts;
        for (int k = 0; k < count; ++k) {
            for (const char* port : {"o1", "o2"}) {
                Request q;
                q.node = "n" + std::to_string(k);
                q.port = port;
                ts.push_back(r.ev.request(q));
            }
        }
        bool ok = true;
        for (auto& tk : ts) ok = tk->wait(60000) && tk->outcome() == Ticket::Outcome::Value && ok;
        return ok;
    };
    bool first = all();
    uint64_t runs0 = r.ev.totals().runs;
    // The XOR's key changed inside: the definition replaced under its name
    Edit e;
    e.kind = Edit::Kind::SetChain;
    e.chainName = "sha256:two";
    e.chainDef =
        readGraph(r.store, sheet("sha256:two", branches("02"), 0)).chains().begin()->second;
    uint64_t gen0 = r.ev.generation();
    auto t0 = Clock::now();
    uint64_t gen1 = r.ev.edit(e);
    double editMs = msSince(t0);
    bool second = all();
    uint64_t runs1 = r.ev.totals().runs - runs0;
    uint64_t kept = r.ev.counters("n0/hx").runs + r.ev.counters("n0/b6").runs;
    bool ok = first && second && runs0 == 4 * count && gen1 == gen0 + 1 && runs1 == 2 * count &&
              kept == 2 && r.ev.counters("n0/x").runs == 1;
    t.check(ok, "chains: an edit inside a definition used " + std::to_string(count) +
                    " times is one generation and reruns its changed branch only (" +
                    std::to_string(runs0) + " runs, then " + std::to_string(runs1) + ")");
    std::printf(
        "chains: an edit inside a definition used %d times: %.2f ms, one generation; "
        "%llu runs before, %llu after it (the changed branch's 2 per instance)\n",
        count, editMs, static_cast<unsigned long long>(runs0),
        static_cast<unsigned long long>(runs1));
    if (report && *report)
        *report << json{{"op", "chains"},
                        {"case", "an edit inside a definition used 50 times"},
                        {"result", {{"runsBefore", runs0}, {"runsAfter", runs1}}},
                        {"checks", {{"ok", ok}}}}
                       .dump()
                << "\n";
}

} // namespace

void runChainTests(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    atTheLimit(t, spillRoot, report);
    editInside(t, spillRoot, report);
}

} // namespace bineye::bitsmixer::test
