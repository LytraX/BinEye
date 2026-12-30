// The graph scenarios (src-shared/ops/graphs/*.json): a graph, a series of edits and requests, and
// the expected outputs, reruns, hits and states. Each scenario runs twice natively, on the thread
// pool and on the sliced executor (WebAssembly's), with the same expectations; WebAssembly runs
// the sliced one. The report has one line per step of the sliced run, which
// scripts/bitsmixer/compare-reports.mjs compares between native and WebAssembly.
//
// Every op's examples (examples.json beside its op.json, ENGINE.md "An op's examples") run the same
// way, each example a scenario of its own: its "source", "graph" and "steps" are a scenario's. The
// report names each by the op's id and the example's id ({"op": "example", "file":
// "<op id>/<example id>"}).
//
// A scenario file:
//   { "source": "...", "budget": <bytes, optional>, "graph": {...} (graph_json.h),
//     "load": { "refused": "<error key>" }   (the graph must be refused; no steps), or
//     "steps": [ { "name": "...", <action>, "expect": {...} } ] }
// Actions:
//   "request": { "node", "port", "offset", "length", "priority", "pin", "item", "pass" } (item
//                and pass: a node inside a chain instance run per item or repeating)
//   "requests": [ ... ]              several at once; "expectEach" lists each one's expectations
//   "edit": { <edit> }               graph_json.h; "expect": { "refused": key } if it must fail
//   "edits": [ ... ]                 several as one; the same expectation
//   "cancel": { "request": {...}, "afterMs": n }   cancelled after n ms of running
// Expectations of a request (all optional):
//   "outcome": "value" | "error" | "cancelled" | "stale"; "out": a value (text, hex, sha256);
//   "size": the value's size (null: not known yet); "error": key; "errorNode";
//   "cut": { "limit", "value" }
// Any other name is refused; "oracle" may say where a step's values come from.
// Of any step (counted since the step before):
//   "status": { node: state }; "errorNodes": { node: the node its error names };
//   "runs": { node: n }; "hits": { node: n }; "seeks": { node: n };
//   "fused": { node: n } (runs in a fused run with other nodes); "totalRuns": n;
//   "repeat": { node: { passes, last, output, stop, past, list, error } } (a repeating
//   node's facts, Session::repeatToJson; each field given must be equal, `error` by its key)
// Lists: a request's "list": { "type", "items": [ text | hex ], "skipped" } compares
// the value item by item (its layout is the op's); "lift": { items, skipped, reused } the
// request's facts of a node run per item (Session::liftToJson)
#include "check.h"
#include "cipher/pq.h"
#include "cipher/slhdsa.h"
#include "engine/evaluator.h"
#include "engine/list.h"
#include "engine/op.h"
#include "engine/op_spec.h"
#include "engine/patch.h"
#include "graph_json.h"
#include "refuse_new.h"
#include "session/session.h"
#include "vectors.h"

#include "../../../ops/token/jwt.h"

#include <nlohmann/json.hpp>
#include <openssl/bn.h>
#include <openssl/core_names.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/kdf.h>
#include <openssl/provider.h>

#include <algorithm>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <atomic>
#include <condition_variable>
#include <map>
#include <mutex>
#include <thread>

namespace bineye::bitsmixer::test {

namespace fs = std::filesystem;
using json = nlohmann::json;
using Clock = std::chrono::steady_clock;

namespace {

const char* outcomeName(Ticket::Outcome o) {
    switch (o) {
    case Ticket::Outcome::Pending:
        return "pending";
    case Ticket::Outcome::Value:
        return "value";
    case Ticket::Outcome::Error:
        return "error";
    case Ticket::Outcome::Cancelled:
        return "cancelled";
    case Ticket::Outcome::Stale:
        return "stale";
    }
    return "?";
}

Request readRequest(const json& r) {
    Request q;
    q.node = r.at("node").get<std::string>();
    q.port = r.value("port", std::string());
    q.offset = r.value("offset", uint64_t{0});
    q.length = r.contains("length") ? r["length"].get<uint64_t>() : UINT64_MAX;
    q.priority = r.value("priority", 0);
    q.pin = r.value("pin", false);
    q.item = r.value("item", uint64_t{0});
    q.pass = r.value("pass", uint64_t{0});
    return q;
}

std::vector<uint8_t> valueBytes(const json& v) {
    if (v.contains("text")) {
        auto s = v["text"].get<std::string>();
        return {s.begin(), s.end()};
    }
    if (v.contains("hex")) {
        std::vector<uint8_t> b;
        auto s = v["hex"].get<std::string>();
        for (size_t i = 0; i + 1 < s.size(); i += 2) {
            b.push_back(static_cast<uint8_t>(std::stoi(s.substr(i, 2), nullptr, 16)));
        }
        return b;
    }
    throw std::runtime_error("an expected value is text, hex or sha256");
}

struct Counts {
    std::map<std::string, EvaluatorCounters> byNode;
    EvaluatorCounters total;
};

Counts snapshot(Evaluator& ev) {
    Counts c;
    // The graph as it runs: a chain instance's inner nodes count by their path ids
    Graph g = ev.runGraph();
    for (auto& [id, n] : g.nodes()) c.byNode[id] = ev.counters(id);
    c.total = ev.totals();
    return c;
}

struct Scenario {
    std::string file;
    json doc;
    // The report's "op": "graph" for a graph scenario, "example" for an op's example
    std::string kind = "graph";
};

class ScenarioRun {
public:
    // pieceBytes: a sliced executor that cuts a slice's chunks into pieces of this size (the web
    // worker's, ENGINE.md "Slices"); 0 for whole chunks
    ScenarioRun(const Scenario& sc, Tally& t, bool threads, const std::string& spillRoot,
                size_t pieceBytes = 0)
        : sc_(sc), t_(t), threads_(threads), pieceBytes_(pieceBytes) {
        StoreConfig c;
        c.memoryBudget = sc.doc.value("budget", uint64_t{256} << 20);
        c.spillRoot = spillRoot;
        c.spillLimit = 8ull << 30;
#ifdef __EMSCRIPTEN__
        // No spill in WebAssembly yet: a larger budget, as for the vectors
        c.memoryBudget = std::max<uint64_t>(c.memoryBudget, 512ull << 20);
#endif
        store_ = std::make_unique<Store>(c);
        if (threads)
            exec_ = std::make_unique<ThreadPoolExecutor>(4);
        else
            exec_ = std::make_unique<SlicedExecutor>(pieceBytes ? 1 : 4, pieceBytes);
        ev_ = std::make_unique<Evaluator>(*store_, *exec_);
    }

    ~ScenarioRun() {
        kept_.clear(); // the tickets' pins before the store
        ev_.reset();
        exec_.reset();
        store_.reset();
    }

    std::vector<json> run() {
        std::vector<json> lines;
        std::string mode = threads_ ? "threads" : pieceBytes_ ? "pieces" : "sliced";
        std::string label = sc_.file + " [" + mode + "]";
        // The load
        try {
            Graph g = readGraph(*store_, sc_.doc.at("graph"));
            ev_->load(g);
            if (sc_.doc.contains("load")) {
                t_.check(false, label + ": the graph should be refused");
            }
        } catch (const OpError& e) {
            std::string key = e.key("");
            std::string want = sc_.doc.contains("load") ? sc_.doc["load"].value("refused", "") : "";
            t_.check(key == want, label + ": load refused with " + key + ", expected " +
                                      (want.empty() ? "none" : want));
            lines.push_back(line("load", {{"refused", key}}));
            return lines;
        }
        const json steps = sc_.doc.value("steps", json::array());
        for (size_t i = 0; i < steps.size(); ++i) {
            const json& st = steps[i];
            std::string name = st.value("name", "step " + std::to_string(i + 1));
            lines.push_back(step(label + " / " + name, name, st));
        }
        return lines;
    }

private:
    json line(const std::string& stepName, json result) {
        return {{"op", sc_.kind}, {"file", sc_.file}, {"case", stepName}, {"result", result}};
    }

    void waitAll(std::vector<TicketPtr>& ts, const std::string& label) {
        for (auto& tk : ts) {
            bool ok = tk->wait(180000);
            t_.check(ok, label + ": a request finished in time");
        }
        t_.check(ev_->waitIdle(180000), label + ": the evaluator went idle in time");
    }

    json checkTicket(const std::string& label, const TicketPtr& tk, const json& e) {
        json r = json::object();
        r["outcome"] = outcomeName(tk->outcome());
        NodeStatus s = tk->status();
        Rope w = tk->window();
        if (tk->outcome() == Ticket::Outcome::Value) {
            r["sha256"] = sha256Hex(w);
            r["length"] = w.size();
            if (tk->valueSize() >= 0) r["size"] = tk->valueSize();
            if (!s.cutLimit.empty()) r["cut"] = {{"limit", s.cutLimit}, {"value", s.cutValue}};
        }
        if (tk->outcome() == Ticket::Outcome::Error) {
            r["error"] = s.errorKey;
            r["errorNode"] = s.errorNode;
        }
        if (e.contains("outcome")) {
            t_.check(r["outcome"] == e["outcome"],
                     label + ": outcome " + r["outcome"].get<std::string>() + ", expected " +
                         e["outcome"].get<std::string>());
        }
        if (e.contains("list")) {
            const json& l = e["list"];
            bool ok = false;
            std::string got;
            try {
                list::Reader rd(w);
                ok = rd.itemType() == parseType(l.at("type").get<std::string>()).base &&
                     rd.count() == l.at("items").size();
                got = std::to_string(rd.count()) + " items";
                for (uint64_t k = 0; ok && k < rd.count(); ++k) {
                    std::vector<uint8_t> b = rd.itemBytes(k);
                    const json& want = l["items"][static_cast<size_t>(k)];
                    ok = want.contains("sha256")
                             ? sha256Hex(b.data(), b.size()) == want["sha256"].get<std::string>()
                             : b == valueBytes(want);
                    if (!ok) got = "item " + std::to_string(k) + " " + hexOf(b.data(), b.size());
                }
                if (ok && l.contains("skipped")) {
                    ok = rd.info().skipped == l["skipped"].get<uint64_t>();
                    got = std::to_string(rd.info().skipped) + " skipped";
                }
                r["list"] = rd.count();
            } catch (const OpError& x) {
                got = x.what();
            }
            t_.check(ok, label + ": the list is the expected one (" + got + ")");
        }
        if (e.contains("lift")) {
            json facts = s.lift.on ? Session::liftToJson(s.lift) : json();
            for (auto& [k, v] : e["lift"].items()) {
                t_.check(facts.is_object() && facts.value(k, json()) == v,
                         label + ": the run per item's " + k + " is " + v.dump() + " (" +
                             facts.dump() + ")");
            }
        }
        if (e.contains("out")) {
            const json& o = e["out"];
            bool ok;
            std::string got = r.value("sha256", std::string());
            if (o.contains("sha256")) {
                ok = got == o["sha256"].get<std::string>();
            } else {
                std::vector<uint8_t> want = valueBytes(o);
                ok = got == sha256Hex(want.data(), want.size());
                if (!ok && w.size() <= 256) got = hexOf(readRope(w).data(), w.size());
            }
            t_.check(ok, label + ": the output is the expected one (got " + got + ")");
        }
        if (e.contains("sameAs")) {
            // The same bytes as another node's value: a built record against the record Parse
            // JSON makes of its text, a reader's output on each
            TicketPtr other = ev_->request(readRequest(e["sameAs"]));
            bool done = other->wait(180000);
            std::string want = done && other->outcome() == Ticket::Outcome::Value
                                   ? sha256Hex(other->window())
                                   : std::string("(no value)");
            t_.check(r.value("sha256", std::string()) == want,
                     label + ": the same value as " + e["sameAs"].dump() + " (" +
                         r.value("sha256", std::string()) + ", " + want + ")");
        }
        if (e.contains("size") && e["size"].is_null()) {
            t_.check(!r.contains("size"),
                     label + ": size " + r.value("size", json()).dump() + ", expected unknown");
        } else if (e.contains("size")) {
            t_.check(r.contains("size") && r["size"] == e["size"],
                     label + ": size " + (r.contains("size") ? r["size"].dump() : "unknown") +
                         ", expected " + e["size"].dump());
        }
        if (e.contains("length")) {
            t_.check(r.contains("length") && r["length"] == e["length"],
                     label + ": window length " + r.value("length", json()).dump());
        }
        if (e.contains("error")) {
            t_.check(r.value("error", std::string()) == e["error"].get<std::string>(),
                     label + ": error " + r.value("error", std::string()) + ", expected " +
                         e["error"].get<std::string>());
        }
        if (e.contains("errorValues")) {
            // The error's values (a refusal's path), as the page would show them
            json got = json::object();
            for (const ErrorValue& v : s.errorValues) got[v.name] = v.value;
            r["errorValues"] = got;
            t_.check(got == e["errorValues"], label + ": error values " + got.dump() +
                                                  ", expected " + e["errorValues"].dump());
        }
        if (e.contains("errorNode")) {
            t_.check(r.value("errorNode", std::string()) == e["errorNode"].get<std::string>(),
                     label + ": the error came from " + r.value("errorNode", std::string()));
        }
        if (e.contains("sizeRange")) {
            // Time stops can retain different passes on different executors.
            const auto& range = e["sizeRange"];
            bool within =
                r.contains("size") && r["size"] >= range.at(0) && r["size"] <= range.at(1);
            t_.check(within, label + ": size " + r.value("size", json()).dump() + " within " +
                                 range.dump());
            r.erase("size");
            r.erase("sha256");
            r["withinSizeRange"] = within;
        }
        if (e.contains("cut")) {
            t_.check(r.contains("cut") && r["cut"] == e["cut"],
                     label + ": cut " + (r.contains("cut") ? r["cut"].dump() : "none") +
                         ", expected " + e["cut"].dump());
        }
        return r;
    }

    json checkCommon(const std::string& label, const json& e, const Counts& before) {
        json r = json::object();
        Counts after = snapshot(*ev_);
        if (e.contains("status")) {
            json states = json::object();
            for (auto& [node, want] : e["status"].items()) {
                std::string got = nodeStateName(ev_->status(node).state);
                states[node] = got;
                t_.check(
                    got == want.get<std::string>(),
                    label + ": " + node + " is " + got + ", expected " + want.get<std::string>());
            }
            r["status"] = states;
        }
        if (e.contains("errorNodes")) {
            json named = json::object();
            for (auto& [node, want] : e["errorNodes"].items()) {
                const std::string got = ev_->status(node).errorNode;
                named[node] = got;
                t_.check(got == want.get<std::string>(), label + ": " + node + "'s error names \"" +
                                                             got + "\", expected " + want.dump());
            }
            r["errorNodes"] = named;
        }
        auto delta = [&](const char* what, auto field) {
            if (!e.contains(what)) return;
            json counts = json::object();
            for (auto& [node, want] : e[what].items()) {
                uint64_t a = after.byNode.count(node) ? after.byNode[node].*field : 0;
                uint64_t b = before.byNode.count(node) ? before.byNode.at(node).*field : 0;
                // A node new in this step started from 0
                uint64_t got = a - std::min(a, b);
                counts[node] = got;
                // `template`: GCC 11 reads this generic lambda's body as dependent
                t_.check(got == want.template get<uint64_t>(), label + ": " + node + " " + what +
                                                                   " " + std::to_string(got) +
                                                                   ", expected " + want.dump());
            }
            r[what] = counts;
        };
        delta("runs", &EvaluatorCounters::runs);
        delta("hits", &EvaluatorCounters::hits);
        delta("seeks", &EvaluatorCounters::seeks);
        delta("fused", &EvaluatorCounters::fused);
        if (e.contains("repeat")) {
            json all = json::object();
            for (auto& [node, want] : e["repeat"].items()) {
                NodeStatus s = ev_->status(node);
                json got = s.repeat.on ? Session::repeatToJson(s.repeat) : json();
                if (got.is_object() && got.contains("error")) got["error"] = got["error"]["key"];
                all[node] = got;
                for (auto& [field, v] : want.items()) {
                    bool has = got.is_object() && got.contains(field);
                    t_.check(has && got[field] == v, label + ": " + node + "'s repeat " + field +
                                                         " " + (has ? got[field].dump() : "none") +
                                                         ", expected " + v.dump());
                }
            }
            r["repeat"] = all;
        }
        if (e.contains("totalRuns")) {
            uint64_t got = after.total.runs - before.total.runs;
            t_.check(got == e["totalRuns"].get<uint64_t>(), label + ": " + std::to_string(got) +
                                                                " runs in all, expected " +
                                                                e["totalRuns"].dump());
            r["totalRuns"] = got;
        }
        return r;
    }

