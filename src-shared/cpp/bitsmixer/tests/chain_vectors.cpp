// The built-in chains' vectors (bitsmixer-chains.md 2.8), in the vectors suite, from the plan
// test-engine.mjs writes (--chain-plan, scripts/bitsmixer/lib/chain-plan.mjs):
// - `chains`: each chain's graph form (session/graph_form.h, bitsmixer-chains.md 3.7) by its hash,
//   made from its definition.json by the page's own projection, the chains inside it among them;
// - `runs`: each selected chain's id, hash, Chain inputs' types, Chain outputs and vectors files,
//   or the problem that kept it from a graph form.
// The runner reads the forms with the engine's own graph reader. It finds no folder and builds no
// form of its own, so what it runs is what the page sends.
//
// A case is a sheet of one instance: each `in` an input wired to its Chain input by `port`, the
// `params` the instance's promoted values by id, `out` compared by Chain output port (bytes, a
// SHA-256, a list or a record, as an op's vectors) or `error`, the inner op's error key and its
// values, matched as an op's (vectors.h, errorMatches): every Chain output gives it. Each case runs
// on the sliced executor with whole chunks and with slices of small pieces, and natively on the
// thread pool, the same results each time. Chunk boundaries and fuzzing are the inner ops' own.
#include "check.h"
#include "core/rope.h"
#include "engine/evaluator.h"
#include "engine/executor.h"
#include "graph_json.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <chrono>
#include <fstream>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

namespace {

using json = nlohmann::json;

// A vectors parameter as the graph form's: bytes ({ hex }, { text }, { base64 }) as { hex }
json paramValue(const json& v, const std::string& dir) {
    if (!v.is_object()) return v;
    VectorValue b = readVectorValue(v, dir);
    return {{"hex", hexOf(b.bytes.data(), b.bytes.size())}};
}

struct Case {
    std::string file, name;
    json params = json::object();
    std::map<std::string, VectorValue> in;
    std::map<std::string, VectorValue> out;
    ExpectedError error;
};

// A run's cases, from its vectors files as the plan holds them ({ file, dir, source, cases })
std::vector<Case> loadCases(const json& run) {
    std::vector<Case> cases;
    for (auto& f : run.at("files")) {
        std::string file = f.at("file"), dir = f.at("dir");
        if (f.value("source", std::string()).empty())
            throw std::runtime_error(file + ": every vectors file names its source");
        for (auto& c : f.at("cases")) {
            Case k;
            k.file = file;
            k.name = c.value("name", std::string());
            // Each a local: items() of a temporary would outlive it
            const json params = c.value("params", json::object());
            const json in = c.value("in", json::object());
            const json out = c.value("out", json::object());
            for (auto& [id, v] : params.items()) k.params[id] = paramValue(v, dir);
            for (auto& [port, v] : in.items()) {
                k.in[port] = readVectorValue(v, dir);
                // A list Chain input takes a list value, a scalar one a scalar: the case says
                // which it meant, never the runner
                std::string type = run.at("inputs").value(port, std::string("bytes"));
                bool listPort = parseType(type).list;
                if (listPort != k.in[port].list)
                    throw std::runtime_error(
                        file + ": \"" + k.name + "\": " + port + " is a " + type +
                        " Chain input, given " +
                        (k.in[port].list ? "a list" : "a single value, not a { \"list\" }"));
            }
            for (auto& [port, v] : out.items()) k.out[port] = readVectorValue(v, dir);
            if (c.contains("error")) k.error = readExpectedError(c["error"]);
            if (k.out.empty() == k.error.key.empty())
                throw std::runtime_error(k.file + ": \"" + k.name + "\" needs out or error");
            cases.push_back(std::move(k));
        }
    }
    return cases;
}

// One case on one executor: each output's result by port ({ "sha256", "match" }, or { "error",
// "errorValues", "errorNode" })
json runOnce(const json& chains, const json& run, const Case& k, const std::string& spillRoot,
             int mode, std::map<std::string, std::string>& details) {
    StoreConfig c;
#ifdef __EMSCRIPTEN__
    c.memoryBudget = 512ull << 20; // no spill in WebAssembly yet, as for the op vectors
#else
    c.memoryBudget = 256ull << 20;
#endif
    c.spillRoot = spillRoot;
    c.spillLimit = 1ull << 30;
    Store store(c);
    std::unique_ptr<Executor> exec;
    if (mode == 2)
        exec = std::make_unique<ThreadPoolExecutor>(4);
    else
        exec = std::make_unique<SlicedExecutor>(mode == 1 ? 1 : 4, mode == 1 ? 4096 + 17 : 0);
    const json& inputTypes = run.at("inputs");
    json result = json::object();
    {
        Evaluator ev(store, *exec);
        json g = {{"chains", chains},
                  {"nodes",
                   {{"c", {{"type", "chain"}, {"chain", run.at("hash")}, {"params", k.params}}}}},
                  {"wires", json::array()}};
        for (auto& [port, v] : k.in) {
            std::string id = "in-" + port;
            g["nodes"][id] = {{"type", "input"}, {"value", {{"case", port}}}};
            g["wires"].push_back({{"from", id + ".out"}, {"to", "c." + port}});
        }
        // A case's input by its Chain input's type; any other value (a default, an inner Input)
        // through the tests' own reader
        auto resolve = [&](const json& v, const NodeId&) -> std::shared_ptr<const InputValue> {
            if (!v.contains("case")) return readInputValue(store, v);
            std::string port = v["case"];
            const VectorValue& val = k.in.at(port);
            if (val.list) {
                Rope r = ropeFromBytes(store, val.bytes.data(), val.bytes.size());
                return InputValue::ofRope(r, VType::listOf(val.itemType));
            }
            // A scalar's bytes under its Chain input's type, as an op vector's typed input
            VType type = parseType(inputTypes.value(port, std::string("bytes")));
            return InputValue::bytes(store, val.bytes.data(), val.bytes.size(), type.base);
        };
        ev.load(bineye::bitsmixer::readGraph(g, resolve));
        std::vector<std::string> ports;
        for (auto& [port, want] : k.out) ports.push_back(port);
        // An error case: every output gives it
        if (ports.empty())
            for (auto& port : run.at("outputs")) ports.push_back(port.get<std::string>());
        for (auto& port : ports) {
            Request q;
            q.node = "c";
            q.port = port;
            TicketPtr tk = ev.request(q);
            json r = json::object();
            if (!tk->wait(180000)) {
                r["outcome"] = "timeout";
            } else if (tk->outcome() == Ticket::Outcome::Value) {
                Rope w = tk->window();
                r["sha256"] = sha256Hex(w);
                auto want = k.out.find(port);
                if (want != k.out.end()) {
                    std::string detail;
                    r["match"] = sameOutput(store, w, want->second, detail);
                    details[port] = detail;
                }
            } else if (tk->outcome() == Ticket::Outcome::Error) {
                json values = json::object();
                for (const ErrorValue& v : tk->status().errorValues) values[v.name] = v.value;
                r["error"] = tk->status().errorKey;
                r["errorValues"] = values;
                r["errorNode"] = tk->status().errorNode;
            } else {
                r["outcome"] = "not a value";
            }
            result[port] = r;
        }
        ev.waitIdle(180000);
    }
    return result;
}

// Whether one output's result is what the case expects
bool expected(const Case& k, const json& r) {
    if (!k.error.key.empty()) {
        if (!r.contains("error")) return false;
        return errorMatches(k.error.key, k.error.values, r["error"].get<std::string>(),
                            r["errorValues"].get<std::map<std::string, std::string>>());
    }
    return r.value("match", false);
}

} // namespace

