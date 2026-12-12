// Chains at their sizes (engine/chain.h): a graph at the expanded limit loaded and edited, an
// edit inside a definition used 50 times, which recomputes the changed inner nodes only, and a
// chain of 3 ops run per item over 100,000 items against the same 3 ops each run per item on its
// own (bitsmixer-chains.md 3.1's target: at most 2 times their time, the longest slice within the
// 10 ms rule). Their times are printed (natively and in WebAssembly, the same code); the report
// has the counts.
#include "check.h"
#include "engine/chain.h"
#include "engine/evaluator.h"
#include "engine/group.h"
#include "graph_json.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>
#include <thread>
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

// 100,000 items of 16 bytes (List chunk of 1.6 MB of letters in memory, as a typed or pasted value
// is) through Base64 encode, Reverse and Hex encode: as one chain run per item (`n`), and as the 3
// ops each run per item (`a`, `b`, `c`)
json perItemGraph(uint64_t items) {
    std::string text(static_cast<size_t>(items * 16), 'a');
    uint32_t x = 11;
    for (char& c : text) {
        x = x * 1103515245u + 12345u;
        c = static_cast<char>('a' + (x >> 16) % 26);
    }
    json def = {{"nodes",
                 {{"i1", chainInput()},
                  {"b64", op("encode.base64.encode")},
                  {"rev", op("bytes.order.reverse")},
                  {"hex", op("encode.hex.encode")}}},
                {"wires",
                 {{{"from", "i1.out"}, {"to", "b64.in"}},
                  {{"from", "b64.out"}, {"to", "rev.in"}},
                  {{"from", "rev.out"}, {"to", "hex.in"}}}},
                {"outputs", {{{"port", "o1"}, {"from", "hex.out"}, {"valueType", "bytes"}}}}};
    json nodes = {{"src", {{"type", "input"}, {"value", {{"text", text}}}}},
                  {"chunks", op("list.split.chunk", {{"size", 16}})},
                  {"n", {{"type", "chain"}, {"chain", "sha256:three"}}},
                  {"a", op("encode.base64.encode")},
                  {"b", op("bytes.order.reverse")},
                  {"c", op("encode.hex.encode")}};
    json wires = {{{"from", "src.out"}, {"to", "chunks.in"}},
                  {{"from", "chunks.out"}, {"to", "n.i1"}},
                  {{"from", "chunks.out"}, {"to", "a.in"}},
                  {{"from", "a.out"}, {"to", "b.in"}},
                  {{"from", "b.out"}, {"to", "c.in"}}};
    return {{"chains", {{"sha256:three", def}}}, {"nodes", nodes}, {"wires", wires}};
}

struct Timed {
    double ms = 0;
    double longestSlice = 0;
    std::vector<uint8_t> value; // copied out: the store goes with the run
    bool ok = false;
    uint64_t sourceLoads = 0, sourceDrops = 0;
};

// One run on a fresh evaluator: the list made first (not timed), then `node`'s value whole
Timed timeRun(const StoreConfig& c, const json& g, const char* node, const char* port,
              size_t sliceChunks, size_t pieceBytes, const std::string& file = {}) {
    Store store(c);
    SlicedExecutor exec(sliceChunks, pieceBytes);
    Evaluator ev(store, exec);
    Graph graph = readGraph(store, g);
    if (!file.empty()) {
        Edit edit;
        edit.kind = Edit::Kind::SetInput;
        edit.nodeId = "src";
        edit.input = InputValue::file(store, file, "chain-source");
        if (!edit.input) return {};
        graph = graph.applied(edit);
    }
    ev.load(std::move(graph));
    Request list;
    list.node = "chunks";
    TicketPtr lt = ev.request(list);
    Timed out;
    if (!lt->wait(120000) || lt->outcome() != Ticket::Outcome::Value) return out;
    Clock::time_point sliceAt;
    double longest = 0;
    EvaluatorHooks hooks;
    hooks.sliceStart = [&](const std::vector<NodeId>&) { sliceAt = Clock::now(); };
    hooks.sliceEnd = [&](const std::vector<NodeId>&) {
        longest = std::max(longest, msSince(sliceAt));
    };
    ev.setHooks(hooks);
    Request q;
    q.node = node;
    q.port = port;
    const auto before = store.stats();
    auto t0 = Clock::now();
    TicketPtr tk = ev.request(q);
    out.ok = tk->wait(600000) && tk->outcome() == Ticket::Outcome::Value;
    out.ms = msSince(t0);
    const auto after = store.stats();
    out.sourceLoads = after.sourceReloads - before.sourceReloads;
    out.sourceDrops = after.sourceDrops - before.sourceDrops;
    ev.setHooks({});
    out.longestSlice = longest;
    Rope w = tk->window();
    out.value.resize(static_cast<size_t>(w.size()));
    if (!out.value.empty()) w.read(0, out.value.size(), out.value.data());
    return out;
}