    // A name nothing reads would be an expectation that's never compared
    void checkNames(const std::string& label, const json& st, const json& expect) {
        using Names = std::set<std::string>;
        const Names ofTicket{"outcome", "out",   "list",        "lift",      "sameAs",    "size",
                             "length",  "error", "errorValues", "errorNode", "sizeRange", "cut"};
        const bool edits = st.contains("edit") || st.contains("edits");
        Names step{"name", "edit", "edits", "request", "requests", "cancel", "expect", "oracle"};
        Names ofStep{"status", "errorNodes", "runs",   "hits",
                     "seeks",  "fused",      "repeat", "totalRuns"};
        if (st.contains("requests"))
            step.insert("expectEach");
        else if (!edits)
            ofStep.insert(ofTicket.begin(), ofTicket.end());
        if (edits) ofStep.insert("refused");
        if (st.contains("cancel")) ofStep.insert("cancelMs");
        auto only = [&](const json& of, const Names& names) {
            for (const auto& [name, value] : of.items())
                t_.check(names.count(name) != 0,
                         label + ": \"" + name + "\" isn't something a step like this compares");
        };
        only(st, step);
        only(expect, ofStep);
        const json each = st.value("expectEach", json::array());
        for (const json& one : each) only(one, ofTicket);
        t_.check(each.size() <= st.value("requests", json::array()).size(),
                 label + ": expectations of more requests than there are");
    }

    json step(const std::string& label, const std::string& name, const json& st) {
        json expect = st.value("expect", json::object());
        Counts before = snapshot(*ev_);
        json result = json::object();
        int actions = 0;
        for (const char* k : {"edit", "edits", "request", "requests", "cancel"})
            actions += st.contains(k);
        t_.check(actions <= 1, label + ": a step does one thing, the others wouldn't run");
        checkNames(label, st, expect);
        if (st.contains("edit") || st.contains("edits")) {
            const uint64_t generation = ev_->generation();
            try {
                std::vector<Edit> edits;
                if (st.contains("edit")) {
                    edits.push_back(readEdit(*store_, st["edit"]));
                } else {
                    for (auto& e : st["edits"]) edits.push_back(readEdit(*store_, e));
                }
                ev_->edit(edits);
                t_.check(ev_->generation() == generation + 1, label + ": one generation");
                t_.check(!expect.contains("refused"), label + ": the edit should be refused");
            } catch (const OpError& e) {
                std::string key = e.key("");
                t_.check(key == expect.value("refused", std::string()),
                         label + ": the edit refused with " + key);
                result["refused"] = key;
                t_.check(ev_->generation() == generation, label + ": no generation when refused");
            }
            ev_->waitIdle(180000);
        } else if (st.contains("request") || st.contains("requests")) {
            json list = st.contains("request") ? json::array({st["request"]}) : st["requests"];
            json expects = st.contains("request") ? json::array({expect})
                                                  : st.value("expectEach", json::array());
            std::vector<TicketPtr> ts;
            for (auto& r : list) ts.push_back(ev_->request(readRequest(r)));
            waitAll(ts, label);
            json outs = json::array();
            for (size_t i = 0; i < ts.size(); ++i) {
                outs.push_back(checkTicket(label + " #" + std::to_string(i + 1), ts[i],
                                           i < expects.size() ? expects[i] : json::object()));
            }
            result["requests"] = outs;
            kept_.insert(kept_.end(), ts.begin(), ts.end()); // pinned windows stay pinned
        } else if (st.contains("cancel")) {
            const json& c = st["cancel"];
            TicketPtr tk = ev_->request(readRequest(c.at("request")));
            auto after = std::chrono::milliseconds(c.value("afterMs", 20));
            auto t0 = Clock::now();
            if (threads_) {
                std::this_thread::sleep_for(after);
            } else {
                auto* sliced = static_cast<SlicedExecutor*>(exec_.get());
                while (Clock::now() - t0 < after && sliced->pump(1)) {
                }
            }
            bool runningAtCancel = !tk->done();
            auto c0 = Clock::now();
            tk->cancel();
            ev_->waitIdle(180000);
            double ms = std::chrono::duration<double, std::milli>(Clock::now() - c0).count();
            t_.check(runningAtCancel, label + ": the run was still going when it was cancelled");
            std::printf("    %s: cancel took %.2f ms\n", label.c_str(), ms);
            if (expect.contains("cancelMs")) {
                t_.check(ms < expect["cancelMs"].get<double>(),
                         label + ": the cancel took " + std::to_string(ms) + " ms");
            }
            result["requests"] = json::array({checkTicket(label, tk, expect)});
        } else {
            throw std::runtime_error(label +
                                     ": a step needs request, requests, edit, edits or cancel");
        }
        json common = checkCommon(label, expect, before);
        for (auto& [k, v] : common.items()) result[k] = v;
        return line(name, result);
    }

    const Scenario& sc_;
    Tally& t_;
    bool threads_;
    size_t pieceBytes_ = 0;
    std::unique_ptr<Store> store_;
    std::unique_ptr<Executor> exec_;
    std::unique_ptr<Evaluator> ev_;
    std::vector<TicketPtr> kept_;

public:
    void release() { kept_.clear(); }
};

std::vector<Scenario> loadScenarios(const std::string& dir, const std::string& filename = "") {
    std::vector<Scenario> out;
    if (!fs::exists(dir)) return out;
    std::vector<fs::path> files;
    if (!filename.empty()) {
        files.push_back(fs::path(dir) / filename);
    } else {
        for (auto& e : fs::directory_iterator(dir)) {
            if (e.path().extension() == ".json") files.push_back(e.path());
        }
    }
    std::sort(files.begin(), files.end());
    for (auto& f : files) {
        std::ifstream in(f, std::ios::binary);
        Scenario s;
        s.file = "graphs/" + f.filename().string();
        s.doc = json::parse(in);
        if (!s.doc.contains("source")) throw std::runtime_error(s.file + ": name its source");
        out.push_back(std::move(s));
    }
    return out;
}

// Every op's examples: each examples.json beside an op.json, its examples in their order, the
// folders sorted by path
std::vector<Scenario> loadExamples(const std::string& opsDir, const std::string& folder = "",
                                   const std::string& example = "") {
    std::vector<Scenario> out;
    std::vector<fs::path> dirs;
    if (!folder.empty()) {
        dirs.push_back(fs::path(opsDir) / folder);
    } else {
        for (auto& e : fs::recursive_directory_iterator(opsDir)) {
            if (e.is_regular_file() && e.path().filename() == "examples.json" &&
                fs::exists(e.path().parent_path() / "op.json"))
                dirs.push_back(e.path().parent_path());
        }
    }
    std::sort(dirs.begin(), dirs.end());
    for (auto& d : dirs) {
        std::ifstream op(d / "op.json", std::ios::binary);
        const std::string opId = json::parse(op).at("id").get<std::string>();
        std::ifstream in(d / "examples.json", std::ios::binary);
        const json file = json::parse(in);
        for (const json& ex : file.at("examples")) {
            const std::string id = ex.at("id").get<std::string>();
            if (!example.empty() && id != example) continue;
            Scenario s;
            s.kind = "example";
            s.file = opId + "/" + id;
            s.doc = ex;
            if (!s.doc.contains("source")) throw std::runtime_error(s.file + ": name its source");
            out.push_back(std::move(s));
        }
    }
    return out;
}

} // namespace

void runGraphScenarios(const std::string& opsDir, const std::string& only,
                       const std::string& spillRoot, std::ofstream* report, Tally& t,
                       const std::string& selected) {
    std::vector<Scenario> scenarios;
    if (selected.empty() || selected.rfind("graphs/", 0) == 0) {
        scenarios = loadScenarios(opsDir + "/graphs", selected.empty() ? "" : selected.substr(7));
        if (selected.empty()) t.check(!scenarios.empty(), "there are graph scenarios");
    }
    if (selected.empty() || selected.rfind("example/", 0) == 0) {
        const auto sep = selected.rfind('/');
        auto examples = selected.empty() ? loadExamples(opsDir)
                                         : loadExamples(opsDir, selected.substr(8, sep - 8),
                                                        selected.substr(sep + 1));
        if (selected.empty()) t.check(!examples.empty(), "there are op examples");
        scenarios.insert(scenarios.end(), std::make_move_iterator(examples.begin()),
                         std::make_move_iterator(examples.end()));
    }
    if (!selected.empty() && scenarios.empty())
        throw std::runtime_error("unknown scenario " + selected);
    for (auto& sc : scenarios) {
        if (!only.empty() && sc.file.find(only) == std::string::npos) continue;
        auto t0 = Clock::now();
        int before = t.failed;
        std::vector<json> sliced;
        try {
            ScenarioRun r(sc, t, false, spillRoot);
            sliced = r.run();
            r.release();
        } catch (const std::exception& e) {
            t.check(false, sc.file + ": " + e.what());
            continue;
        }
        // Slices of one piece of 4 KiB + 17 bytes (the web worker's slices, at a size the
        // scenarios' small values cut too): the same results as whole chunks
        try {
            ScenarioRun r(sc, t, false, spillRoot, 4096 + 17);
            std::vector<json> pieces = r.run();
            r.release();
            t.check(pieces.size() == sliced.size(),
                    sc.file + ": the same steps with slices of pieces");
            for (size_t i = 0; i < std::min(pieces.size(), sliced.size()); ++i) {
                t.check(pieces[i]["result"] == sliced[i]["result"],
                        sc.file + " / " + sliced[i]["case"].get<std::string>() +
                            ": slices of pieces give what slices of chunks give\n      " +
                            pieces[i]["result"].dump() + "\n      " + sliced[i]["result"].dump());
            }
        } catch (const std::exception& e) {
            t.check(false, sc.file + " [pieces]: " + e.what());
        }
#ifndef __EMSCRIPTEN__
        // The thread pool: the same results as the sliced run
        try {
            ScenarioRun r(sc, t, true, spillRoot);
            std::vector<json> threaded = r.run();
            r.release();
            t.check(threaded.size() == sliced.size(),
                    sc.file + ": the same steps on both executors");
            for (size_t i = 0; i < std::min(threaded.size(), sliced.size()); ++i) {
                t.check(threaded[i]["result"] == sliced[i]["result"],
                        sc.file + " / " + sliced[i]["case"].get<std::string>() +
                            ": the thread pool gives what the sliced executor gives\n      " +
                            threaded[i]["result"].dump() + "\n      " + sliced[i]["result"].dump());
            }
        } catch (const std::exception& e) {
            t.check(false, sc.file + " [threads]: " + e.what());
        }
#endif
        if (report && *report) {
            for (auto& l : sliced) *report << l.dump() << "\n";
        }
        double sec = std::chrono::duration<double>(Clock::now() - t0).count();
        const std::string shown = sc.kind == "graph" ? sc.file : sc.kind + " " + sc.file;
        std::printf("%-40s %3zu steps  %s  %.2f s\n", shown.c_str(),
                    sc.doc.value("steps", json::array()).size(),
                    t.failed == before ? "ok" : "FAILED", sec);
    }
}

// The trimmed OpenSSL (src-shared/cpp/vcpkg-ports): the same algorithms on every platform.
// The report's line is compared between native and WebAssembly like any case.
void runOpenSslChecks(std::ofstream* report, Tally& t) {
    json have = json::object();
    auto cipher = [](const char* n) {
        EVP_CIPHER* c = EVP_CIPHER_fetch(nullptr, n, nullptr);
        EVP_CIPHER_free(c);
        return c != nullptr;
    };
    auto md = [](const char* n) {
        EVP_MD* m = EVP_MD_fetch(nullptr, n, nullptr);
        EVP_MD_free(m);
        return m != nullptr;
    };
    auto kdf = [](const char* n) {
        EVP_KDF* k = EVP_KDF_fetch(nullptr, n, nullptr);
        EVP_KDF_free(k);
        return k != nullptr;
    };
    auto mac = [](const char* n) {
        EVP_MAC* m = EVP_MAC_fetch(nullptr, n, nullptr);
        EVP_MAC_free(m);
        return m != nullptr;
    };
    // bitsmixer-nodes.md section 6's algorithms: there
    for (const char* n : {"AES-128-CBC", "AES-256-GCM", "AES-128-CTR", "AES-128-CCM", "AES-128-ECB",
                          "CHACHA20", "CHACHA20-POLY1305"}) {
        have[n] = cipher(n);
        t.check(have[n], std::string("OpenSSL has ") + n);
    }
    // Every digest the hashes, HMAC and the KDFs fetch
    for (const char* n : {"MD5", "SHA1", "SHA2-224", "SHA2-256", "SHA2-384", "SHA2-512",
                          "SHA2-512/224", "SHA2-512/256", "SHA3-224", "SHA3-256", "SHA3-384",
                          "SHA3-512", "SHAKE128", "SHAKE256", "BLAKE2B-512", "BLAKE2S-256"}) {
        have[n] = md(n);
        t.check(have[n], std::string("OpenSSL has ") + n);
    }
    for (const char* n : {"PBKDF2", "SCRYPT", "HKDF", "ARGON2ID"}) {
        have[n] = kdf(n);
        t.check(have[n], std::string("OpenSSL has ") + n);
    }
    for (const char* n : {"HMAC", "BLAKE2BMAC", "BLAKE2SMAC"}) {
        have[n] = mac(n);
        t.check(have[n], std::string("OpenSSL has ") + n);
    }
    // 3DES (the DES ops' DES-EDE3 in each mode) and RIPEMD-160, in the default provider
    for (const char* n : {"DES-EDE3-ECB", "DES-EDE3-CBC", "DES-EDE3-CFB", "DES-EDE3-OFB"}) {
        have[n] = cipher(n);
        t.check(have[n], std::string("OpenSSL has ") + n);
    }
    have["RIPEMD-160"] = md("RIPEMD-160");
    t.check(have["RIPEMD-160"], "OpenSSL has RIPEMD-160");
    // Trimmed: gone on every platform. No legacy provider, so no single DES, Blowfish,
    // MD4 or Whirlpool from OpenSSL (the ops' own code has the last three)
    for (const char* n : {"DES-CBC", "CAMELLIA-128-CBC", "ARIA-128-CBC", "SM4-CBC", "BF-CBC"}) {
        have[n] = cipher(n);
        t.check(!have[n], std::string("OpenSSL is trimmed: no ") + n);
    }
    for (const char* n : {"SM3", "WHIRLPOOL", "MD4"}) {
        have[n] = md(n);
        t.check(!have[n], std::string("OpenSSL is trimmed: no ") + n);
    }
    {
        OSSL_PROVIDER* legacy = OSSL_PROVIDER_load(nullptr, "legacy");
        have["legacy provider"] = legacy != nullptr;
        if (legacy) OSSL_PROVIDER_unload(legacy);
        t.check(!have["legacy provider"], "OpenSSL is trimmed: no legacy provider");
    }
    have["CMAC"] = mac("CMAC");
    t.check(!have["CMAC"], "OpenSSL is trimmed: no CMAC");
    // ML-KEM's, ML-DSA's and SLH-DSA's sets (their key management, KEM and signature)
    auto keyType = [](const char* n) {
        EVP_PKEY_CTX* c = EVP_PKEY_CTX_new_from_name(nullptr, n, nullptr);
        EVP_PKEY_CTX_free(c);
        return c != nullptr;
    };
    for (const char* n : {"ML-KEM-512", "ML-KEM-768", "ML-KEM-1024"}) {
        EVP_KEM* k = EVP_KEM_fetch(nullptr, n, nullptr);
        EVP_KEM_free(k);
        have[n] = keyType(n) && k != nullptr;
        t.check(have[n], std::string("OpenSSL has ") + n);
    }
    for (const char* n : {"ML-DSA-44", "ML-DSA-65", "ML-DSA-87"}) {
        EVP_SIGNATURE* s = EVP_SIGNATURE_fetch(nullptr, n, nullptr);
        EVP_SIGNATURE_free(s);
        have[n] = keyType(n) && s != nullptr;
        t.check(have[n], std::string("OpenSSL has ") + n);
    }
    for (int set = 0; set < 12; ++set) {
        const char* n = cipher::slhSet(set).name;
        EVP_SIGNATURE* s = EVP_SIGNATURE_fetch(nullptr, n, nullptr);
        EVP_SIGNATURE_free(s);
        have[n] = keyType(n) && s != nullptr;
        t.check(have[n], std::string("OpenSSL has ") + n);
    }
    have["X25519"] = keyType("X25519");
    t.check(have["X25519"], "OpenSSL has X25519 keys");
    // RFC 7748 section 5.2's iterated test, 1,000 rounds through the op: each round's secret is the
    // next private key, and its private key the next public key
    {
        StoreConfig c;
        c.memoryBudget = 16u << 20;
        c.spillLimit = 0;
        Store store(c);
        std::vector<uint8_t> first(32);
        first[0] = 9;
        Rope k = ropeFromBytes(store, first.data(), first.size()), u = k;
        const OpSpec& agree = *findOp("pki.x25519.agree");
        for (int n = 0; n < 1000; ++n) {
            Rope next =
                runOp(store, agree, {}, {{"privateKey", k}, {"publicKey", u}}).outputs.at(0);
            u = k;
            k = next;
        }
        std::vector<uint8_t> got(32);
        k.read(0, got.size(), got.data());
        std::string hex;
        for (uint8_t v : got) {
            hex += "0123456789abcdef"[v >> 4];
            hex += "0123456789abcdef"[v & 15];
        }
        have["X25519 after 1,000 rounds"] = hex;
        t.check(hex == "684cf59ba83309552800ef566f2f4d3c1c3887c49360e3875f2eb94d99532c51",
                "X25519 after 1,000 rounds: " + hex);
    }
    // The JWT ops' keys and signatures: RSA (PKCS #1 v1.5 and PSS), ECDSA on the four curves
    // JOSE names, Ed25519
    for (const char* n : {"RSA", "RSA-PSS", "EC", "ED25519"}) {
        have[n] = keyType(n);
        t.check(have[n], std::string("OpenSSL has ") + n + " keys");
    }
    for (const char* n : {"RSA", "ECDSA", "ED25519"}) {
        EVP_SIGNATURE* s = EVP_SIGNATURE_fetch(nullptr, n, nullptr);
        EVP_SIGNATURE_free(s);
        have[std::string(n) + " signature"] = s != nullptr;
        t.check(s != nullptr, std::string("OpenSSL has ") + n + " signatures");
    }
    for (const char* n : {"prime256v1", "secp384r1", "secp521r1", "secp256k1"}) {
        EVP_PKEY* k = EVP_PKEY_Q_keygen(nullptr, nullptr, "EC", n);
        have[n] = k != nullptr;
        EVP_PKEY_free(k);
        ERR_clear_error();
        t.check(have[n], std::string("OpenSSL has the curve ") + n);
    }
    // The JWT ops' ECDSA range check holds each curve's order as text: it must be OpenSSL's
    for (const jwt::Alg& a : jwt::kAlgs) {
        if (a.family != jwt::Family::ecdsa) continue;
        std::string ours = a.order, theirs;
        EVP_PKEY* k = EVP_PKEY_Q_keygen(nullptr, nullptr, "EC", a.group);
        BIGNUM* n = nullptr;
        if (k && EVP_PKEY_get_bn_param(k, OSSL_PKEY_PARAM_EC_ORDER, &n) == 1) {
            std::vector<uint8_t> b(a.coord);
            if (BN_bn2binpad(n, b.data(), static_cast<int>(b.size())) ==
                static_cast<int>(b.size())) {
                static const char* digits = "0123456789ABCDEF";
                for (uint8_t v : b) {
                    theirs += digits[v >> 4];
                    theirs += digits[v & 15];
                }
            }
        }
        BN_free(n);
        EVP_PKEY_free(k);
        ERR_clear_error();
        have[std::string(a.name) + " order"] = ours == theirs;
        t.check(ours == theirs, std::string("the ") + a.name + " order is OpenSSL's: " + ours +
                                    " against " + theirs);
    }
    std::printf("openssl: %s\n", have.dump().c_str());
    if (report && *report) {
        *report << json{{"op", "openssl"},
                        {"file", "algorithms"},
                        {"case", "fetch"},
                        {"result", have}}
                       .dump()
                << "\n";
    }
}

// ---- the evaluator's own tests: what the scenarios can't see (states mid-run, priorities, pins)

namespace {

std::shared_ptr<const InputValue> lazyInput(Store& store, const char* pattern, uint64_t size,
                                            uint64_t seed) {
    auto src = std::make_shared<GeneratedSource>(pattern, size, seed);
    return InputValue::source(
        store, src,
        std::string("unit:") + pattern + std::to_string(size) + ":" + std::to_string(seed));
}

void addInput(Graph& g, const char* id, std::shared_ptr<const InputValue> v) {
    Node n;
    n.id = id;
    n.kind = Node::Kind::Input;
    n.value = std::move(v);
    g.addNode(n);
}

void addOp(Graph& g, const char* id, const char* op, RawParams p = {}) {
    Node n;
    n.id = id;
    n.op = op;
    n.params = std::move(p);
    g.addNode(n);
}

// A point one thread stops at until the test lets it go (at most 10 s, so a wrong order fails
// the test instead of hanging it)
struct Gate {
    std::mutex m;
    std::condition_variable cv;
    bool reached = false, open = false;
    void arrive() {
        std::unique_lock<std::mutex> l(m);
        reached = true;
        cv.notify_all();
        cv.wait_for(l, std::chrono::seconds(10), [this] { return open; });
    }
    bool waitReached(int ms) {
        std::unique_lock<std::mutex> l(m);
        return cv.wait_for(l, std::chrono::milliseconds(ms), [this] { return reached; });
    }
    void release() {
        std::lock_guard<std::mutex> l(m);
        open = true;
        cv.notify_all();
    }
};

std::string textOf(const Rope& value) {
    std::string s(static_cast<size_t>(value.size()), '\0');
    if (!s.empty()) value.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
    return s;
}

RawParams aesParams() {
    return {{"key", RawParam::ofBytes(std::vector<uint8_t>(16, 7))},
            {"iv", RawParam::ofBytes(std::vector<uint8_t>(16, 0))},
            {"padding", RawParam::ofString("none")}};
}

StoreConfig unitStore(uint64_t budget, size_t chunk, const std::string& spillRoot) {
    StoreConfig c;
    c.memoryBudget = budget;
    c.chunkSize = chunk;
    c.spillRoot = spillRoot;
    c.spillLimit = 1ull << 30;
    return c;
}

constexpr size_t kSideChunk = 4096;
constexpr ErrorId kBadHeader{"testHeader", false};

struct TestLinkedSide : ChunkSource {
    uint64_t size() const override { return 3 * kSideChunk; }
    bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override {
        ++reads;
        if (reads == changeOnRead) changed = true;
        if (cancelOnRead) cancelOnRead();
        std::fill_n(dst, n, 0);
        if (offset == kSideChunk && (invalid || (changed && corruptOnChange))) dst[0] = 1;
        return true;
    }
    bool stillReadable() const override {
        ++checks;
        return !changed;
    }
    std::string_view inputNode() const override { return "file"; }
    mutable size_t reads = 0, checks = 0;
    mutable bool changed = false;
    bool invalid = false;
    bool corruptOnChange = true;
    size_t changeOnRead = 0;
    std::function<void()> cancelOnRead;
};

class ReadLinkedSide : public WholeOp {
public:
    void run(OpContext& ctx) override {
        uint8_t byte;
        readWindow(ctx, 0, 1, &byte);
        ctx.out(0).write(&byte, 1);
    }
    int64_t windowSize(OpContext&) override { return 1; }
    bool readWindow(OpContext& ctx, uint64_t, size_t, uint8_t* dst) override {
        uint8_t byte = 0;
        for (size_t offset = 0; offset < ctx.input(1).size(); offset += kSideChunk) {
            ctx.input(1).read(offset, 1, &byte);
            if (byte != 0) throw InputError(kBadHeader);
        }
        *dst = byte;
        return true;
    }
};

OpSpec readLinkedSideSpec() {
    auto spec = *findOp("bytes.join.concat");
    spec.make = []() -> std::unique_ptr<Op> { return std::make_unique<ReadLinkedSide>(); };
    return spec;
}

// Says whether a run before it on the same first input left something
class KeepsValue : public WholeOp {
public:
    void run(OpContext& ctx) override {
        Rope left;
        uint8_t byte = 0;
        ctx.input(0).read(0, 1, &byte);
        const uint8_t found = ctx.kept && ctx.kept->get("left", left);
        ctx.out(0).write(&found, 1);
        if (ctx.kept) ctx.kept->put("left", ctx.input(0).rope());
    }
};

class FailLinkedOutput : public WholeOp {
public:
    void run(OpContext& ctx) override {
        uint8_t byte = 0;
        ctx.input(1).read(0, 1, &byte);
        ctx.failOutput(0, InputError(kBadHeader));
    }
};

// A host's file that it lets go of at one read, and gives back as soon as that read is refused
struct TestReopenedSource : ChunkSource {
    uint64_t size() const override { return 3 * kSideChunk; }
    bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override {
        const bool here = failAt >= offset && failAt < offset + n;
        if (here && damaged) return ++refused, false;
        if (here && !refused) {
            if (onRefusal) onRefusal();
            ++refused;
            return refuseClosed();
        }
        std::fill_n(dst, n, uint8_t('a'));
        return true;
    }
    uint64_t failAt = UINT64_MAX;
    bool damaged = false;
    mutable std::atomic<int> refused{0};
    std::function<void()> onRefusal;
};

// Gives its input less a byte, and reads a chunk of the other one, the next at each pass of three
// bytes; an empty input is its own error
class EatByte : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const uint64_t n = ctx.input(0).size();
        if (!n) throw InputError(kBadHeader);
        uint8_t byte = 0;
        ctx.input(1).read((3 - n) * kSideChunk, 1, &byte);
        std::vector<uint8_t> out(static_cast<size_t>(n - 1), byte);
        ctx.out(0).write(out.data(), out.size());
    }
};

