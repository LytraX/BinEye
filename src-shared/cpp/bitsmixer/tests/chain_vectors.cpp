// The built-in chains' vectors (bitsmixer-chains.md 2.8), in the vectors suite: each chain folder
// (chain.json, definition.json, vectors/*.json) under the ops folder and any --chains folder.
//
// The runner builds the graph form (session/graph_form.h, bitsmixer-chains.md 3.7) from each
// definition.json, as the page's glue does from a document's definition:
// - an op node is the engine's op with its parameters; a nested chain is an instance naming its
//   definition by its hash; a Chain input is a chainInput with its default; an Input node is an
//   input with its inline constant;
// - a wire through reroutes is one wire from its start to its receiver; a wire with a converter
//   that changes the bytes has the converter as a hidden op between its ends (`<to>~conv~<port>`);
// - a wire into a Chain output is that output; monitors compute nothing, so they're left out.
// Every folder's definition is in the form's `chains`, under its recorded hash (the folders'
// check, chain-spec.test.ts, holds it equal to the definition's).
//
// A case is a sheet of one instance: each `in` an input wired to its Chain input by `port`, the
// `params` the instance's promoted values by id, `out` compared by Chain output port (bytes, a
// SHA-256, a list or a record) or `error` with the inner op's error key. Each case runs on the
// sliced executor with whole chunks and with slices of small pieces, and natively on the thread
// pool, the same results each time. Chunk boundaries and fuzzing are the inner ops' own.
#include "check.h"
#include "core/chunk_sink.h"
#include "core/rope.h"
#include "engine/evaluator.h"
#include "engine/executor.h"
#include "engine/list.h"
#include "graph_json.h"
#include "record/format.h"
#include "record/record.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <map>
#include <memory>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