void runChainVectors(const std::string& planFile, const std::string& spillRoot,
                     std::ofstream* report, Tally& t) {
    if (planFile.empty()) {
        std::printf("no chain plan (--chain-plan: test-engine.mjs writes it)\n");
        return;
    }
    json plan;
    try {
        plan = readJson(planFile);
    } catch (const std::exception& e) {
        t.check(false, std::string("the chain plan: ") + e.what());
        return;
    }
    const json& chains = plan.at("chains");
    for (auto& run : plan.at("runs")) {
        std::string id = run.at("id"), rel = run.at("rel");
        if (run.contains("problem")) {
            t.check(false, rel + ": " + run["problem"].get<std::string>());
            continue;
        }
        auto t0 = std::chrono::steady_clock::now();
        int before = t.failed;
        std::vector<Case> cases;
        try {
            cases = loadCases(run);
        } catch (const std::exception& e) {
            t.check(false, rel + ": " + e.what());
            continue;
        }
        t.check(!cases.empty(), id + " has vectors");
        for (auto& k : cases) {
            std::string label = "chain " + id + " / " + k.file + " / " + k.name;
            json checks = json::object();
            json first;
            std::map<std::string, std::string> details;
            try {
                first = runOnce(chains, run, k, spillRoot, 0, details);
                bool ok = true;
                std::string why;
                for (auto& [port, r] : first.items()) {
                    if (expected(k, r)) continue;
                    ok = false;
                    auto d = details.find(port);
                    why += port + ": " +
                           (d != details.end() && !d->second.empty() ? d->second : r.dump()) + "; ";
                }
                t.check(ok, label + ": vector" + (why.empty() ? "" : " (got " + why + ")"));
                checks["vector"] = ok;
                // The same results in small slices, and natively on the thread pool
                std::map<std::string, std::string> ignored;
                json pieces = runOnce(chains, run, k, spillRoot, 1, ignored);
                t.check(pieces == first, label + ": slices of pieces give what whole chunks give");
                checks["pieces"] = pieces == first;
#ifndef __EMSCRIPTEN__
                json threads = runOnce(chains, run, k, spillRoot, 2, ignored);
                t.check(threads == first, label + ": the thread pool gives what slices give");
#endif
            } catch (const std::exception& e) {
                t.check(false, label + ": " + e.what());
                first = {{"crash", e.what()}};
                checks["vector"] = false;
            }
            if (report && *report) {
                json result = json::object();
                for (auto& [port, r] : first.items()) {
                    json kept = r;
                    kept.erase("match");
                    result[port] = kept;
                }
                *report << json{{"op", "chain " + id},
                                {"file", k.file},
                                {"case", k.name},
                                {"result", result},
                                {"checks", checks}}
                               .dump()
                        << "\n";
            }
        }
        double sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
        std::printf("chain %-28s %3zu cases  %s  %.2f s\n", id.c_str(), cases.size(),
                    t.failed == before ? "ok" : "FAILED", sec);
        std::fflush(stdout);
    }
}

} // namespace bineye::bitsmixer::test