double median3(std::vector<double> v) {
    std::sort(v.begin(), v.end());
    return v[v.size() / 2];
}

void perItemTarget(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    const uint64_t items = 100000;
    json g = perItemGraph(items);
    // Natively, slices of 4 chunks; and the web worker's, one 256 KiB piece a slice
    struct Mode {
        const char* name;
        size_t chunks, piece;
    };
    for (Mode m : {Mode{"native slices", 4, 0}, Mode{"the web worker's slices", 1, 256 << 10}}) {
        std::vector<double> chain, lifted, chainSlice, liftSlice;
        bool same = true, ok = true;
        Store check(config(spillRoot));
        auto listOf = [&](const std::vector<uint8_t>& b) {
            return ropeFromBytes(check, b.data(), b.size());
        };
        for (int run = 0; run < 3; ++run) {
            Timed a = timeRun(config(spillRoot), g, "n", "o1", m.chunks, m.piece);
            Timed b = timeRun(config(spillRoot), g, "c", "", m.chunks, m.piece);
            ok = ok && a.ok && b.ok;
            same = same && a.ok && b.ok && sameItems(listOf(a.value), listOf(b.value));
            chain.push_back(a.ms);
            lifted.push_back(b.ms);
            chainSlice.push_back(a.longestSlice);
            liftSlice.push_back(b.longestSlice);
        }
        double c = median3(chain), l = median3(lifted);
        double ratio = l > 0 ? c / l : 0;
        t.check(ok && same,
                std::string("chains: a chain of 3 ops per item over 100,000 items gives "
                            "what the 3 ops per item give (") +
                    m.name + ")");
        std::printf(
            "chains: 3 ops per item over %llu items, %s, the median of 3: as a chain %.0f ms "
            "(longest slice %.2f ms), as 3 ops %.0f ms (longest slice %.2f ms): %.2f times\n",
            static_cast<unsigned long long>(items), m.name, c, median3(chainSlice), l,
            median3(liftSlice), ratio);
        if (report && *report)
            *report << json{{"op", "chains"},
                            {"case", std::string("per item over 100,000 items, ") + m.name},
                            {"result", {{"items", items}}},
                            {"checks", {{"ok", ok && same}}}}
                           .dump()
                    << "\n";
    }
}

void perItemSource(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    constexpr size_t items = 512, size = items * 16;
    std::vector<uint8_t> bytes(size);
    GeneratedSource::fill("mix", 19, 0, bytes.data(), bytes.size());
    json g = perItemGraph(items);
    g["nodes"]["src"]["value"] = {{"lazy", {{"pattern", "mix"}, {"seed", 19}, {"size", size}}}};
    const auto source = timeRun(config(spillRoot), g, "n", "o1", 1, 4096);
    g["nodes"]["src"]["value"] = {{"hex", hexOf(bytes.data(), bytes.size())}};
    const auto whole = timeRun(config(spillRoot), g, "n", "o1", 1, 4096);
    Store store(config(spillRoot));
    const auto rope = [&](const Timed& run) {
        return ropeFromBytes(store, run.value.data(), run.value.size());
    };
    const bool ok = source.ok && whole.ok && sameItems(rope(source), rope(whole)) &&
                    source.sourceLoads == 1 && source.sourceDrops == 1;
    t.check(ok, "group reads a generated chunk once and releases it after the items");
    if (report && *report)
        *report << json{{"op", "chains"},
                        {"case", "items from a generated source"},
                        {"result", {{"items", items}, {"loads", source.sourceLoads}}},
                        {"checks", {{"ok", ok}}}}
                       .dump()
                << "\n";
}