namespace {

using json = nlohmann::json;
namespace fs = std::filesystem;

json readFile(const fs::path& p) {
    std::ifstream in(p, std::ios::binary);
    if (!in) throw std::runtime_error("cannot read " + p.generic_string());
    try {
        return json::parse(in);
    } catch (const std::exception& e) {
        throw std::runtime_error(p.generic_string() + ": " + e.what());
    }
}

struct ChainFolder {
    std::string rel; // the folder, relative to its root
    std::string id, hash;
    fs::path dir;
    json definition;
};

std::string relativeTo(const fs::path& base, const fs::path& p) {
    std::string b = base.generic_string(), s = p.generic_string();
    if (!b.empty() && b.back() != '/') b += '/';
    return s.rfind(b, 0) == 0 ? s.substr(b.size()) : s;
}

// Every folder holding a chain.json under `root`, sorted by path
std::vector<ChainFolder> findChains(const std::string& root) {
    std::vector<fs::path> dirs;
    for (auto& e : fs::recursive_directory_iterator(root)) {
        if (e.is_regular_file() && e.path().filename() == "chain.json")
            dirs.push_back(e.path().parent_path());
    }
    std::sort(dirs.begin(), dirs.end());
    std::vector<ChainFolder> out;
    for (auto& dir : dirs) {
        json c = readFile(dir / "chain.json");
        out.push_back({relativeTo(root, dir), c.at("id").get<std::string>(),
                       c.at("hash").get<std::string>(), dir, readFile(dir / "definition.json")});
    }
    return out;
}

// A Chain input's typed constant ({ form, value }) as an input's value
json constantValue(const json& c, const std::string& what) {
    std::string form = c.at("form").get<std::string>();
    if (form == "text") return {{"text", c.at("value").get<std::string>()}};
    if (form == "hex") return {{"hex", c.at("value").get<std::string>()}};
    throw std::runtime_error(what + ": a " + form + " constant isn't read by the runner yet");
}

// The graph form of a definition (the document's shape, bitsmixer-chains.md 4.1)
json graphFormOf(const ChainFolder& f) {
    const json& def = f.definition;
    const json& sheet = def.at("sheet");
    std::map<std::string, std::string> types;
    for (auto& n : sheet.at("nodes")) types[n.at("id").get<std::string>()] = n.at("type");
    std::map<std::string, json> sources;
    const json defSources = def.value("sources", json::array());
    for (auto& s : defSources) sources[s.at("id")] = s;

    json nodes = json::object();
    std::map<std::string, json> outputs; // a Chain output's node id -> { port, valueType }
    for (auto& n : sheet.at("nodes")) {
        std::string id = n.at("id"), type = n.at("type");
        std::string what = f.rel + ": node " + id;
        auto mode = [&](json& g) {
            for (const char* k : {"bypass", "repeat", "limits"})
                if (n.contains(k)) g[k] = n[k];
        };
        if (type == "op") {
            json g = {
                {"type", "op"}, {"op", n.at("op")}, {"params", n.value("params", json::object())}};
            mode(g);
            nodes[id] = g;
        } else if (type == "chain") {
            json g = {{"type", "chain"},
                      {"chain", n.at("hash")},
                      {"params", n.value("params", json::object())}};
            mode(g);
            nodes[id] = g;
        } else if (type == "chainInput") {
            json g = {
                {"type", "chainInput"}, {"port", n.at("port")}, {"valueType", n.at("valueType")}};
            if (n.contains("default") && !n["default"].is_null()) {
                g["default"] = constantValue(n["default"], what + "'s default");
                g["default"]["valueType"] = n.at("valueType");
            }
            nodes[id] = g;
        } else if (type == "chainOutput") {
            outputs[id] = {{"port", n.at("port")}, {"valueType", n.at("valueType")}};
        } else if (type == "input") {
            // Its inline constant; without one it gives nothing, as on a sheet
            if (!n.contains("source") || n["source"].is_null()) continue;
            auto s = sources.find(n["source"].get<std::string>());
            if (s == sources.end()) throw std::runtime_error(what + ": its constant is missing");
            nodes[id] = {{"type", "input"}, {"value", constantValue(s->second, what)}};
        } else if (type == "numberInput" || type == "listInput") {
            throw std::runtime_error(what + ": a " + type + " isn't read by the runner yet");
        }
        // Reroutes and monitors aren't the engine's
    }

    // A wire's start: through reroutes, back to the port the value comes from
    std::map<std::string, json> rerouteIn;
    std::vector<json> edges;
    for (const char* list : {"edges", "convertedEdges"}) {
        const json listed = sheet.value(list, json::array());
        for (auto& e : listed) {
            edges.push_back(e);
            const json& to = e.at("to");
            std::string node = to.at("node");
            if (types[node] == "reroute" && to.at("port") == "in" && !rerouteIn.count(node))
                rerouteIn[node] = e.at("from");
        }
    }
    auto startOf = [&](json from) {
        std::set<std::string> seen;
        while (types[from.at("node").get<std::string>()] == "reroute") {
            std::string r = from.at("node");
            if (!seen.insert(r).second || !rerouteIn.count(r)) return json();
            from = rerouteIn[r];
        }
        return from;
    };
    auto end = [](const json& e) {
        return e.at("node").get<std::string>() + "." + e.at("port").get<std::string>();
    };
    json wires = json::array(), outs = json::array();
    for (auto& e : edges) {
        std::string to = e.at("to").at("node");
        if (types[to] == "reroute") continue;
        json from = startOf(e.at("from"));
        if (from.is_null() || !nodes.contains(from.at("node").get<std::string>())) continue;
        std::string src = end(from);
        if (e.contains("converter")) {
            const json& c = e["converter"];
            const json params = c.value("params", json::object());
            // Encode text at UTF-8 without a BOM passes the text's bytes on as they are
            bool through = c.at("op") == "text.encoding.encode" &&
                           params.value("encoding", std::string()) == "utf-8" &&
                           params.value("bom", false) != true;
            if (!through) {
                std::string conv = to + "~conv~" + e.at("to").at("port").get<std::string>();
                nodes[conv] = {{"type", "op"}, {"op", c.at("op")}, {"params", params}};
                wires.push_back({{"from", src}, {"to", conv + ".in"}});
                src = conv + ".out";
            }
        }
        if (outputs.count(to)) {
            json o = outputs[to];
            o["from"] = src;
            outs.push_back(o);
        } else if (nodes.contains(to)) {
            wires.push_back({{"from", src}, {"to", end(e.at("to"))}});
        }
    }
    json params = json::array();
    const json defParams = def.value("params", json::array());
    for (auto& p : defParams) {
        json targets = json::array();
        for (auto& t : p.at("targets"))
            targets.push_back(t.at("node").get<std::string>() + "." +
                              t.at("param").get<std::string>());
        params.push_back({{"id", p.at("id")}, {"targets", targets}});
    }
    return {{"id", f.id},      {"nodes", nodes},   {"wires", wires},
            {"outputs", outs}, {"params", params}, {"pair", def.value("pair", json())}};
}

// A vectors parameter as the graph form's: bytes ({ hex }, { text }, { base64 }) as { hex }
json paramValue(const json& v, const std::string& dir) {
    if (!v.is_object()) return v;
    VectorValue b = readVectorValue(v, dir);
    return {{"hex", hexOf(b.bytes.data(), b.bytes.size())}};
}

bool holds(const json& got, const json& want) {
    if (want.is_object()) {
        if (!got.is_object()) return false;
        for (auto& [k, v] : want.items())
            if (!got.contains(k) || !holds(got[k], v)) return false;
        return true;
    }
    if (want.is_array()) {
        if (!got.is_array() || got.size() != want.size()) return false;
        for (size_t i = 0; i < want.size(); ++i)
            if (!holds(got[i], want[i])) return false;
        return true;
    }
    return got == want;
}

// An output against its expected value: bytes, a SHA-256, a list item by item, a record as JSON
bool matches(Store& store, const Rope& got, const VectorValue& want, std::string& detail) {
    try {
        if (!want.sha256.empty()) {
            std::string h = sha256Hex(got);
            detail = "sha256 " + h;
            return h == want.sha256;
        }
        if (want.list) {
            list::Reader r(got);
            if (r.itemType() != want.itemType || r.count() != want.items.size()) {
                detail = std::to_string(r.count()) + " items";
                return false;
            }
            for (uint64_t k = 0; k < r.count(); ++k) {
                if (r.itemBytes(k) != want.items[static_cast<size_t>(k)]) {
                    detail = "item " + std::to_string(k);
                    return false;
                }
            }
            return true;
        }
        if (want.record) {
            record::Reader r(got);
            if (!r.valid()) {
                detail = "not a record";
                return false;
            }
            ChunkSink sink(store, UINT64_MAX);
            record::FormatOptions o;
            o.pretty = false;
            record::FormatRun run(r, o);
            while (!run.step(UINT64_MAX, sink)) {
            }
            std::vector<uint8_t> text = readRope(sink.finish());
            json a = json::parse(text.begin(), text.end()), b = json::parse(want.json);
            detail = "the record " + a.dump();
            return want.subset ? holds(a, b) : a == b;
        }
        std::vector<uint8_t> b = readRope(got);
        detail = b.size() <= 256 ? "hex " + hexOf(b.data(), b.size())
                                 : std::to_string(b.size()) + " bytes";
        return b == want.bytes;
    } catch (const std::exception& e) {
        detail = e.what();
        return false;
    }
}

struct Case {
    std::string file, name;
    json params = json::object();
    std::map<std::string, VectorValue> in;
    std::map<std::string, VectorValue> out;
    std::string error;
};

std::vector<Case> loadCases(const ChainFolder& f, const std::string& root) {
    std::vector<Case> cases;
    fs::path vdir = f.dir / "vectors";
    if (!fs::exists(vdir)) return cases;
    std::vector<fs::path> files;
    for (auto& e : fs::directory_iterator(vdir))
        if (e.path().extension() == ".json") files.push_back(e.path());
    std::sort(files.begin(), files.end());
    for (auto& file : files) {
        json doc = readFile(file);
        if (doc.value("source", std::string()).empty())
            throw std::runtime_error(file.generic_string() +
                                     ": every vectors file names its source");
        std::string dir = vdir.generic_string();
        for (auto& c : doc.at("cases")) {
            Case k;
            k.file = relativeTo(root, file);
            k.name = c.value("name", std::string());
            // Each a local: items() of a temporary would outlive it
            const json params = c.value("params", json::object());
            const json in = c.value("in", json::object());
            const json out = c.value("out", json::object());
            for (auto& [id, v] : params.items()) k.params[id] = paramValue(v, dir);
            for (auto& [port, v] : in.items()) k.in[port] = readVectorValue(v, dir);
            for (auto& [port, v] : out.items()) k.out[port] = readVectorValue(v, dir);
            if (c.contains("error"))
                k.error = c["error"].is_string() ? c["error"].get<std::string>()
                                                 : c["error"].at("key").get<std::string>();
            if (k.out.empty() == k.error.empty())
                throw std::runtime_error(k.file + ": \"" + k.name + "\" needs out or error");
            cases.push_back(std::move(k));
        }
    }
    return cases;
}

ValueType baseType(const std::string& t) {
    return t == "text" ? ValueType::Text : t == "number" ? ValueType::Number : ValueType::Bytes;
}

// One case on one executor: each output's result ({ "sha256" } or { "error" }) by port
json runOnce(const json& chains, const std::string& hash, const json& inputTypes, const Case& k,
             const std::string& spillRoot, int mode, std::map<std::string, std::string>& details) {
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
    json result = json::object();
    {
        Evaluator ev(store, *exec);
        json g = {{"chains", chains},
                  {"nodes", {{"c", {{"type", "chain"}, {"chain", hash}, {"params", k.params}}}}},
                  {"wires", json::array()}};
        for (auto& [port, v] : k.in) {
            std::string id = "in-" + port;
            g["nodes"][id] = {{"type", "input"}, {"value", {{"case", port}}}};
            g["wires"].push_back({{"from", id + ".out"}, {"to", "c." + port}});
        }
        // A case's input by its Chain input's type; a default goes through the tests' own reader
        auto resolve = [&](const json& v) -> std::shared_ptr<const InputValue> {
            if (!v.contains("case")) return readInputValue(store, v);
            std::string port = v["case"];
            const VectorValue& val = k.in.at(port);
            if (val.list) {
                Rope r = ropeFromBytes(store, val.bytes.data(), val.bytes.size());
                return InputValue::ofRope(r, VType::listOf(val.itemType));
            }
            std::string type = inputTypes.value(port, std::string("bytes"));
            return InputValue::bytes(store, val.bytes.data(), val.bytes.size(), baseType(type));
        };
        ev.load(bineye::bitsmixer::readGraph(g, resolve));
        std::vector<std::string> ports;
        for (auto& [port, want] : k.out) ports.push_back(port);
        if (ports.empty()) {
            // An error case: every output gives it
            for (auto& o : chains.at(hash).at("outputs")) ports.push_back(o.at("port"));
        }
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
                    r["match"] = matches(store, w, want->second, detail);
                    details[port] = detail;
                }
            } else if (tk->outcome() == Ticket::Outcome::Error) {
                r["error"] = tk->status().errorKey;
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

} // namespace

void runChainVectors(const std::vector<std::string>& roots, const std::string& only,
                     const std::string& spillRoot, std::ofstream* report, Tally& t) {
    std::vector<std::pair<std::string, ChainFolder>> all;
    for (auto& root : roots) {
        if (!fs::exists(root)) {
            t.check(false, "the chains folder " + root + " is there");
            continue;
        }
        for (auto& f : findChains(root)) all.push_back({root, std::move(f)});
    }
    // Every folder's definition, by its hash: a nested chain names another's
    json chains = json::object();
    for (auto& [root, f] : all) {
        try {
            chains[f.hash] = graphFormOf(f);
        } catch (const std::exception& e) {
            t.check(false, f.rel + ": its graph form: " + e.what());
        }
    }
    for (auto& [root, f] : all) {
        if (!only.empty() && f.id != only) continue;
        if (!chains.contains(f.hash)) continue;
        auto t0 = std::chrono::steady_clock::now();
        int before = t.failed;
        std::vector<Case> cases;
        try {
            cases = loadCases(f, root);
        } catch (const std::exception& e) {
            t.check(false, f.rel + ": " + e.what());
            continue;
        }
        t.check(!cases.empty(), f.id + " has vectors");
        json inputTypes = json::object();
        for (auto& n : f.definition.at("sheet").at("nodes"))
            if (n.at("type") == "chainInput")
                inputTypes[n.at("port").get<std::string>()] = n.at("valueType");
        for (auto& k : cases) {
            std::string label = "chain " + f.id + " / " + k.file + " / " + k.name;
            json checks = json::object();
            json first;
            std::map<std::string, std::string> details;
            try {
                first = runOnce(chains, f.hash, inputTypes, k, spillRoot, 0, details);
                bool ok = true;
                std::string why;
                for (auto& [port, r] : first.items()) {
                    if (!k.error.empty()) {
                        if (r.value("error", std::string()) != k.error) {
                            ok = false;
                            why += port + ": " + r.dump() + "; ";
                        }
                    } else if (!r.value("match", false)) {
                        ok = false;
                        why +=
                            port + ": " + (details.count(port) ? details[port] : r.dump()) + "; ";
                    }
                }
                t.check(ok, label + ": vector" + (why.empty() ? "" : " (got " + why + ")"));
                checks["vector"] = ok;
                // The same results in small slices, and natively on the thread pool
                std::map<std::string, std::string> ignored;
                json pieces = runOnce(chains, f.hash, inputTypes, k, spillRoot, 1, ignored);
                t.check(pieces == first, label + ": slices of pieces give what whole chunks give");
                checks["pieces"] = pieces == first;
#ifndef __EMSCRIPTEN__
                json threads = runOnce(chains, f.hash, inputTypes, k, spillRoot, 2, ignored);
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
                *report << json{{"op", "chain " + f.id},
                                {"file", k.file},
                                {"case", k.name},
                                {"result", result},
                                {"checks", checks}}
                               .dump()
                        << "\n";
            }
        }
        double sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
        std::printf("chain %-28s %3zu cases  %s  %.2f s\n", f.id.c_str(), cases.size(),
                    t.failed == before ? "ok" : "FAILED", sec);
        std::fflush(stdout);
    }
}

} // namespace bineye::bitsmixer::test