// An edit after each number of slices: what is asked, before it or after, has the value of the
// graph as it is now, and nothing goes on waiting. The values are worked out by hand.
void editBetweenSlices(Tally& t, const std::string& spillRoot, bool repeats) {
    const std::string repeat = R"(,"repeat":{"until":"count","max":3,"text":false}})";
    const std::string xored =
        R"({"type":"op","op":"bits.logic.xor","opVersion":1,"params":{"key":{"hex":"01"}})" +
        repeat;
    const std::string instance = R"({"type":"chain","chain":"k")" + repeat;
    const std::string inverted = R"({"type":"op","op":"bits.logic.not","opVersion":1})";
    const std::string chains =
        R"({"k":{"nodes":{"i":{"type":"chainInput","port":"i1","valueType":"bytes"},
            "x":{"type":"op","op":"bits.logic.xor","opVersion":1,"params":{"key":{"hex":"01"}}},
            "n":{"type":"op","op":"bytes.order.reverse","opVersion":1}},
            "wires":[{"from":"i.out","to":"x.in"},{"from":"x.out","to":"n.in"}],
            "outputs":[{"port":"o1","from":"n.out","valueType":"bytes"},
                       {"port":"o2","from":"x.out","valueType":"bytes"}],
            "pair":{"from":"i1","to":"o1"}}})";
    auto graph = [&](const std::string& nodes, const std::string& wires) {
        return json::parse(R"({"chains":)" + chains +
                           R"(,"nodes":{"t":{"type":"input","value":{"text":"hello"}},
                               "u":{"type":"input","value":{"text":"other"}},)" +
                           nodes + R"(},"wires":[)" + wires + "]}");
    };
    // Two equal repeating nodes, on the same input: the first is planned from, and edited
    const json ops = graph(R"("a":)" + xored + R"(,"b":)" + xored,
                           R"({"from":"t.out","to":"a.in"},{"from":"t.out","to":"b.in"})");
    const json instances = graph(R"("a":)" + instance + R"(,"b":)" + instance,
                                 R"({"from":"t.out","to":"a.i1"},{"from":"t.out","to":"b.i1"})");
    // c gives t again, by a run fused with x's, whose key r makes: t again, as c
    const json fused = graph(R"("n":)" + inverted + R"(,"c":)" + inverted +
                                 R"(,"r":{"type":"op","op":"bits.logic.not","opVersion":1,
                "repeat":{"until":"count","max":2,"text":false}},
                "x":{"type":"op","op":"bits.logic.xor","opVersion":1})",
                             R"({"from":"t.out","to":"n.in"},{"from":"n.out","to":"c.in"},
           {"from":"t.out","to":"r.in"},{"from":"c.out","to":"x.in"},
           {"from":"r.out","to":"x.key"})");
    struct Ask {
        const char *node, *port, *value;
    };
    struct Case {
        const char* name;
        const json& graph;
        std::vector<std::pair<const char*, const char*>> before;
        const char* edits;
        std::vector<Ask> after;
    };
    const std::vector<Case> cases{
        {"the first of two removed",
         ops,
         {{"a", "out"}, {"b", "out"}},
         R"([{"removeNode":"a"}])",
         {{"b", "out", "idmmn"}}},
        {"the first's wire removed",
         ops,
         {{"a", "out"}},
         R"([{"disconnect":{"to":"a.in"}}])",
         {{"b", "out", "idmmn"}}},
        {"the first wired elsewhere",
         ops,
         {{"a", "out"}, {"b", "out"}},
         R"([{"disconnect":{"to":"a.in"}},{"connect":{"from":"u.out","to":"a.in"}}])",
         {{"b", "out", "idmmn"}, {"a", "out", "nuids"}}},
        {"the first's key changed",
         ops,
         {{"a", "out"}, {"b", "out"}},
         R"([{"setParam":{"node":"a","param":"key","value":{"hex":"02"}}}])",
         {{"b", "out", "idmmn"}, {"a", "out", "jgnnm"}}},
        {"the first chain removed",
         instances,
         {{"a", "o1"}, {"b", "o2"}},
         R"([{"removeNode":"a"}])",
         {{"b", "o1", "nmmdi"}, {"b", "o2", "idmmn"}}},
        {"the first chain wired elsewhere",
         instances,
         {{"a", "o2"}, {"b", "o2"}},
         R"([{"disconnect":{"to":"a.i1"}},{"connect":{"from":"u.out","to":"a.i1"}}])",
         {{"b", "o2", "idmmn"}, {"a", "o1", "sdiun"}}},
        {"a fused run's last node cut from what it waits for",
         fused,
         {{"x", "out"}, {"r", "out"}},
         R"([{"disconnect":{"to":"x.key"}}])",
         {{"r", "out", "hello"}, {"c", "out", "hello"}}},
        {"a fused run's last node removed",
         fused,
         {{"x", "out"}},
         R"([{"removeNode":"x"}])",
         {{"r", "out", "hello"}, {"c", "out", "hello"}}},
    };
    for (const Case& c : cases) {
        if ((&c.graph != &fused) != repeats) continue;
        for (size_t piece : {size_t{0}, size_t{1}}) {
            for (int slices = 0; slices < 24; ++slices) {
                Store store(unitStore(64u << 20, 1u << 20, spillRoot));
                SlicedExecutor exec(1, piece);
                Evaluator ev(store, exec);
                ev.load(readGraph(store, c.graph));
                std::vector<TicketPtr> kept;
                auto ask = [&](const char* node, const char* port) {
                    Request rq;
                    rq.node = node;
                    rq.port = port;
                    return ev.request(rq);
                };
                for (auto& [node, port] : c.before) kept.push_back(ask(node, port));
                for (int k = 0; k < slices; ++k) exec.pump(1);
                std::vector<Edit> edits;
                for (auto& e : json::parse(c.edits)) edits.push_back(readEdit(store, e));
                ev.edit(edits);
                std::vector<TicketPtr> asked;
                for (auto& a : c.after) asked.push_back(ask(a.node, a.port));
                while (exec.pump(100)) {
                }
                const std::string label = std::string(c.name) + ", after " +
                                          std::to_string(slices) + " slices of " +
                                          (piece ? "a byte" : "a chunk") + ": ";
                for (auto& tk : kept) t.check(tk->done(), label + "what was asked before");
                for (size_t k = 0; k < asked.size(); ++k) {
                    auto& tk = asked[k];
                    const bool value = tk->outcome() == Ticket::Outcome::Value;
                    const std::string got = value ? textOf(tk->window()) : "no value";
                    t.check(got == c.after[k].value,
                            label + c.after[k].node + "." + c.after[k].port + " gives " + got);
                }
            }
        }
    }
}

} // namespace