void perItemFile(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    constexpr size_t items = 2048, itemSize = 17, chunkSize = 16384;
    std::vector<uint8_t> bytes(items * itemSize);
    GeneratedSource::fill("mix", 19, 0, bytes.data(), bytes.size());
    const auto path = (std::filesystem::path(spillRoot) / "chain-source.bin").generic_string();
    {
        std::ofstream file(path, std::ios::binary);
        file.write(reinterpret_cast<const char*>(bytes.data()),
                   static_cast<std::streamsize>(bytes.size()));
        if (!file) throw std::runtime_error("could not write the chain fixture");
    }

    auto c = config(spillRoot);
    c.chunkSize = chunkSize;
    json g = perItemGraph(items);
    g["nodes"]["chunks"]["params"]["size"] = itemSize;
    const auto source = timeRun(c, g, "n", "o1", 1, 4096, path);
    g["nodes"]["src"]["value"] = {{"hex", hexOf(bytes.data(), bytes.size())}};
    const auto whole = timeRun(c, g, "n", "o1", 1, 4096);
    const size_t chunks = (bytes.size() + chunkSize - 1) / chunkSize;
    const bool ok = source.ok && whole.ok && source.value == whole.value &&
                    source.sourceLoads == chunks && source.sourceDrops == chunks;
    t.check(ok, "group reads each file chunk once when items straddle chunk boundaries");
    if (report && *report)
        *report << json{{"op", "chains"},
                        {"case", "straddling items from a file"},
                        {"result", {{"items", items}, {"loads", source.sourceLoads}}},
                        {"checks", {{"ok", ok}}}}
                       .dump()
                << "\n";
}

// A chain run per item whose item's key is hashed past the chain's time limit: the error names
// the item, as a single op run per item does
// A chain run per item whose value is dropped from the cache and asked for again: a new job for
// the same key, whose status starts empty until its first slice, never the facts of the run that
// made the value before
void groupStatusStartsEmpty(Tally& t, const std::string& spillRoot) {
    StoreConfig c;
    c.memoryBudget = 8u << 20;
    c.spill = false; // under pressure, the cache drops whole values
    c.spillRoot = spillRoot;
    json g = perItemGraph(64);
    g["nodes"]["big"] = {
        {"type", "input"},
        {"value", {{"lazy", {{"pattern", "mix"}, {"seed", 3}, {"size", 24 << 20}}}}}};
    g["nodes"]["rev"] = op("bytes.order.reverse");
    g["wires"].push_back({{"from", "big.out"}, {"to", "rev.in"}});
    Store store(c);
    SlicedExecutor exec(1, 4096);
    Evaluator ev(store, exec);
    ev.load(readGraph(store, g));
    auto run = [&](const char* node, const char* port) {
        Request q;
        q.node = node;
        q.port = port;
        TicketPtr tk = ev.request(q);
        while (!tk->done() && exec.pump(1)) {
        }
        return tk->outcome();
    };
    const bool first = run("n", "o1") == Ticket::Outcome::Value;
    const NodeStatus done = ev.status("n");
    // A value too large for the store: the cache gives its values up for it
    run("rev", "out");
    Request q;
    q.node = "n";
    q.port = "o1";
    TicketPtr again = ev.request(q); // no slice run yet
    const NodeStatus before = ev.status("n");
    const bool rerun = before.state != NodeState::Done;
    while (!again->done() && exec.pump(1)) {
    }
    const NodeStatus after = ev.status("n");
    t.check(first && done.lift.items == 64 && done.lift.done == 64,
            "the first run per item's facts: 64 of 64");
    t.check(rerun, "the value was dropped, so the same key runs again");
    t.check(rerun && before.lift.done == 0 && before.lift.items == 0,
            "a new run's status starts empty (" + std::to_string(before.lift.done) + " of " +
                std::to_string(before.lift.items) + "), not the earlier run's facts");
    t.check(again->outcome() == Ticket::Outcome::Value && after.lift.done == 64,
            "the new run ends with its own facts");
}