void runEvaluatorUnitTests(Tally& t, const std::string& spillRoot, const TestItem& item) {
    // Waiting on another node, progress in bytes, and a pump that stops at its chunk budget
    item("evaluator/dependencies", [&] {
        Store store(unitStore(64u << 20, 1u << 20, spillRoot));
        SlicedExecutor exec(4);
        {
            Evaluator ev(store, exec);
            Graph g;
            addInput(g, "in", lazyInput(store, "base64", 32u << 20, 1));
            addOp(g, "b64", "encode.base64.decode");
            addOp(g, "rev", "bytes.order.reverse");
            g.connect({{"in", "out"}, {"b64", "in"}});
            g.connect({{"b64", "out"}, {"rev", "in"}});
            ev.load(g);
            Request rq;
            rq.node = "rev";
            TicketPtr tk = ev.request(rq);
            size_t used = exec.pump(9);
            t.check(used > 0 && used <= 9,
                    "a pump returns after its chunk budget (" + std::to_string(used) + " of 9)");
            NodeStatus r = ev.status("rev"), b = ev.status("b64");
            t.check(r.state == NodeState::Waiting && r.waitingOn == "b64",
                    std::string("a whole op waits on its input's node: ") + nodeStateName(r.state) +
                        " on '" + r.waitingOn + "'");
            t.check(b.state == NodeState::Running,
                    std::string("its input's node is running: ") + nodeStateName(b.state));
            t.check(b.done > 0 && b.done < b.total && b.total == (32u << 20),
                    "progress in bytes of the total: " + std::to_string(b.done) + " of " +
                        std::to_string(b.total));
            tk->cancel();
            t.check(ev.status("b64").state == NodeState::Cancelled,
                    std::string("a cancel ends the work no other request needs: b64 is ") +
                        nodeStateName(ev.status("b64").state));
            t.check(exec.pump(100) == 0, "nothing is left to run after the cancel");
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

    item("evaluator/whole-source-cache", [&] {
        constexpr uint32_t stride = 4u << 20;
        constexpr uint32_t directory = 5 * stride;
        constexpr uint32_t entries = 100;
        constexpr uint32_t end = directory + entries * 47;
        struct CountingSource : ChunkSource {
            std::vector<uint8_t> bytes;
            mutable size_t reads = 0;
            mutable size_t checks = 0;
            bool changed = false;
            std::function<void(size_t)> onRead;
            uint64_t size() const override { return bytes.size(); }
            bool readAt(uint64_t offset, uint8_t* dst, size_t length) const override {
                ++reads;
                if (onRead) onRead(reads);
                std::copy_n(bytes.data() + offset, length, dst);
                return true;
            }
            bool stillReadable() const override {
                ++checks;
                return !changed;
            }
        };
        auto source = std::make_shared<CountingSource>();
        source->bytes.resize(end + 22);
        auto put = [&](uint32_t at, uint32_t value, uint32_t width) {
            for (uint32_t i = 0; i < width; ++i)
                source->bytes[at + i] = static_cast<uint8_t>(value >> (i * 8));
        };
        // One central directory, with successive entries pointing to local headers in five
        // increasingly distant regions in round-robin order. All six working chunks fit.
        for (uint32_t i = 0; i < entries; ++i) {
            const uint32_t local = (i % 5) * stride + (i / 5) * 31;
            const uint32_t central = directory + i * 47;
            put(local, 0x04034b50, 4);
            put(local + 26, 1, 2);
            put(local + 30, 'a', 1);
            put(central, 0x02014b50, 4);
            put(central + 28, 1, 2);
            put(central + 42, local, 4);
            put(central + 46, 'a', 1);
        }
        put(end, 0x06054b50, 4);
        put(end + 8, entries, 2);
        put(end + 10, entries, 2);
        put(end + 12, end - directory, 4);
        put(end + 16, directory, 4);

        auto run = [&](const std::string& mode) {
            Store store(unitStore(16u << 20, 1u << 20, spillRoot));
            SlicedExecutor exec(1);
            Evaluator ev(store, exec);
            std::shared_ptr<const ChunkSource> backing = source;
            if (mode == "patched change")
                backing = std::make_shared<PatchedSource>(source, Patch{{11, 1, {0}}});
            const auto original = InputValue::source(store, backing, mode);
            auto input = original;
            const bool grouped = mode == "group";
            // Lists of records are refused by the normal graph rules. For the direct lift,
            // expose the same operation's record bytes as opaque byte items in this fixture.
            auto liftedFormat = *findOp("parse.format.read");
            for (auto& port : liftedFormat.outputs) {
                if (port.type == ValueType::Record) port.type = ValueType::Bytes;
            }
            if (mode == "lift" || grouped) {
                ChunkSink sink(store);
                sink.appendShared(original->rope);
                list::Builder list(store, sink, ValueType::Bytes, list::kSource);
                list.add(0, original->rope.size());
                list.finish();
                input = InputValue::ofRope(sink.finish(), VType::listOf(ValueType::Bytes));
            }
            Graph graph;
            if (grouped) {
                graph = readGraph(store, json::parse(R"({
                    "nodes":{"in":{"type":"input","value":{"hex":""}},
                             "read":{"type":"chain","chain":"zip"}},
                    "wires":[{"from":"in.out","to":"read.file"}],
                    "chains":{"zip":{
                        "nodes":{"source":{"type":"chainInput","port":"file","valueType":"bytes"},
                                 "parse":{"type":"op","op":"parse.format.read","params":{"format":"zip"}}},
                        "wires":[{"from":"source.out","to":"parse.in"}],
                        "outputs":[{"port":"name","from":"parse.formatName","valueType":"text"}]
                    }}
                })"));
                Edit edit;
                edit.kind = Edit::Kind::SetInput;
                edit.nodeId = "in";
                edit.input = input;
                graph = graph.applied(edit);
            } else {
                addInput(graph, "in", input);
                if (mode == "streaming change")
                    addOp(graph, "read", "hash.sha2.digest");
                else if (mode == "window")
                    addOp(graph, "read", "compress.archive.extract",
                          {{"entry", RawParam::ofString("a")},
                           {"format", RawParam::ofString("zip")}});
                else
                    addOp(graph, "read", "parse.format.read",
                          {{"format", RawParam::ofString("zip")}});
                if (mode == "lift") const_cast<Node*>(graph.node("read"))->spec = &liftedFormat;
                graph.connect({{"in", "out"}, {"read", "in"}});
            }
            ev.load(graph);
            Request request;
            request.node = "read";
            request.port = mode == "streaming change" || mode == "window" ? "out" : "fields";
            if (grouped) request.port = "name";
            request.length = 64;
            auto ticket = ev.request(request);
            source->reads = 0;
            source->checks = 0;
            source->changed = false;
            source->onRead = [&](size_t reads) {
                if (mode == "cancel" && reads == 3) ticket->cancel();
                if (mode.find("change") != std::string::npos && reads == 6) source->changed = true;
            };
            while (!ticket->done() && exec.pump(1)) {
            }
            source->onRead = {};
            for (size_t i = 0; i < original->rope.pieceCount(); ++i)
                t.check(!original->rope.piece(i).chunk->resident(),
                        "the " + mode + " run releases its source chunks");
            if (mode.find("change") != std::string::npos)
                t.check(ticket->status().errorKey == "engine.errors.ioError",
                        mode + " reports a source read error");
            return ticket->outcome();
        };
        t.check(run("scattered ZIP reads") == Ticket::Outcome::Value,
                "the scattered ZIP read completes");
        t.check(source->reads <= 10, "six hot chunks need at most ten source reads, got " +
                                         std::to_string(source->reads));
        t.check(source->checks == 1, "a whole step checks one source once");
        t.check(run("change") == Ticket::Outcome::Error,
                "a source that changes after its chunks were read fails the step");
        t.check(run("cancel") == Ticket::Outcome::Cancelled,
                "cancelling during a source read stops the run");
        t.check(run("patched change") == Ticket::Outcome::Error,
                "the patched input reports a change before publishing");
        t.check(run("streaming change") == Ticket::Outcome::Error,
                "the streaming op checks the input before publishing its digest");
        t.check(source->checks == 1, "the streaming head checks its source once");
        for (const char* path : {"lift", "group"}) {
            t.check(run(path) == Ticket::Outcome::Value, std::string(path) + " publishes a list");
            t.check(source->reads <= 30, std::string(path) + " needed " +
                                             std::to_string(source->reads) + " source reads");
            std::printf("whole-source-cache %s: %zu source reads\n", path, source->reads);
        }
        t.check(run("window") == Ticket::Outcome::Value, "a stored ZIP entry is seekable");
        t.check(source->reads <= 20,
                "the ZIP window needed " + std::to_string(source->reads) + " source reads");
        std::printf("whole-source-cache ZIP window: %zu source reads\n", source->reads);

        SessionConfig config;
        config.store = unitStore(16u << 20, 1u << 20, spillRoot);
        config.sliced = true;
        Session session(config);
        source->reads = 0;
        source->changed = false;
        source->onRead = [&](size_t reads) {
            if (reads == 6) source->changed = true;
        };
        session.addFile("zip", source, "snapshot");
        session.command(json::parse(R"({"cmd":"load","graph":{
            "nodes":{"file":{"type":"input","value":{"file":"zip",
                                "patch":[{"at":11,"delete":1,"hex":"00"}]}},
                     "read":{"type":"op","op":"parse.format.read","params":{"format":"zip"}}},
            "wires":[{"from":"file.out","to":"read.in"}]
        }})"));
        Request rq;
        rq.node = "read";
        rq.port = "fields";
        rq.length = 64;
        session.request(1, rq, 0);
        while (session.pendingCount() && session.pump(1)) {
        }
        source->onRead = {};
        const auto done = session.takeCompletions();
        t.check(done.size() == 1 && done.front().outcome == Ticket::Outcome::Error &&
                    done.front().status.errorKey == "engine.errors.ioError" &&
                    done.front().status.errorNode == "file",
                "the session attributes a patched snapshot failure to its File node");
    });

    item("evaluator/linked-side-across-lift-items", [&] {
        constexpr size_t items = 1000;
        Store store(unitStore(16u << 20, kSideChunk, spillRoot));
        SlicedExecutor exec(1);
        Evaluator ev(store, exec);
        const auto source = std::make_shared<TestLinkedSide>();
        const auto side = InputValue::source(store, source, "linked-side");
        ChunkSink sink(store);
        list::Builder list(store, sink, ValueType::Bytes);
        for (size_t i = 0; i < items; ++i) {
            const uint8_t bytes[] = {static_cast<uint8_t>(i), static_cast<uint8_t>(i >> 8)};
            const uint64_t at = sink.written();
            sink.write(bytes, sizeof(bytes));
            list.add(at, sizeof(bytes));
        }
        list.finish();
        auto spec = readLinkedSideSpec();
        Graph graph;
        addInput(graph, "items",
                 InputValue::ofRope(sink.finish(), VType::listOf(ValueType::Bytes)));
        addInput(graph, "file", side);
        addOp(graph, "read", spec.id.c_str());
        const_cast<Node*>(graph.node("read"))->spec = &spec;
        graph.connect({{"items", "out"}, {"read", "a"}});
        graph.connect({{"file", "out"}, {"read", "b"}});
        ev.load(graph);
        Request rq;
        rq.node = "read";
        const auto ticket = ev.request(rq);
        while (!ticket->done() && exec.pump(1)) {
        }
        t.check(ticket->outcome() == Ticket::Outcome::Value &&
                    list::Reader(ticket->window()).count() == items,
                "all 1,000 whole-op items complete");
        std::printf("1,000 whole-op lift items: %zu source reads, %zu snapshot checks\n",
                    source->reads, source->checks);
        t.check(source->reads <= 6, "three hot chunks need at most six source reads");
        t.check(source->checks == 1, "the lift checks its side source once at the end");
    });

    item("evaluator/kept-values", [&] {
        auto spec = *findOp("bytes.join.concat");
        spec.make = []() -> std::unique_ptr<Op> { return std::make_unique<KeepsValue>(); };
        Store store(unitStore(16u << 20, kSideChunk, spillRoot));
        {
            SlicedExecutor exec(1);
            Evaluator ev(store, exec);
            // Whether a run with these inputs found what one before it left
            auto found = [&](uint8_t a, uint8_t b) {
                Graph graph;
                addInput(graph, "a", InputValue::bytes(store, &a, 1, ValueType::Bytes));
                addInput(graph, "b", InputValue::bytes(store, &b, 1, ValueType::Bytes));
                addOp(graph, "keeps", spec.id.c_str());
                const_cast<Node*>(graph.node("keeps"))->spec = &spec;
                graph.connect({{"a", "out"}, {"keeps", "a"}});
                graph.connect({{"b", "out"}, {"keeps", "b"}});
                ev.load(graph);
                Request rq;
                rq.node = "keeps";
                rq.length = 1;
                const auto ticket = ev.request(rq);
                while (!ticket->done() && exec.pump(1)) {
                }
                uint8_t got = 0;
                if (ticket->outcome() != Ticket::Outcome::Value ||
                    ticket->window().read(0, 1, &got) != 1)
                    return -1;
                return int{got};
            };
            t.check(found(1, 1) == 0, "a whole op's first run finds nothing kept");
            t.check(found(1, 2) == 1, "one with another second input finds what it left");
            t.check(found(2, 2) == 0, "one on another main input doesn't");
        }
        {
            // A run whose file was another for a while: what it left is that one's
            SlicedExecutor exec(1);
            Evaluator ev(store, exec);
            auto source = std::make_shared<TestLinkedSide>();
            auto run = [&](uint8_t b) {
                Graph graph;
                addInput(graph, "a", InputValue::source(store, source, "linked-side"));
                addInput(graph, "b", InputValue::bytes(store, &b, 1, ValueType::Bytes));
                addOp(graph, "keeps", spec.id.c_str());
                const_cast<Node*>(graph.node("keeps"))->spec = &spec;
                graph.connect({{"a", "out"}, {"keeps", "a"}});
                graph.connect({{"b", "out"}, {"keeps", "b"}});
                ev.load(graph);
                Request rq;
                rq.node = "keeps";
                rq.length = 1;
                const auto ticket = ev.request(rq);
                while (!ticket->done() && exec.pump(1)) {
                }
                uint8_t got = 0;
                if (ticket->outcome() != Ticket::Outcome::Value ||
                    ticket->window().read(0, 1, &got) != 1)
                    return -1;
                return int{got};
            };
            source->changed = true;
            t.check(run(1) == -1, "a run whose file changed fails");
            source->changed = false;
            t.check(run(2) == 0, "and leaves nothing for the next one on the file as it was");
            t.check(run(3) == 1, "one that ended well does");
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

    item("evaluator/linked-source-error-precedence", [&] {
        const auto spec = readLinkedSideSpec();
        for (bool window : {false, true}) {
            for (bool changed : {false, true}) {
                Store store(unitStore(16u << 20, kSideChunk, spillRoot));
                SlicedExecutor exec(1);
                Evaluator ev(store, exec);
                auto source = std::make_shared<TestLinkedSide>();
                source->changeOnRead = changed ? 2 : 0;
                source->invalid = !changed;
                Graph graph;
                const uint8_t byte = 0;
                addInput(graph, "in", InputValue::bytes(store, &byte, 1, ValueType::Bytes));
                addInput(graph, "file", InputValue::source(store, source, "linked-side"));
                addOp(graph, "read", spec.id.c_str());
                const_cast<Node*>(graph.node("read"))->spec = &spec;
                graph.connect({{"in", "out"}, {"read", "a"}});
                graph.connect({{"file", "out"}, {"read", "b"}});
                ev.load(graph);
                Request rq;
                rq.node = "read";
                if (window) rq.length = 1;
                const auto ticket = ev.request(rq);
                while (!ticket->done() && exec.pump(1)) {
                }
                const auto& status = ticket->status();
                t.check(!window || ev.counters("read").seeks == 1, "the evaluator runs a window");
                const auto label = std::string(window ? "window" : "step") +
                                   (changed ? " changed: " : " unchanged: ");
                t.check(ticket->outcome() == Ticket::Outcome::Error &&
                            status.errorKey == (changed ? "engine.errors.ioError"
                                                        : spec.id + ".errors.testHeader") &&
                            status.errorNode == (changed ? "file" : "read"),
                        label + status.errorKey + " from " + status.errorNode);
            }
        }
        for (uint64_t stepBytes : {0, 1}) {
            for (bool cancel : {false, true}) {
                Store store(unitStore(16u << 20, kSideChunk, spillRoot));
                CancelToken token;
                auto source = std::make_shared<TestLinkedSide>();
                source->changeOnRead = 2;
                source->corruptOnChange = !cancel;
                if (cancel)
                    source->cancelOnRead = [&] {
                        if (source->changed) token.cancel();
                    };
                const uint8_t byte = 0;
                const RunInputs inputs{
                    {"a", InputValue::bytes(store, &byte, 1, ValueType::Bytes)->rope},
                    {"b", InputValue::source(store, source, "linked-side")->rope},
                };
                RunOptions options;
                options.cancel = &token;
                options.stepBytes = stepBytes;
                std::string key, node;
                try {
                    runOp(store, spec, {}, inputs, options);
                } catch (const OpError& error) {
                    key = error.key(spec.id);
                    node = sourceErrorNode(error, "");
                }
                t.check(cancel ? key == "engine.errors.cancelled" && source->checks == 0
                               : key == "engine.errors.ioError" && node == "file",
                        std::string(stepBytes ? "direct stepped" : "direct whole") +
                            (cancel ? " cancelled run: " : " changed run: ") + key);
            }
        }
    });

    // A read refused because the host had let go of the source, in each place that reads one. It is
    // no fact about the value: the request that waits is told, and the next one gets the value; nor
    // is what a cancelled run reads. A damaged source is, and isn't read again at each request.
    item("evaluator/reopened-source", [&] {
        auto eat = *findOp("bytes.join.concat");
        eat.make = []() -> std::unique_ptr<Op> { return std::make_unique<EatByte>(); };
        eat.failsOnInput = true;
        struct Case {
            const char* name;
            uint64_t failAt;
            const char* graph;
            bool value = false; // a failure there is a value: the input is absent
            bool pin = false;
        };
        const std::vector<Case> cases{
            {"a whole op", kSideChunk, R"({"nodes":{"file":{"type":"input","value":{"hex":""}},
                "read":{"type":"op","op":"bytes.order.reverse"}},
                "wires":[{"from":"file.out","to":"read.in"}]})"},
            {"a streaming op", kSideChunk, R"({"nodes":{"file":{"type":"input","value":{"hex":""}},
                "read":{"type":"op","op":"bits.logic.not"}},
                "wires":[{"from":"file.out","to":"read.in"}]})"},
            {"what reads the op", kSideChunk, R"({"nodes":{
                "file":{"type":"input","value":{"hex":""}},
                "rev":{"type":"op","op":"bytes.order.reverse"},
                "read":{"type":"op","op":"bytes.order.reverse"}},
                "wires":[{"from":"file.out","to":"rev.in"},{"from":"rev.out","to":"read.in"}]})"},
            {"an op per item", 0, R"({"nodes":{"file":{"type":"input","value":{"hex":""}},
                "items":{"type":"input","value":{"list":{"type":"bytes",
                         "items":[{"hex":"000000"},{"hex":"0000"}]}}},
                "read":{"type":"op","op":"bytes.join.concat"}},
                "wires":[{"from":"items.out","to":"read.a"},{"from":"file.out","to":"read.b"}]})"},
            {"Repeat until it fails", kSideChunk, R"({"nodes":{
                "file":{"type":"input","value":{"hex":""}},
                "in":{"type":"input","value":{"hex":"000000"}},
                "read":{"type":"op","op":"bytes.join.concat","repeat":{"until":"fails"}}},
                "wires":[{"from":"in.out","to":"read.a"},{"from":"file.out","to":"read.b"}]})"},
            {"Repeat's text rule", kSideChunk, R"({"nodes":{
                "file":{"type":"input","value":{"hex":""}},
                "read":{"type":"op","op":"bytes.range.slice","params":{"start":4096},
                        "repeat":{"until":"count","max":2,"text":true}}},
                "wires":[{"from":"file.out","to":"read.in"}]})"},
            {"a value that reads its source", kSideChunk, R"({"nodes":{
                "file":{"type":"input","value":{"hex":""}},
                "part":{"type":"op","op":"bytes.range.slice","params":{"start":4096}},
                "read":{"type":"op","op":"bytes.order.reverse"}},
                "wires":[{"from":"file.out","to":"part.in"},{"from":"part.out","to":"read.in"}]})"},
            {"a pinned window that reads its source", kSideChunk, R"({"nodes":{
                "file":{"type":"input","value":{"hex":""}},
                "read":{"type":"op","op":"bytes.range.slice","params":{"start":4096}}},
                "wires":[{"from":"file.out","to":"read.in"}]})",
             false, true},
            {"an input that may be absent", kSideChunk, R"({"nodes":{
                "file":{"type":"input","value":{"hex":""}},
                "rev":{"type":"op","op":"bytes.order.reverse"},
                "row":{"type":"op","op":"bytes.test.equal"},
                "read":{"type":"op","op":"math.logic.checks","params":{"rows":1}}},
                "wires":[{"from":"rev.out","to":"row.a"},{"from":"rev.out","to":"row.b"},
                         {"from":"file.out","to":"rev.in"},{"from":"row.out","to":"read.row1"}]})",
             true},
            {"a chain per item", 0, R"({"nodes":{"file":{"type":"input","value":{"hex":""}},
                "items":{"type":"input","value":{"list":{"type":"bytes",
                         "items":[{"hex":"000000"},{"hex":"0000"}]}}},
                "read":{"type":"chain","chain":"c"}},
                "wires":[{"from":"items.out","to":"read.one"},{"from":"file.out","to":"read.side"}],
                "chains":{"c":{"nodes":{
                    "one":{"type":"chainInput","port":"one","valueType":"bytes"},
                    "side":{"type":"chainInput","port":"side","valueType":"bytes"},
                    "eat":{"type":"op","op":"bytes.join.concat"}},
                    "wires":[{"from":"one.out","to":"eat.a"},{"from":"side.out","to":"eat.b"}],
                    "outputs":[{"port":"out","from":"eat.out","valueType":"bytes"}]}}})"},
            {"Repeat until it fails in a chain per item", kSideChunk, R"({"nodes":{
                "file":{"type":"input","value":{"hex":""}},
                "items":{"type":"input","value":{"list":{"type":"bytes",
                         "items":[{"hex":"000000"}]}}},
                "read":{"type":"chain","chain":"c"}},
                "wires":[{"from":"items.out","to":"read.one"},{"from":"file.out","to":"read.side"}],
                "chains":{"c":{"nodes":{
                    "one":{"type":"chainInput","port":"one","valueType":"bytes"},
                    "side":{"type":"chainInput","port":"side","valueType":"bytes"},
                    "eat":{"type":"op","op":"bytes.join.concat","repeat":{"until":"fails"}}},
                    "wires":[{"from":"one.out","to":"eat.a"},{"from":"side.out","to":"eat.b"}],
                    "outputs":[{"port":"out","from":"eat.out","valueType":"bytes"}]}}})"},
            {"an input that may be absent in a chain per item", kSideChunk, R"({"nodes":{
                "file":{"type":"input","value":{"hex":""}},
                "items":{"type":"input","value":{"list":{"type":"bytes",
                         "items":[{"hex":"000000"}]}}},
                "read":{"type":"chain","chain":"c"}},
                "wires":[{"from":"items.out","to":"read.one"},{"from":"file.out","to":"read.side"}],
                "chains":{"c":{"nodes":{
                    "one":{"type":"chainInput","port":"one","valueType":"bytes"},
                    "side":{"type":"chainInput","port":"side","valueType":"bytes"},
                    "rev":{"type":"op","op":"bytes.order.reverse"},
                    "row":{"type":"op","op":"bytes.test.equal"},
                    "first":{"type":"op","op":"bytes.test.equal"},
                    "all":{"type":"op","op":"math.logic.checks","params":{"rows":2}}},
                    "wires":[{"from":"side.out","to":"rev.in"},{"from":"rev.out","to":"row.a"},
                             {"from":"rev.out","to":"row.b"},{"from":"one.out","to":"first.a"},
                             {"from":"one.out","to":"first.b"},{"from":"row.out","to":"all.row1"},
                             {"from":"first.out","to":"all.row2"}],
                    "outputs":[{"port":"out","from":"all.passed","valueType":"bool"}]}}})",
             true},
        };
        enum class How { Open, Closed, Cancelled, CancelledAskedAgain, Damaged };
        for (const Case& c : cases) {
            std::string whole; // the value with nothing in the way
            for (How how :
                 {How::Open, How::Closed, How::Cancelled, How::CancelledAskedAgain, How::Damaged}) {
                Store store(unitStore(16u << 20, kSideChunk, spillRoot));
                SlicedExecutor exec(1);
                auto source = std::make_shared<TestReopenedSource>();
                Evaluator ev(store, exec);
                Graph graph = readGraph(store, json::parse(c.graph));
                Edit edit;
                edit.kind = Edit::Kind::SetInput;
                edit.nodeId = "file";
                edit.input = InputValue::source(store, source, "reopened", ValueType::Bytes);
                graph = graph.applied(edit);
                auto testOp = [&](const std::map<NodeId, Node>& nodes) {
                    for (const auto& [id, n] : nodes) {
                        if (n.op == eat.id) const_cast<Node&>(n).spec = &eat;
                    }
                };
                testOp(graph.nodes());
                for (const auto& [id, def] : graph.chains()) testOp(def->nodes);
                ev.load(graph);
                Request rq;
                rq.node = "read";
                rq.pin = c.pin;
                // Its value's bytes, or why there's none
                auto answer = [&](const TicketPtr& ticket) -> std::string {
                    while (!ticket->done() && exec.pump(1)) {
                    }
                    if (!ticket->done()) return "(no answer)";
                    if (ticket->outcome() == Ticket::Outcome::Cancelled) return "(cancelled)";
                    if (ticket->outcome() != Ticket::Outcome::Value)
                        return ticket->status().errorKey;
                    const Rope& v = ticket->window();
                    std::string got(static_cast<size_t>(v.size()), '\0');
                    if (!got.empty()) v.read(0, got.size(), reinterpret_cast<uint8_t*>(got.data()));
                    return "=" + got;
                };
                const std::string name = std::string("reopened source, ") + c.name;
                const std::string ioError = "engine.errors.ioError";
                if (how == How::Open) {
                    whole = answer(ev.request(rq));
                    t.check(whole.front() == '=', name + ": a value (" + whole + ")");
                    continue;
                }
                source->failAt = c.failAt;
                source->damaged = how == How::Damaged;
                TicketPtr first, during;
                const bool cancelled = how == How::Cancelled || how == How::CancelledAskedAgain;
                if (cancelled) {
                    source->onRefusal = [&] {
                        first->cancel();
                        if (how == How::CancelledAskedAgain) during = ev.request(rq);
                    };
                }
                first = ev.request(rq);
                const std::string got = answer(first);
                while (exec.pump(1)) {
                }
                t.check(source->refused == 1, name + ": its read is refused once");
                if (how == How::Closed) {
                    t.check(got == ioError, name + ", closed: the one waiting is told: " + got);
                } else if (cancelled) {
                    t.check(!during || answer(during) == whole,
                            name + ", cancelled: a request during the read gets the value");
                } else if (!c.value) {
                    t.check(got == ioError, name + ", damaged: the error: " + got);
                }
                const std::string again = answer(ev.request(rq));
                if (how != How::Damaged) {
                    t.check(again == whole, name +
                                                (how == How::Closed ? ", closed" : ", cancelled") +
                                                ": asked again, the value: " + again.substr(0, 60));
                } else {
                    t.check(again == got && source->refused == 1,
                            name + ", damaged: kept, and not read again");
                }
            }
        }
    });

    item("evaluator/linked-source-output-failure", [&] {
        for (bool changed : {false, true}) {
            Store store(unitStore(16u << 20, kSideChunk, spillRoot));
            SlicedExecutor exec(1);
            Evaluator ev(store, exec);
            auto source = std::make_shared<TestLinkedSide>();
            source->changeOnRead = changed ? 1 : 0;
            auto spec = readLinkedSideSpec();
            spec.make = []() -> std::unique_ptr<Op> {
                return std::make_unique<FailLinkedOutput>();
            };
            const uint8_t value = 0;
            ChunkSink sink(store);
            list::Builder list(store, sink, ValueType::Bytes);
            sink.write(&value, 1);
            list.add(0, 1);
            list.finish();
            Graph graph;
            addInput(graph, "items",
                     InputValue::ofRope(sink.finish(), VType::listOf(ValueType::Bytes)));
            addInput(graph, "file", InputValue::source(store, source, "linked-side"));
            addOp(graph, "read", spec.id.c_str());
            const_cast<Node*>(graph.node("read"))->spec = &spec;
            graph.connect({{"items", "out"}, {"read", "a"}});
            graph.connect({{"file", "out"}, {"read", "b"}});
            ev.load(graph);
            Request rq;
            rq.node = "read";
            const auto ticket = ev.request(rq);
            while (!ticket->done() && exec.pump(1)) {
            }
            const auto& status = ticket->status();
            t.check(ticket->outcome() == Ticket::Outcome::Error &&
                        status.errorKey ==
                            (changed ? "engine.errors.ioError" : spec.id + ".errors.testHeader") &&
                        status.errorNode == (changed ? "file" : "read"),
                    "lift output failure: " + status.errorKey + " from " + status.errorNode);
        }
    });

    item("evaluator/linked-source-group-probe", [&] {
        for (bool changed : {false, true}) {
            SessionConfig cfg;
            cfg.store = unitStore(16u << 20, kSideChunk, spillRoot);
            cfg.sliced = true;
            Session session(cfg);
            auto source = std::make_shared<TestLinkedSide>();
            session.addFile("snapshot", source, "linked-probe");
            session.command(json::parse(R"({"cmd":"load","graph":{
                "chains":{"def":{
                    "nodes":{"i":{"type":"chainInput","port":"file","valueType":"bytes"},
                             "split":{"type":"op","op":"list.split.chunk","params":{"size":4096}},
                             "reverse":{"type":"op","op":"bytes.order.reverse"}},
                    "wires":[{"from":"i.out","to":"split.in"},
                             {"from":"split.out","to":"reverse.in"}],
                    "outputs":[{"port":"out","from":"i.out","valueType":"bytes"}],
                    "pair":{"from":"file","to":"out"}
                }},
                "nodes":{"file":{"type":"input","value":{"file":"snapshot"}},
                         "g":{"type":"chain","chain":"def","repeat":{"until":"count","max":1}}},
                "wires":[{"from":"file.out","to":"g.file"}]
            }})"));
            EvaluatorHooks hooks;
            hooks.groupFinish = [&](const NodeId&, bool probe, bool) {
                if (probe) source->changed = changed;
            };
            session.evaluator().setHooks(std::move(hooks));
            Request rq;
            rq.node = "g/reverse";
            rq.pass = 1;
            rq.length = 64;
            session.request(1, rq, 0);
            while (session.pendingCount() && session.pump(1)) {
            }
            const auto done = session.takeCompletions();
            const auto key = done.empty() ? "" : done.front().status.errorKey;
            t.check(done.size() == 1 && (changed ? done.front().outcome == Ticket::Outcome::Error &&
                                                       key == "engine.errors.ioError" &&
                                                       done.front().status.errorNode == "file"
                                                 : done.front().outcome == Ticket::Outcome::Value),
                    "probe of a nested list step: " + key);
        }
    });

    // A ticket dropped before anything ran: the work planned for it goes too, the upstream job of
    // a fan-out (b64, read by enc and by rev) included, though nothing has been asked of it yet
    item("evaluator/cancel-fanout", [&] {
        Store store(unitStore(64u << 20, 1u << 20, spillRoot));
        SlicedExecutor exec(4);
        {
            Evaluator ev(store, exec);
            Graph g;
            addInput(g, "in", lazyInput(store, "base64", 8u << 20, 6));
            addOp(g, "b64", "encode.base64.decode");
            addOp(g, "enc", "encode.base64.encode");
            addOp(g, "rev", "bytes.order.reverse");
            g.connect({{"in", "out"}, {"b64", "in"}});
            g.connect({{"b64", "out"}, {"enc", "in"}});
            g.connect({{"b64", "out"}, {"rev", "in"}});
            ev.load(g);
            Request rq;
            rq.node = "enc";
            rq.length = 64 * 1024;
            TicketPtr tk = ev.request(rq);
            tk.reset();
            NodeState b = ev.status("b64").state, e = ev.status("enc").state;
            t.check(b != NodeState::Partial && b != NodeState::Running && b != NodeState::Waiting,
                    std::string("a fan-out's upstream job planned but never asked goes with the "
                                "ticket: b64 is ") +
                        nodeStateName(b) + ", enc " + nodeStateName(e));
            size_t ran = exec.pump(100);
            t.check(ran == 0 && ev.counters("b64").runs == 0,
                    "nothing runs after the drop (" + std::to_string(ran) + " slices, b64 runs " +
                        std::to_string(ev.counters("b64").runs) + ")");
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

    // Priorities: the request that comes second, with a higher priority, runs first
    item("evaluator/priorities", [&] {
        Store store(unitStore(64u << 20, 1u << 20, spillRoot));
        SlicedExecutor exec(2);
        {
            Evaluator ev(store, exec);
            Graph g;
            addInput(g, "a", lazyInput(store, "mix", 16u << 20, 2));
            addInput(g, "b", lazyInput(store, "mix", 16u << 20, 3));
            addOp(g, "aesA", "cipher.aes.decrypt", aesParams());
            addOp(g, "aesB", "cipher.aes.decrypt", aesParams());
            g.connect({{"a", "out"}, {"aesA", "in"}});
            g.connect({{"b", "out"}, {"aesB", "in"}});
            ev.load(g);
            Request low, high;
            low.node = "aesA";
            high.node = "aesB";
            high.priority = 5;
            TicketPtr t1 = ev.request(low), t2 = ev.request(high);
            exec.pump(2);
            uint64_t doneA = ev.status("aesA").done, doneB = ev.status("aesB").done;
            t.check(doneB > 0 && doneA == 0,
                    "the higher priority runs first: " + std::to_string(doneB) + " against " +
                        std::to_string(doneA) + " bytes");
            t2->wait(60000);
            t1->wait(60000);
            t.check(
                t1->outcome() == Ticket::Outcome::Value && t2->outcome() == Ticket::Outcome::Value,
                "both end with their values");
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

    // A step that announces a long call: the pump stops before it with its node running, so a host
    // with one thread shows that, and a cancel there costs nothing. A short one isn't announced
    item("evaluator/long-call", [&] {
        Store store(unitStore(64u << 20, 1u << 20, spillRoot));
        SlicedExecutor exec(4);
        for (const char* set : {"sha2v128s", "sha2v128f"}) {
            const bool slow = std::string(set).back() == 's';
            Evaluator ev(store, exec);
            Graph g;
            addInput(g, "in", lazyInput(store, "mix", 100, 5));
            addOp(g, "keys", "pq.slhdsa.keygen",
                  {{"set", RawParam::ofString(set)},
                   {"seed", RawParam::ofBytes(std::vector<uint8_t>(48, 7))}});
            addOp(g, "sign", "pq.slhdsa.sign", {{"set", RawParam::ofString(set)}});
            g.connect({{"in", "out"}, {"sign", "in"}});
            g.connect({{"keys", "privateKey"}, {"sign", "privateKey"}});
            ev.load(g);
            auto pumpToLong = [&](const TicketPtr& tk) {
                while (!tk->done())
                    if (exec.pump(1) == kLongSliceNext) return true;
                return false;
            };
            Request rq;
            rq.node = "sign";
            TicketPtr tk = ev.request(rq);
            const bool said = pumpToLong(tk);
            t.check(said == slow, std::string(set) + ": a long call is " +
                                      (slow ? "announced" : "not announced"));
            if (slow) {
                t.check(ev.status("sign").state == NodeState::Running,
                        std::string("the node runs before its long call: ") +
                            nodeStateName(ev.status("sign").state));
                tk->cancel();
                t.check(exec.pump(100) == 0, "a cancel there leaves nothing to run");
                tk = ev.request(rq);
                t.check(pumpToLong(tk), "asked again, it's announced again");
                t.check(!pumpToLong(tk), "and once");
            }
            t.check(
                tk->outcome() == Ticket::Outcome::Value && tk->valueSize() == (slow ? 7856 : 17088),
                std::string(set) + ": the signature came");
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

    // An edit before the work ran: the ticket is stale, its work cancelled by its token
    item("evaluator/stale-edit", [&] {
        Store store(unitStore(64u << 20, 1u << 20, spillRoot));
        SlicedExecutor exec(4);
        {
            Evaluator ev(store, exec);
            Graph g;
            addInput(g, "a", lazyInput(store, "mix", 8u << 20, 4));
            addOp(g, "aes", "cipher.aes.decrypt", aesParams());
            g.connect({{"a", "out"}, {"aes", "in"}});
            ev.load(g);
            Request rq;
            rq.node = "aes";
            TicketPtr tk = ev.request(rq);
            exec.pump(1);
            Edit e;
            e.kind = Edit::Kind::SetParam;
            e.nodeId = "aes";
            e.param = "padding";
            e.value = RawParam::ofString("pkcs7");
            ev.edit(e);
            t.check(tk->outcome() == Ticket::Outcome::Stale, "an edit makes the old request stale");
            t.check(exec.pump(100) == 0, "the stale work is cancelled");
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

    item("evaluator/edit-equal-repeats", [&] { editBetweenSlices(t, spillRoot, true); });
    item("evaluator/edit-fused-waiting", [&] { editBetweenSlices(t, spillRoot, false); });

    // A window computed alone, its node edited before it ran: it's of a value that is gone
    item("evaluator/edit-before-seek", [&] {
        Store store(unitStore(64u << 20, 64u << 10, spillRoot));
        SlicedExecutor exec(1);
        Evaluator ev(store, exec);
        Graph g;
        addInput(g, "in", lazyInput(store, "counter", 4u << 20, 0));
        addOp(g, "x", "bits.logic.xor", {{"key", RawParam::ofBytes({0x01})}});
        g.connect({{"in", "out"}, {"x", "in"}});
        ev.load(g);
        Request rq;
        rq.node = "x";
        rq.offset = 2u << 20;
        rq.length = 4;
        TicketPtr before = ev.request(rq);
        Edit e;
        e.kind = Edit::Kind::SetParam;
        e.nodeId = "x";
        e.param = "key";
        e.value = RawParam::ofBytes({0x10});
        ev.edit(e);
        TicketPtr after = ev.request(rq);
        while (exec.pump(100)) {
        }
        t.check(ev.totals().seeks > 0, "the window is computed alone");
        t.check(before->outcome() == Ticket::Outcome::Stale,
                "the window of the old value is stale");
        t.check(after->outcome() == Ticket::Outcome::Value &&
                    textOf(after->window()) == "\x10\x11\x12\x13",
                "the window of the new value");
    });

    // An edit after a worker took a fused run and before its step: the stage that the edit drops,
    // whose other input left the graph, doesn't end the stages before it
    item("evaluator/edit-before-step", [&] {
        Store store(unitStore(64u << 20, 1u << 20, spillRoot));
        SlicedExecutor exec(1);
        Evaluator ev(store, exec);
        Graph g;
        const uint8_t text[] = {'a', 'b', 'c'};
        addInput(g, "t", InputValue::bytes(store, text, 3, ValueType::Bytes));
        addInput(g, "k", InputValue::bytes(store, text, 1, ValueType::Bytes));
        addOp(g, "hex", "encode.hex.encode");
        addOp(g, "not", "bits.logic.not");
        addOp(g, "xor", "bits.logic.xor");
        g.connect({{"t", "out"}, {"hex", "in"}});
        g.connect({{"k", "out"}, {"not", "in"}});
        g.connect({{"hex", "out"}, {"xor", "in"}});
        g.connect({{"not", "out"}, {"xor", "key"}});
        ev.load(g);
        TicketPtr hex;
        EvaluatorHooks h;
        h.sliceStart = [&](const std::vector<NodeId>& nodes) {
            if (hex || nodes != std::vector<NodeId>{"hex", "xor"}) return;
            Edit e;
            e.kind = Edit::Kind::RemoveNode;
            e.nodeId = "not";
            ev.edit(e);
            Request rq;
            rq.node = "hex";
            hex = ev.request(rq);
        };
        ev.setHooks(h);
        Request rq;
        rq.node = "xor";
        TicketPtr first = ev.request(rq);
        while (exec.pump(100)) {
        }
        t.check(first->outcome() == Ticket::Outcome::Stale, "the edited node's request is stale");
        t.check(
            hex && hex->outcome() == Ticket::Outcome::Value && textOf(hex->window()) == "616263",
            "the node before it has its value");
    });

    // Two equal nodes share a run: the edit of one leaves the run to the other, and the edited
    // node's request doesn't get its value
    item("evaluator/edit-one-of-equal", [&] {
        for (bool removed : {false, true}) {
            Store store(unitStore(64u << 20, 64u << 10, spillRoot));
            SlicedExecutor exec(1);
            Evaluator ev(store, exec);
            Graph g;
            addInput(g, "in", lazyInput(store, "counter", 1u << 20, 0));
            for (const char* id : {"a", "b"}) {
                addOp(g, id, "bits.logic.xor", {{"key", RawParam::ofBytes({0x01})}});
                g.connect({{"in", "out"}, {id, "in"}});
            }
            ev.load(g);
            Request rq;
            rq.node = "a";
            TicketPtr a = ev.request(rq);
            rq.node = "b";
            TicketPtr b = ev.request(rq);
            exec.pump(2);
            Edit e;
            e.nodeId = "a";
            e.kind = removed ? Edit::Kind::RemoveNode : Edit::Kind::SetParam;
            if (!removed) {
                e.param = "key";
                e.value = RawParam::ofBytes({0x10});
            }
            ev.edit(e);
            while (exec.pump(100)) {
            }
            const std::string label = removed ? "removed: " : "edited: ";
            t.check(a->outcome() == Ticket::Outcome::Stale, label + "its request is stale");
            t.check(b->outcome() == Ticket::Outcome::Value && b->window().size() == 1u << 20 &&
                        ev.counters("b").runs == 1,
                    label + "the other has its value, in one run");
        }
    });

    // Repeat: an edit elsewhere leaves the passes going; an edit of the node's mode
    // makes the request stale and cancels its passes; the progress names the pass under way
    item("evaluator/repeat-edit", [&] {
        Store store(unitStore(64u << 20, 1u << 20, spillRoot));
        SlicedExecutor exec(4);
        {
            Evaluator ev(store, exec);
            Graph g;
            addInput(g, "a", lazyInput(store, "mix", 4u << 20, 7));
            Node rot;
            rot.id = "rot";
            rot.op = "cipher.rot.rot13";
            RepeatMode m;
            m.until = RepeatMode::Until::Count;
            m.max = 40;
            rot.repeat = m;
            g.addNode(rot);
            g.connect({{"a", "out"}, {"rot", "in"}});
            ev.load(g);
            Request rq;
            rq.node = "rot";
            TicketPtr tk = ev.request(rq);
            NodeStatus mid;
            for (int i = 0; i < 200 && mid.repeat.passes < 3; ++i) {
                exec.pump(4);
                mid = ev.status("rot");
            }
            t.check(mid.repeat.on && mid.repeat.passes >= 3 && mid.repeat.last == 0 &&
                        (mid.state == NodeState::Running || mid.state == NodeState::Waiting),
                    "a repeat under way says its pass: " + std::to_string(mid.repeat.passes));
            Edit add;
            add.kind = Edit::Kind::AddNode;
            add.node.id = "other";
            add.node.kind = Node::Kind::Input;
            add.node.value = lazyInput(store, "mix", 1024, 8);
            ev.edit(add);
            exec.pump(8);
            t.check(!tk->done() && ev.status("rot").repeat.passes >= mid.repeat.passes,
                    "an edit elsewhere leaves the passes going");
            Edit e;
            e.kind = Edit::Kind::SetRepeat;
            e.nodeId = "rot";
            m.max = 41;
            e.repeat = m;
            ev.edit(e);
            t.check(tk->outcome() == Ticket::Outcome::Stale,
                    "an edit of the node's repeat makes its request stale");
            t.check(exec.pump(100) == 0, "its passes are cancelled");
            t.check(ev.totals().runs < 40,
                    "the passes stopped early: " + std::to_string(ev.totals().runs) + " runs");
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

    // A great many passes: what the engine holds afterwards doesn't grow with their number, and a
    // pass that isn't kept is worked out again, up to that one. The hashes are from Node's crypto:
    // SHA-256 over 256 bytes of 0xab, then over its own output
    const auto hexValue = [](const Rope& v) {
        const auto b = readRope(v);
        return hexOf(b.data(), b.size());
    };
    const auto ask = [](Session& s, const char* node, uint64_t pass = 0) {
        Request rq;
        rq.node = node;
        rq.pass = pass;
        s.request(1, rq, 0);
        while (s.pendingCount() && s.pump(8)) {
        }
        auto done = s.takeCompletions();
        return done.empty() ? Completion{} : std::move(done.front());
    };
    std::string bytes256;
    for (int i = 0; i < 256; ++i) bytes256 += "ab";
    const std::string kPass5000 =
        "a4aef4c62cb66fc686e27f5fb6be262d3d748fb5bd47611b7c471e092508b852";
    item("evaluator/repeat-many", [&] {
        SessionConfig cfg;
        cfg.store = unitStore(64u << 20, kSideChunk, spillRoot);
        cfg.sliced = true;
        Session s(cfg);
        const std::string repeat = R"({"until":"count","max":200000,"pass":)";
        s.command(json::parse(R"({"cmd":"load","graph":{"nodes":{
            "in":{"type":"input","value":{"hex":")" +
                              bytes256 +
                              R"("}},
            "h":{"type":"op","op":"hash.sha2.digest","repeat":)" +
                              repeat + R"("last"}}},"wires":[{"from":"in.out","to":"h.in"}]}})"));
        auto& ev = s.evaluator();
        const auto held = [&] {
            return "values " + std::to_string(ev.cache().count()) + ", chunks " +
                   std::to_string(s.store().stats().chunksLive);
        };
        const auto give = [&](const std::string& pass) {
            s.command(json::parse(R"({"cmd":"edit","edit":{"setRepeat":{"node":"h","repeat":)" +
                                  repeat + pass + "}}}}"));
            return ask(s, "h");
        };
        auto c = ask(s, "h");
        t.check(hexValue(c.window) ==
                        "35a31569f3cb4ff9201bc429af2051a8c755ef8c2ae44fb0ccc465664da9c387" &&
                    c.status.repeat.last == 200000 && c.status.repeat.stop == "count",
                "200,000 passes of SHA-256: " + c.status.errorKey);
        t.check(ev.cache().count() < 5000 && s.store().stats().chunksLive < 5000,
                "what's held after 200,000 passes: " + held());
        uint64_t runs = ev.totals().runs;
        c = give("199500");
        t.check(ev.totals().runs == runs && c.status.repeat.output == 199500,
                "one of the latest passes is kept");
        c = give("5000");
        t.check(hexValue(c.window) == kPass5000 && c.status.repeat.output == 5000 &&
                    c.status.repeat.passes == 200000 && c.status.repeat.last == 200000 &&
                    c.status.repeat.stop == "count",
                "a pass that isn't kept: " + hexValue(c.window));
        t.check(ev.totals().runs - runs > 0 && ev.totals().runs - runs < 5000,
                "the passes ran again up to it: " + std::to_string(ev.totals().runs - runs));
        t.check(ev.cache().count() < 8000, "held after it: " + held());
        runs = ev.totals().runs;
        c = give("5001");
        t.check(hexValue(c.window) ==
                        "aae0d8079c8397055adf9a1c12878ed69392edee491cc6e6286fc30d988f6b36" &&
                    ev.totals().runs == runs + 1,
                "the pass after a kept one is one run: " + std::to_string(ev.totals().runs - runs));
    });

    // Typing above a Repeat: every letter is a run of its own, and what's kept of the earlier
    // ones is bounded. The hashes are from Node's crypto
    item("evaluator/repeat-typed", [&] {
        SessionConfig cfg;
        cfg.store = unitStore(64u << 20, kSideChunk, spillRoot);
        cfg.sliced = true;
        Session s(cfg);
        s.command(json::parse(R"({"cmd":"load","graph":{"nodes":{
            "in":{"type":"input","value":{"text":""}},
            "h":{"type":"op","op":"hash.sha2.digest","repeat":{"until":"count","max":2048}},
            "few":{"type":"op","op":"hash.sha2.digest","repeat":{"until":"count","max":3}},
            "other":{"type":"input","value":{"hex":"616263"}},
            "x":{"type":"op","op":"encode.hex.encode"}},
            "wires":[{"from":"in.out","to":"h.in"},{"from":"in.out","to":"few.in"},
                     {"from":"other.out","to":"x.in"}]}})"));
        auto& ev = s.evaluator();
        const auto type = [&](const std::string& text) {
            s.command(
                json{{"cmd", "edit"},
                     {"edit", {{"setInput", {{"node", "in"}, {"value", {{"text", text}}}}}}}});
        };
        ask(s, "x");
        const uint64_t aside = ev.counters("x").runs;
        std::string text;
        Completion c;
        for (char letter = 'a'; letter <= 'l'; ++letter) {
            text += letter;
            type(text);
            c = ask(s, "h");
        }
        t.check(hexValue(c.window) ==
                    "0abd17fcf946dde47821953c9af5919523832488f7bafef4fee4388a62fb1d66",
                "2,048 passes after twelve letters: " + c.status.errorKey);
        t.check(ev.cache().count() < 17000,
                "values held after twelve letters: " + std::to_string(ev.cache().count()));
        c = ask(s, "x");
        t.check(textOf(c.window) == "616263" && ev.counters("x").runs == aside,
                "a node beside it keeps its value");
        type("a");
        c = ask(s, "h");
        t.check(hexValue(c.window) ==
                        "b4972ee882c4ea4646ce9e624e3d616fa5fbe99ff048e2c5e52744d085cf22c7" &&
                    c.status.repeat.last == 2048,
                "the first letter's value again");
        // What's known of a run lives as long as its value does
        for (int i = 0; i < 400; ++i) {
            type("n" + std::to_string(i));
            ask(s, "few");
        }
        int without = 0;
        const uint64_t runs = ev.totals().runs;
        for (int i = 0; i < 400; ++i) {
            type("n" + std::to_string(i));
            if (ask(s, "few").status.repeat.passes != 3) ++without;
        }
        t.check(without == 0 && ev.totals().runs == runs,
                "values from the cache without their passes: " + std::to_string(without));
    });

    // The same for a node inside a repeated chain: its value in a pass whose input isn't kept
    item("evaluator/repeat-many-chain", [&] {
        SessionConfig cfg;
        cfg.store = unitStore(64u << 20, kSideChunk, spillRoot);
        cfg.sliced = true;
        Session s(cfg);
        s.command(json::parse(R"({"cmd":"load","graph":{
            "chains":{"def":{
                "nodes":{"i":{"type":"chainInput","port":"i1","valueType":"bytes"},
                         "h":{"type":"op","op":"hash.sha2.digest"}},
                "wires":[{"from":"i.out","to":"h.in"}],
                "outputs":[{"port":"o1","from":"h.out","valueType":"bytes"}]}},
            "nodes":{"in":{"type":"input","value":{"hex":")" +
                              bytes256 + R"("}},
                     "g":{"type":"chain","chain":"def","repeat":{"until":"count","max":20000}}},
            "wires":[{"from":"in.out","to":"g.i1"}]}})"));
        auto c = ask(s, "g/h", 5000);
        t.check(hexValue(c.window) == kPass5000, "pass 5,000 of 20,000: " + c.status.errorKey);
        t.check(s.evaluator().cache().count() < 6000,
                "values held: " + std::to_string(s.evaluator().cache().count()));
        c = ask(s, "g/h", 20001);
        t.check(!c.window.empty(), "the pass after the last reads the last one's value");
        c = ask(s, "g/h", 20002);
        t.check(c.status.errorKey == "engine.errors.chainNoPass", "a pass the run doesn't have");

        // An edit elsewhere and another request's end leave the passes going
        Request rq;
        rq.node = "g/h";
        rq.pass = 4000;
        s.request(1, rq, 0);
        s.pump(2000);
        const uint64_t before = s.evaluator().totals().runs;
        s.command(json::parse(R"({"cmd":"edit","edit":{"addNode":{"id":"z",
            "type":"op","op":"encode.hex.encode","wires":[{"from":"in.out","to":"z.in"}]}}})"));
        rq.node = "z";
        rq.pass = 0;
        s.request(2, rq, 0);
        s.cancel(2);
        while (s.pendingCount() && s.pump(8)) {
        }
        bool got = false;
        for (auto& done : s.takeCompletions())
            got = got || (done.rid == 1 && done.outcome == Ticket::Outcome::Value);
        t.check(got && s.evaluator().totals().runs - before < 4000,
                "the pass has its value in one run: " +
                    std::to_string(s.evaluator().totals().runs - before));
    });

    // The memory has no piece left for a chunk while many small values are kept, as in the web
    // worker once they are between its free pieces: they give way, during the passes and after
    // work that failed
    for (const bool spill : {true, false}) {
        item(std::string("evaluator/no-piece") + (spill ? "" : "-memory"), [&, spill] {
            SessionConfig cfg;
            cfg.store = unitStore(64u << 20, 1u << 20, spillRoot);
            cfg.store.spill = spill;
            cfg.sliced = true;
            Store* store = nullptr;
            bool full = false;
            cfg.store.noPiece = [&](size_t n) {
                return n >= (1u << 20) && (full || (store && store->stats().chunksLive > 300));
            };
            Session s(cfg);
            store = &s.store();
            s.command(json::parse(R"({"cmd":"load","graph":{"nodes":{
                "in":{"type":"input","value":{"hex":"616263"}},
                "h":{"type":"op","op":"hash.sha2.digest","repeat":{"until":"count","max":900}},
                "x":{"type":"op","op":"encode.hex.encode"},
                "y":{"type":"op","op":"encode.base64.encode"}},
                "wires":[{"from":"in.out","to":"h.in"},{"from":"in.out","to":"x.in"},
                         {"from":"in.out","to":"y.in"}]}})"));
            auto c = ask(s, "h");
            t.check(c.outcome == Ticket::Outcome::Value && c.status.repeat.last == 900,
                    "the passes go on: " + c.status.errorKey);
            c = ask(s, "x");
            t.check(textOf(c.window) == "616263", "a small node after it: " + c.status.errorKey);
            full = true;
            c = ask(s, "y");
            t.check(c.status.errorKey == "engine.errors.outOfMemory", "no memory at all");
            full = false;
            s.command(json::parse(R"({"cmd":"edit","edit":{"addNode":{"id":"z","type":"op",
                "op":"bytes.order.reverse","wires":[{"from":"in.out","to":"z.in"}]}}})"));
            c = ask(s, "z");
            t.check(textOf(c.window) == "cba", "a small node once there is: " + c.status.errorKey);
        });
    }

    // Dropping values needs no memory: with no large piece left, small arrays fail as well
    item("evaluator/no-piece-small", [&] {
        if (!RefuseNew::works) return;
        SessionConfig cfg;
        cfg.store = unitStore(64u << 20, 1u << 20, spillRoot);
        cfg.sliced = true;
        Store* store = nullptr;
        cfg.store.noPiece = [&](size_t n) {
            RefuseNew::tight = n >= (1u << 20) && store && store->stats().chunksLive > 800;
            return RefuseNew::tight;
        };
        Session s(cfg);
        store = &s.store();
        s.command(json::parse(R"({"cmd":"load","graph":{"nodes":{
            "in":{"type":"input","value":{"hex":"616263"}},
            "h":{"type":"op","op":"hash.sha2.digest","repeat":{"until":"count","max":2000}}},
            "wires":[{"from":"in.out","to":"h.in"}]}})"));
        RefuseNew::from = 4096;
        auto c = ask(s, "h");
        RefuseNew::from = SIZE_MAX;
        RefuseNew::tight = false;
        t.check(c.outcome == Ticket::Outcome::Value && c.status.repeat.last == 2000,
                "the passes go on: " + c.status.errorKey);
    });

    // Each allocation of the engine fails once, and then twice in a row, one a run: every request
    // is answered, nothing stays busy and no chunk is left. The hashes are from Node's crypto
    item("evaluator/new-fails", [&] {
        if (!RefuseNew::works) return;
        const auto graph = json::parse(R"({"cmd":"load","graph":{
            "chains":{"each":{
                "nodes":{"i":{"type":"chainInput","port":"i1","valueType":"bytes"},
                         "h":{"type":"op","op":"hash.sha2.digest",
                              "repeat":{"until":"count","max":3}}},
                "wires":[{"from":"i.out","to":"h.in"}],
                "outputs":[{"port":"o1","from":"h.out","valueType":"bytes"}]}},
            "nodes":{"in":{"type":"input","value":{"text":"abc,de"}},
                     "h":{"type":"op","op":"hash.sha2.digest","repeat":{"until":"count","max":4}},
                     "x":{"type":"op","op":"encode.hex.encode"},
                     "s":{"type":"op","op":"list.split.split",
                          "params":{"by":"separator","separator":{"hex":"2c"}}},
                     "g":{"type":"chain","chain":"each"},
                     "j":{"type":"op","op":"list.join.join","params":{"separator":{"hex":""}}},
                     "p":{"type":"chain","chain":"each","repeat":{"until":"count","max":3}},
                     "z":{"type":"op","op":"encode.hex.encode"}},
            "wires":[{"from":"in.out","to":"h.in"},{"from":"h.out","to":"x.in"},
                     {"from":"in.out","to":"s.in"},{"from":"s.out","to":"g.i1"},
                     {"from":"g.o1","to":"j.in"},{"from":"in.out","to":"p.i1"},
                     {"from":"in.out","to":"z.in"}]}})");
        struct View {
            const char* node;
            uint64_t item, pass;
            std::string right; // hex
        };
        const View views[] = {
            {"x", 0, 0,
             "6535653331623165386462366437363336363534393931376461653433643833393936376639386239653"
             "7343963383961666665376461656639393936393363"},
            {"j", 0, 0,
             "f2a778f1a6ed3d5bc59a5d79104c598f3f07093f240ca4e91333fb09ed4f36da8c7add7603ffe6586ede2"
             "6fd7d27b8a1a3500c166352e9f0f1980f9a9950bbe1"},
            {"g/h", 2, 0, "8c7add7603ffe6586ede26fd7d27b8a1a3500c166352e9f0f1980f9a9950bbe1"},
            {"p/h", 0, 2, "1a7a28dcb37ee71cf5faaf1080e953ba1e1c5b148feec4e3a710aa29eb596bd3"}};
        constexpr uint64_t kViews = std::size(views);
        int unanswered = 0, wrong = 0, busy = 0, stuck = 0, kept = 0, errors = 0;
        std::string first;
        // `times` allocations in a row fail from the one at `at` on (0: none). How many there are
        const auto run = [&](unsigned long long at, unsigned times) {
            SessionConfig cfg;
            cfg.store = unitStore(64u << 20, 1u << 20, spillRoot);
            cfg.store.spill = false;
            cfg.sliced = true;
            Session s(cfg);
            s.command(graph);
            const auto note = [&](int& count, const char* what) {
                if (count++ == 0)
                    first += std::string(" ") + what + " at " + std::to_string(at) + "x" +
                             std::to_string(times);
            };
            std::map<uint64_t, Completion> got;
            const auto collect = [&](std::vector<Completion>& done) {
                for (auto& c : done) got[c.rid] = std::move(c);
                done.clear();
            };
            std::vector<Completion> done;
            done.reserve(8);
            size_t refused = 0;
            RefuseNew::count = 0;
            RefuseNew::times = times;
            RefuseNew::nth = at;
            for (uint64_t id = 1; id <= kViews; ++id) {
                Request rq;
                rq.node = views[id - 1].node;
                rq.item = views[id - 1].item;
                rq.pass = views[id - 1].pass;
                rq.pin = id == 1;
                try {
                    s.request(id, rq, 0);
                } catch (const std::bad_alloc&) {
                    ++refused; // whoever asked was told
                }
            }
            for (size_t used = 1; used && got.size() + refused < kViews;) {
                bool out = false;
                try {
                    used = s.pump(1);
                    s.takeCompletions(done);
                } catch (const std::bad_alloc&) {
                    out = true;
                }
                const auto left = std::exchange(RefuseNew::nth, 0);
                const auto made = RefuseNew::count;
                if (out) note(unanswered, "out of the engine");
                collect(done);
                RefuseNew::count = made;
                RefuseNew::nth = left;
            }
            const auto made = RefuseNew::count;
            RefuseNew::nth = 0;
            s.takeCompletions(done);
            collect(done);
            if (got.size() + refused < kViews) note(unanswered, "no answer");
            for (const auto& [id, c] : got) {
                if (c.outcome == Ticket::Outcome::Error) {
                    ++errors;
                    if (c.status.errorKey != kNoMemoryError) note(wrong, c.status.errorKey.c_str());
                } else if (c.outcome != Ticket::Outcome::Value ||
                           hexValue(c.window) != views[id - 1].right) {
                    note(wrong, "a wrong value");
                }
            }
            if (s.pendingCount() || !s.evaluator().idle()) note(busy, "busy");
            if (textOf(ask(s, "z").window) != "6162632c6465") note(stuck, "a small node after it");
            got.clear();
            s.command(json::parse(R"({"cmd":"load","graph":{"nodes":{},"wires":[]}})"));
            s.evaluator().cache().pool().relieve(UINT64_MAX);
            if (s.store().stats().chunksLive) {
                note(kept, "a chunk left");
                // Said here: the store ends the program over it
                std::fprintf(stderr, "new-fails:%s\n", first.c_str());
            }
            return made;
        };
        const auto all = run(0, 0);
        t.check(all > 1000 && unanswered + wrong + busy + stuck + kept + errors == 0,
                "none fails:" + first);
#if defined(_MSC_VER)
#pragma warning(push)
#pragma warning(disable : 4996) // getenv: only read here, on the test's own thread
#endif
        const char* every = std::getenv("BM_NEW_FAILS_EVERY");
        const char* row = std::getenv("BM_NEW_FAILS_ROW");
#if defined(_MSC_VER)
#pragma warning(pop)
#endif
        const unsigned long long step = every ? std::strtoull(every, nullptr, 10) : 7;
        const unsigned least = row ? static_cast<unsigned>(std::strtoul(row, nullptr, 10)) : 1;
        int runs = 0;
        for (unsigned times = least; times <= (row ? least : 2); ++times) {
            for (unsigned long long at = times; at <= all; at += step, ++runs) run(at, times);
        }
        std::printf("%d runs, one in %llu of %llu allocations, %d errors\n", runs, step, all,
                    errors);
        t.check(unanswered == 0,
                "requests without an answer: " + std::to_string(unanswered) + first);
        t.check(wrong == 0, "wrong: " + std::to_string(wrong) + first);
        t.check(busy == 0, "busy with nothing to run: " + std::to_string(busy) + first);
        t.check(stuck == 0, "a small node after it: " + std::to_string(stuck) + first);
        t.check(kept == 0, "chunks left: " + std::to_string(kept) + first);
        t.check(errors > 0, "errors for want of memory");
    });

    // The time limit: a streaming op's prefix is kept, cut at "time". It isn't cached (it depends
    // on the machine): it's kept while its key is in the graph, so asking again gives it again
    item("evaluator/time-limit", [&] {
        Store store(unitStore(512u << 20, 1u << 20, spillRoot));
        SlicedExecutor exec(4);
        {
            Evaluator ev(store, exec);
            Graph g;
            addInput(g, "a", lazyInput(store, "mix", 1u << 30, 6));
            Node aes;
            aes.id = "aes";
            aes.op = "cipher.aes.decrypt";
            aes.params = aesParams();
            aes.limits.timeMs = LimitOverride::of(30);
            g.addNode(aes);
            g.connect({{"a", "out"}, {"aes", "in"}});
            ev.load(g);
            Request rq;
            rq.node = "aes";
            TicketPtr tk = ev.request(rq);
            tk->wait(120000);
            NodeStatus s = tk->status();
            t.check(tk->outcome() == Ticket::Outcome::Value && s.cutLimit == "time" &&
                        s.cutValue == "30",
                    std::string("a run past its time limit is cut at it: ") +
                        nodeStateName(s.state) + " " + s.cutLimit + " " + s.cutValue);
            t.check(tk->valueSize() > 0 && tk->valueSize() < (int64_t{1} << 30),
                    "the prefix before the limit is kept: " + std::to_string(tk->valueSize()));
            uint64_t runs = ev.counters("aes").runs;
            int64_t tk2size = tk->valueSize();
            tk.reset();
            TicketPtr again = ev.request(rq);
            again->wait(120000);
            t.check(again->outcome() == Ticket::Outcome::Value && ev.counters("aes").runs == runs &&
                        again->valueSize() == tk2size,
                    "asked again in the same generation: the same cut value, no rerun");
            // Nothing else in this graph is a cached value (an input isn't)
            t.check(ev.cache().count() == 0, "a cut at the time limit isn't cached");
            Edit e;
            e.kind = Edit::Kind::SetLimits;
            e.nodeId = "aes";
            e.limits.timeMs = LimitOverride::none();
            ev.edit(e);
            Request window;
            window.node = "aes";
            window.length = 64;
            TicketPtr w = ev.request(window);
            w->wait(120000);
            t.check(w->outcome() == Ticket::Outcome::Value && w->status().cutLimit.empty() &&
                        w->window().size() == 64,
                    "with no time limit, a preview is no cut");
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

    // A repeat of PBKDF2 at its defaults, under a time limit (the `repeat` target's
    // timeout, timeout-faa1a5f61e2e526ac170ae74251aacae73820872, past 120 s under
    // AddressSanitizer). The fuzzer's 20 bytes made PBKDF2 with Whirlpool, a 7-byte salt and its
    // default 600,000 iterations (about 1 s a pass natively), exactly 9 passes giving pass 1, then
    // the last: PBKDF2's design, with progress and a cancel. fuzz_repeat.cpp now gives the node
    // the engine's 1 s time limit, as fuzz_op.cpp does. Here, the same node under a 50 ms limit
    // ends soon after it, both times.
    item("evaluator/repeat-limit", [&] {
        static const uint8_t kTimeout[] = {0x3b, 0x49, 0x49, 0x49, 0x49, 0x49, 0x49,
                                           0x49, 0x49, 0x12, 0x00, 0x6f, 0x6e, 0x77,
                                           0x77, 0x0b, 0x20, 0x0b, 0x20, 0xdf};
        Store store(unitStore(64u << 20, 64u << 10, spillRoot));
        SlicedExecutor exec(4);
        {
            Evaluator ev(store, exec);
            Graph g;
            // The input: the bytes after the mode's two (0x0b: count, pass 1; 0x20: 9 passes)
            addInput(g, "in", InputValue::bytes(store, kTimeout + 18, 2, ValueType::Bytes));
            Node x;
            x.id = "x";
            x.op = "kdf.pbkdf2.derive";
            x.params = {
                {"salt", RawParam::ofBytes(std::vector<uint8_t>(kTimeout + 4, kTimeout + 11))},
                {"hash", RawParam::ofString("whirlpool")}};
            RepeatMode m;
            m.until = RepeatMode::Until::Count;
            m.max = 9;
            m.pass = 1;
            x.repeat = m;
            x.limits.timeMs = LimitOverride::of(50);
            g.addNode(x);
            g.connect({{"in", "out"}, {"x", "in"}});
            ev.load(g);
            for (int run = 0; run < 2; ++run) {
                if (run) {
                    Edit e;
                    e.kind = Edit::Kind::SetRepeat;
                    e.nodeId = "x";
                    m.pass = 0;
                    e.repeat = m;
                    ev.edit(e);
                }
                Request rq;
                rq.node = "x";
                auto t0 = std::chrono::steady_clock::now();
                TicketPtr tk = ev.request(rq);
                tk->wait(120000);
                auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                              std::chrono::steady_clock::now() - t0)
                              .count();
                NodeStatus s = tk->status();
                bool time = s.errorKey == "engine.errors.limitTime" || s.cutLimit == "time" ||
                            s.repeat.stop == "time" ||
                            s.repeat.errorKey == "engine.errors.limitTime";
                t.check(tk->done() && time && s.repeat.passes < 9 && ms < 5000,
                        std::string("PBKDF2-Whirlpool repeated 9 times at 600,000 iterations ends "
                                    "at a 50 ms limit, pass ") +
                            (run ? "last" : "1") + " (" + s.errorKey + ", stop: " + s.repeat.stop +
                            ", " + std::to_string(s.repeat.passes) + " passes, " +
                            std::to_string(ms) + " ms)");
                std::printf(
                    "PBKDF2 repeated past its time limit, pass %s: %s (stop: %s), %llu passes, "
                    "%lld ms\n",
                    run ? "last" : "1", s.errorKey.c_str(), s.repeat.stop.c_str(),
                    static_cast<unsigned long long>(s.repeat.passes), static_cast<long long>(ms));
            }
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

#ifndef __EMSCRIPTEN__
    // A pinned window stays in memory while its ticket lives, through pressure that spills the rest
    // (natively: WebAssembly has no spill yet)
    item("evaluator/pinned-window", [&] {
        Store store(unitStore(6u << 20, 256u << 10, spillRoot));
        SlicedExecutor exec(4);
        {
            Evaluator ev(store, exec);
            Graph g;
            addInput(g, "a", lazyInput(store, "mix", 24u << 20, 5));
            addOp(g, "aes", "cipher.aes.decrypt", aesParams());
            g.connect({{"a", "out"}, {"aes", "in"}});
            ev.load(g);
            Request pinned;
            pinned.node = "aes";
            pinned.length = 64u << 10;
            pinned.pin = true;
            TicketPtr tk = ev.request(pinned);
            tk->wait(60000);
            Request all;
            all.node = "aes";
            TicketPtr whole = ev.request(all);
            whole->wait(120000);
            store.evictAll();
            Rope w = tk->window();
            bool resident = w.pieceCount() > 0;
            for (size_t k = 0; k < w.pieceCount(); ++k)
                resident = resident && w.piece(k).chunk->resident();
            t.check(whole->outcome() == Ticket::Outcome::Value && store.stats().evictions > 0,
                    "the whole value ran under pressure, evicting");
            t.check(resident, "the pinned window stayed in memory");
            tk.reset();
            store.evictAll();
            bool gone = true;
            for (size_t k = 0; k < w.pieceCount(); ++k)
                gone = gone && !w.piece(k).chunk->resident();
            t.check(gone, "unpinned, it can spill like any chunk");
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });
#endif

    // An input a fused run gave up: its run failed at a later node, and the input's run, shared by
    // a reader added meanwhile, was left unfinished. The reader plans it again instead of waiting
    // on it for ever
    item("evaluator/failed-fusion", [&] {
        Store store(unitStore(64u << 20, 64u << 10, spillRoot));
        SlicedExecutor exec(4);
        {
            Evaluator ev(store, exec);
            Graph g;
            addInput(g, "in", lazyInput(store, "base64", 1u << 20, 11));
            RawParams pkcs7 = aesParams();
            pkcs7["padding"] = RawParam::ofString("pkcs7"); // generated bytes: a bad padding
            addOp(g, "b64", "encode.base64.decode");
            addOp(g, "aes", "cipher.aes.decrypt", pkcs7);
            g.connect({{"in", "out"}, {"b64", "in"}});
            g.connect({{"b64", "out"}, {"aes", "in"}});
            ev.load(g);
            Request ra;
            ra.node = "aes";
            TicketPtr ta = ev.request(ra); // b64 > aes, fused
            exec.pump(2);
            Edit add;
            add.kind = Edit::Kind::AddNode;
            add.node.id = "rev";
            add.node.op = "bytes.order.reverse";
            add.wires = {{{"b64", "out"}, {"rev", "in"}}};
            ev.edit(add);
            Request rr;
            rr.node = "rev";
            rr.length = 64;
            TicketPtr tr = ev.request(rr); // reads b64's run, which the fused run is making
            bool came = tr->wait(5000);
            t.check(ta->outcome() == Ticket::Outcome::Error,
                    "the fused run fails at its last node (a bad padding)");
            t.check(came && tr->outcome() == Ticket::Outcome::Value && tr->window().size() == 64,
                    "a reader of the input the failed run gave up plans it again, and gets its "
                    "value");
            if (!came) std::printf("%s", ev.describe().c_str());
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

#ifndef __EMSCRIPTEN__
    // Orders between threads that lost a request or a prefix, forced with the hooks.
    // 1. A request while a cancelled run is still in its slice: it gets a run of its own, not the
    //    cancelled one, which ends without a value.
    item("evaluator/cancelled-slice", [&] {
        Store store(unitStore(64u << 20, 64u << 10, spillRoot));
        ThreadPoolExecutor exec(1, 1);
        // The hooks' state outlives the evaluator, whose shutdown may still call them
        Gate inSlice;
        std::atomic<bool> once{false};
        {
            Evaluator ev(store, exec);
            EvaluatorHooks h;
            h.sliceStart = [&](const std::vector<NodeId>& nodes) {
                if (nodes.front() == "b64" && !once.exchange(true)) inSlice.arrive();
            };
            ev.setHooks(h);
            Graph g;
            addInput(g, "in", lazyInput(store, "base64", 4u << 20, 12));
            addOp(g, "b64", "encode.base64.decode");
            addOp(g, "rev", "bytes.order.reverse");
            g.connect({{"in", "out"}, {"b64", "in"}});
            g.connect({{"b64", "out"}, {"rev", "in"}});
            ev.load(g);
            Request rq;
            rq.node = "rev";
            rq.length = 64;
            TicketPtr first = ev.request(rq);
            bool reached = inSlice.waitReached(10000);
            first->cancel(); // rev's job ends; b64's, in its slice, is cancelled by its token
            TicketPtr second = ev.request(rq);
            inSlice.release();
            bool came = second->wait(10000);
            t.check(reached, "the hook holds b64's slice");
            t.check(came && second->outcome() == Ticket::Outcome::Value &&
                        second->window().size() == 64,
                    "a request during a cancelled run's slice gets a run of its own");
            if (!came) std::printf("%s", ev.describe().c_str());
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

    // A read that takes long, on a worker, while its request is cancelled and its file let go of:
    // the file opened again, a later request gets the value. One that doesn't cancel is told.
    item("evaluator/closed-during-read", [&] {
        for (bool cancelled : {true, false}) {
            struct SlowSource : ChunkSource {
                uint64_t size() const override { return 3 * kSideChunk; }
                bool readAt(uint64_t, uint8_t* dst, size_t n) const override {
                    if (!once.exchange(true)) reading.arrive();
                    if (closed) return refuseClosed();
                    std::fill_n(dst, n, uint8_t(1));
                    return true;
                }
                bool open() const override { return !closed; }
                mutable Gate reading;
                mutable std::atomic<bool> once{false};
                std::atomic<bool> closed{false};
            };
            auto source = std::make_shared<SlowSource>();
            Store store(unitStore(64u << 20, kSideChunk, spillRoot));
            ThreadPoolExecutor exec(1, 1);
            Evaluator ev(store, exec);
            Graph g;
            addInput(g, "in", InputValue::source(store, source, "slow"));
            addOp(g, "not", "bits.logic.not");
            addOp(g, "after", "bytes.order.reverse");
            g.connect({{"in", "out"}, {"not", "in"}});
            g.connect({{"not", "out"}, {"after", "in"}});
            ev.load(g);
            Request rq;
            rq.node = "after";
            TicketPtr first = ev.request(rq);
            rq.node = "not";
            TicketPtr beside = ev.request(rq);
            t.check(source->reading.waitReached(10000), "the source holds a read");
            if (cancelled) {
                first->cancel();
                beside->cancel();
            }
            source->closed = true;
            source->reading.release();
            if (!cancelled) {
                for (const auto& ticket : {first, beside}) {
                    t.check(ticket->wait(10000) && ticket->outcome() == Ticket::Outcome::Error &&
                                ticket->status().errorKey == "engine.errors.ioError",
                            "closed during a read: whoever waits is told");
                }
            }
            t.check(ev.waitIdle(10000), "closed during a read: the run ends");
            source->closed = false;
            for (const char* node : {"after", "not"}) {
                rq.node = node;
                TicketPtr again = ev.request(rq);
                t.check(again->wait(10000) && again->outcome() == Ticket::Outcome::Value &&
                            again->window().size() == source->size(),
                        std::string(cancelled ? "cancelled" : "closed") +
                            " during a read, opened again: " + node + " has its value");
            }
        }
    });

    // 2. A job that waits on all of an input stays its waiter while its slice ends: the input,
    //    published to meanwhile, wakes it when it ends.
    item("evaluator/waiter-wakeup", [&] {
        Store store(unitStore(64u << 20, 64u << 10, spillRoot));
        ThreadPoolExecutor exec(2, 4);
        Gate revEnds, b64Ends;
        std::atomic<bool> revOnce{false}, b64Once{false}, b64Starts{false};
        {
            Evaluator ev(store, exec);
            EvaluatorHooks h;
            h.sliceStart = [&](const std::vector<NodeId>& nodes) {
                // b64 runs only once rev's slice, which began the wait, is ending
                if (nodes.front() == "b64" && !b64Starts.exchange(true)) revEnds.waitReached(10000);
            };
            h.sliceEnd = [&](const std::vector<NodeId>& nodes) {
                if (nodes.front() == "rev" && !revOnce.exchange(true))
                    revEnds.arrive();
                else if (nodes.front() == "b64" && !b64Once.exchange(true))
                    b64Ends.arrive();
            };
            ev.setHooks(h);
            Graph g;
            addInput(g, "in", lazyInput(store, "base64", 4u << 20, 13));
            addOp(g, "b64", "encode.base64.decode");
            addOp(g, "rev", "bytes.order.reverse");
            g.connect({{"in", "out"}, {"b64", "in"}});
            g.connect({{"b64", "out"}, {"rev", "in"}});
            ev.load(g);
            Request rq;
            rq.node = "rev";
            rq.length = 64;
            TicketPtr tk = ev.request(rq);
            bool order = revEnds.waitReached(10000) && b64Ends.waitReached(10000);
            uint64_t published = ev.status("b64").done;
            revEnds.release(); // rev's slice ends: it waits on b64, which has published meanwhile
            auto until = std::chrono::steady_clock::now() + std::chrono::seconds(10);
            while (ev.status("rev").state != NodeState::Waiting &&
                   std::chrono::steady_clock::now() < until) {
                std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            b64Ends.release();
            bool came = tk->wait(10000);
            t.check(order && published > 0, "the hooks hold rev's slice while b64 publishes: " +
                                                std::to_string(published) + " bytes in");
            t.check(came && tk->outcome() == Ticket::Outcome::Value && tk->window().size() == 64,
                    "a waiter published to during its slice is woken when its input ends");
            if (!came) std::printf("%s", ev.describe().c_str());
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });

    // 3. A prefix's ticket dropped after the slice that answered it published, before that slice
    //    ends and the job is taken in as paused (a host drops each ticket once it has answered):
    //    the prefix stays, and a later window of the value goes on from it, with no second run.
    item("evaluator/paused-prefix", [&] {
        Store store(unitStore(64u << 20, 64u << 10, spillRoot));
        ThreadPoolExecutor exec(1, 1);
        Gate answered;
        std::atomic<bool> once{false};
        // The ticket the hooks look at: b64's slices wait for it, and the one that answered it
        // (published its window) is held as it ends
        std::atomic<Ticket*> asked{nullptr};
        std::atomic<bool> ready{false};
        const uint64_t window = 64 * 1024;
        {
            Evaluator ev(store, exec);
            EvaluatorHooks h;
            h.sliceStart = [&](const std::vector<NodeId>& nodes) {
                if (nodes.front() != "b64") return;
                while (!ready.load()) std::this_thread::yield();
            };
            h.sliceEnd = [&](const std::vector<NodeId>& nodes) {
                Ticket* tk = asked.load();
                if (nodes.front() == "b64" && tk && tk->done() && !once.exchange(true))
                    answered.arrive();
            };
            ev.setHooks(h);
            Graph g;
            addInput(g, "in", lazyInput(store, "base64", 4u << 20, 14));
            addOp(g, "b64", "encode.base64.decode");
            g.connect({{"in", "out"}, {"b64", "in"}});
            ev.load(g);
            Request rq;
            rq.node = "b64";
            rq.length = window;
            TicketPtr first = ev.request(rq);
            asked.store(first.get());
            ready.store(true);
            bool held = answered.waitReached(10000);
            bool value = first->done() && first->outcome() == Ticket::Outcome::Value;
            asked.store(nullptr); // the hooks look at it no more
            first.reset();        // dropped while the slice that answered it hasn't ended
            answered.release();
            // The slice ends and its job is taken in: paused, or (were it cancelled) not running
            auto until = std::chrono::steady_clock::now() + std::chrono::seconds(10);
            while (ev.status("b64").state == NodeState::Running &&
                   std::chrono::steady_clock::now() < until) {
                std::this_thread::yield();
            }
            NodeState after = ev.status("b64").state;
            rq.offset = 512 * 1024;
            TicketPtr second = ev.request(rq);
            bool came = second->wait(10000);
            uint64_t runs = ev.counters("b64").runs;
            t.check(held && value, "the hook holds b64's slice once it has answered the ticket");
            t.check(after == NodeState::Partial,
                    "the prefix whose ticket went during its last slice is paused (partial)");
            t.check(
                came && second->outcome() == Ticket::Outcome::Value &&
                    second->window().size() == window && runs == 1,
                "a later window of it goes on from the prefix (runs " + std::to_string(runs) + ")");
            if (!came) std::printf("%s", ev.describe().c_str());
        }
        t.check(store.stats().chunksLive == 0, "every chunk freed after the evaluator");
    });
#endif
    // Every op that needs an input gives no value without its wire, and isn't run
    item("evaluator/unwired-ops", [&] {
        Store store(unitStore(64u << 20, 1u << 20, spillRoot));
        SlicedExecutor exec(1);
        int ops = 0;
        for (const OpSpec& spec : opTable()) {
            const auto needed = std::find_if(spec.inputs.begin(), spec.inputs.end(),
                                             [](const PortSpec& in) { return !in.optional; });
            if (needed == spec.inputs.end()) continue;
            Evaluator ev(store, exec);
            Graph g;
            addOp(g, "op", spec.id.c_str());
            ev.load(g);
            Request rq;
            rq.node = "op";
            TicketPtr tk = ev.request(rq);
            while (!tk->done() && exec.pump(64)) {
            }
            const NodeStatus s = tk->status();
            t.check(tk->outcome() == Ticket::Outcome::Error &&
                        s.errorKey == "engine.errors.inputMissing" && s.errorNode == "op" &&
                        s.errorValues.size() == 1 && s.errorValues[0].value == needed->id &&
                        ev.counters("op").runs == 0,
                    spec.id + " with nothing wired: no input, no run (" + s.errorKey + ")");
            ++ops;
        }
        t.check(ops > 150, "the ops that need an input: " + std::to_string(ops));
    });

    // An allocation that is refused is said as a limit, not as a fault of the engine's
    item("evaluator/no-memory", [&] {
        struct NoMemory : GeneratedSource {
            NoMemory() : GeneratedSource("counter", 1000, 0) {}
            bool readAt(uint64_t, uint8_t*, size_t) const override { throw std::bad_alloc(); }
        };
        Store store(unitStore(64u << 20, 1u << 20, spillRoot));
        SlicedExecutor exec(1);
        Evaluator ev(store, exec);
        Graph g;
        addInput(g, "in", InputValue::source(store, std::make_shared<NoMemory>(), "no memory"));
        addOp(g, "op", "encode.base58.encode");
        g.connect({{"in", "out"}, {"op", "in"}});
        ev.load(g);
        Request rq;
        rq.node = "op";
        TicketPtr tk = ev.request(rq);
        while (!tk->done() && exec.pump(64)) {
        }
        const NodeStatus s = tk->status();
        t.check(tk->outcome() == Ticket::Outcome::Error &&
                    s.errorKey == "engine.errors.limitNoMemory" && s.errorNode == "op",
                "no memory: " + s.errorKey + " at " + s.errorNode);
    });

    // The failures the engine makes without an OpError cap their values as an OpError does: an
    // unknown op's id (the evaluator's own failure) and an unknown chain's name (a chain's
    // refusal), 300 characters each
    item("evaluator/error-values", [&] {
        Store store(unitStore(64u << 20, 1u << 20, spillRoot));
        SlicedExecutor exec(1);
        const std::string op(300, 'o'), chain(300, 'c');
        const std::string capped = "\xE2\x80\xA6(300 characters)";
        {
            Evaluator ev(store, exec);
            json form = {{"nodes",
                          {{"op", {{"type", "op"}, {"op", op}, {"opVersion", 1}}},
                           {"ch", {{"type", "chain"}, {"chain", chain}}}}}};
            ev.load(readGraph(store, form));
            for (const char* node : {"op", "ch"}) {
                Request rq;
                rq.node = node;
                TicketPtr tk = ev.request(rq);
                while (!tk->done() && exec.pump(64)) {
                }
                NodeStatus s = tk->status();
                const std::string want = std::string(256, node[0] == 'o' ? 'o' : 'c') + capped;
                bool found = false;
                for (const ErrorValue& v : s.errorValues) found |= v.value == want;
                t.check(tk->outcome() == Ticket::Outcome::Error && found,
                        std::string("a failure made without an OpError caps its values: ") + node +
                            " " + s.errorKey);
            }
        }
    });
}

} // namespace bineye::bitsmixer::test