void groupItemKeyDeadline(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    constexpr size_t chunkSize = 16384;
    struct SlowSource : ChunkSource {
        uint64_t size() const override { return 2 * chunkSize; }
        bool readAt(uint64_t, uint8_t* dst, size_t n) const override {
            std::this_thread::sleep_for(std::chrono::milliseconds(30));
            std::memset(dst, 'a', n);
            return true;
        }
    };
    auto c = config(spillRoot);
    c.chunkSize = chunkSize;
    json g = perItemGraph(1);
    g["nodes"]["chunks"]["params"]["size"] = 2 * chunkSize;
    g["nodes"]["n"]["limits"] = {{"time", 10}};
    Store store(c);
    SlicedExecutor exec(4);
    Evaluator ev(store, exec);
    Graph graph = readGraph(store, g);
    Edit edit;
    edit.kind = Edit::Kind::SetInput;
    edit.nodeId = "src";
    edit.input = InputValue::source(store, std::make_shared<SlowSource>(), "slow source");
    ev.load(graph.applied(edit));
    Request q;
    q.node = "n";
    q.port = "o1";
    TicketPtr tk = ev.request(q);
    const bool finished = tk->wait(60000);
    const NodeStatus s = ev.status("n");
    const auto has = [&](const char* name, const char* value) {
        return std::any_of(s.errorValues.begin(), s.errorValues.end(),
                           [&](const auto& v) { return v.name == name && v.value == value; });
    };
    const bool ok = finished && tk->outcome() == Ticket::Outcome::Error &&
                    s.errorKey == "engine.errors.limitTime" && has("item", "1") &&
                    has("items", "1");
    t.check(ok, "a chain's time limit while hashing an item names the item (" + s.errorKey + ")");
    if (report && *report)
        *report << json{{"op", "chains"},
                        {"case", "an item's key past the chain's time limit"},
                        {"result", {{"error", s.errorKey}}},
                        {"checks", {{"ok", ok}}}}
                       .dump()
                << "\n";
}

} // namespace

static void innerListFirstChunk(Tally& t, const std::string& spillRoot) {
    StoreConfig config;
    config.spillRoot = spillRoot;
    Store store(config);
    Graph graph = readGraph(store, json::parse(R"({
        "chains": {"inner": {
            "nodes": {
                "i":{"type":"chainInput","port":"i1","valueType":"bytes"},
                "split":{"type":"op","op":"list.split.chunk","params":{"size":1}},
                "rev":{"type":"op","op":"bytes.order.reverse"}
            },
            "wires":[{"from":"i.out","to":"split.in"},{"from":"split.out","to":"rev.in"}],
            "outputs":[{"port":"o1","from":"rev.out","valueType":"list<bytes>"}]
        }},
        "nodes":{
            "g":{"type":"chain","chain":"inner"},
            "source":{"type":"input","value":{"text":"a"}}
        },
        "wires":[{"from":"source.out","to":"g.i1"}]
    })"));
    auto program = compileGroup(graph, "g", graph.chains(), "g");
    const std::vector<uint8_t> bytes(5000, 'a');
    CancelToken cancel;
    GroupRunner runner(
        store, program,
        {{"i1", InputValue::bytes(store, bytes.data(), bytes.size(), ValueType::Bytes)->rope}},
        cancel);
    uint64_t spent = 0;
    while (!runner.advance(UINT64_MAX, spent)) {
    }
    const auto& output = runner.outputs().front();
    t.check(!runner.failure() && output.pieceCount() > 1 && output.piece(0).length == 4096,
            "an inner lifted list writes its first 4 KiB in one chunk");
}

void runChainTests(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    innerListFirstChunk(t, spillRoot);
    atTheLimit(t, spillRoot, report);
    editInside(t, spillRoot, report);
    perItemSource(t, spillRoot, report);
    perItemFile(t, spillRoot, report);
    perItemTarget(t, spillRoot, report);
    groupItemKeyDeadline(t, spillRoot, report);
    groupStatusStartsEmpty(t, spillRoot);
}

} // namespace bineye::bitsmixer::test
