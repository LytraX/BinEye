// The session (session/session.h): the hosts' commands, file inputs by id, asynchronous requests
// and their completions, and malformed commands refused without harm (HOST.md, "Hostile input").
#include "check.h"
#include "graph_json.h"
#include "engine/list.h"
#include "session/session.h"

#include <chrono>
#include <condition_variable>
#include <functional>
#include <mutex>
#include <thread>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

SessionConfig sessionConfig(const std::string& spillRoot, bool sliced) {
    SessionConfig c;
    c.store.memoryBudget = 64u << 20;
    c.store.spillRoot = spillRoot;
    c.store.spillLimit = 1ull << 30;
    c.sliced = sliced;
    c.threads = 2;
    return c;
}

// Waits for `rid`'s completion, pumping a sliced session
bool waitFor(Session& s, uint64_t rid, Completion& out, int ms) {
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(ms);
    while (std::chrono::steady_clock::now() < deadline) {
        for (auto& c : s.takeCompletions()) {
            if (c.rid == rid) {
                out = std::move(c);
                return true;
            }
        }
        if (s.pump(16) == 0) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    return false;
}

std::string text(const Rope& r) {
    std::string s(static_cast<size_t>(r.size()), '\0');
    r.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
    return s;
}

// "aGVsbG8gd29ybGQ=" is "hello world"
json chainGraph() {
    return json::parse(R"({
      "nodes": {
        "in": { "type": "input", "value": { "file": "f1" } },
        "b64": { "type": "op", "op": "encode.base64.decode" },
        "rev": { "type": "op", "op": "bytes.order.reverse" }
      },
      "wires": [ { "from": "in.out", "to": "b64.in" }, { "from": "b64.out", "to": "rev.in" } ]
    })");
}

void chainDefaults(Tally& t, Session& s, const std::string& mode) {
    struct Scenario {
        const char* type;
        const char* form;
        const char* value;
        std::vector<std::string> expected;
    };
    const Scenario scenarios[] = {
        {"bytes", "hex", "002aff", {std::string("\0\x2a\xff", 3)}},
        {"text", "text", "hello", {"hello"}},
        {"number", "text", "0x2a", {std::string("\0\0\x08\0\x2a", 5)}},
        {"bool", "hex", "00", {std::string(1, '\0')}},
        {"list<bytes>", "text", "00 2A\r\nFF", {std::string("\0\x2a", 2), "\xff"}},
        {"list<text>", "text", "hello\r\n\rworld\n", {"hello", "", "world"}},
        {"list<number>",
         "text",
         "42\n43",
         {std::string("\0\0\x08\0\x2a", 5), std::string("\0\0\x08\0\x2b", 5)}},
        {"list<bool>", "text", "true\nfalse", {"\x01", std::string(1, '\0')}},
    };
    uint64_t rid = 50;
    for (const auto& scenario : scenarios) {
        json g = json::parse(R"({
          "chains": {"def": {"nodes": {"i": {"type":"chainInput", "port":"i1"}},
                             "outputs": [{"port":"o1", "from":"i.out"}]}},
          "nodes": {"instance": {"type":"chain", "chain":"def"}}
        })");
        auto& def = g["chains"]["def"];
        def["nodes"]["i"]["valueType"] = scenario.type;
        std::string type = scenario.type;
        if (type.rfind("list<", 0) == 0) {
            def["nodes"]["i"]["defaultFrom"] = "lines.out";
            def["nodes"]["constant"] = {
                {"type", "input"}, {"value", {{"valueType", "text"}, {"text", scenario.value}}}};
            def["nodes"]["lines"] = {{"type", "op"},
                                     {"op", "list.make.lines"},
                                     {"params", {{"itemType", type.substr(5, type.size() - 6)}}}};
            def["wires"] = {{{"from", "constant.out"}, {"to", "lines.in"}}};
        } else {
            def["nodes"]["i"]["default"] = {{scenario.form, scenario.value},
                                            {"valueType", scenario.type}};
        }
        def["outputs"][0]["valueType"] = scenario.type;
        const std::string name = "session " + mode + ": chain default " + scenario.type;
        try {
            s.command({{"cmd", "load"}, {"graph", g}});
            Request request;
            request.node = "instance";
            request.port = "o1";
            request.length = 4096;
            s.request(++rid, request, 0);
            Completion c;
            if (!waitFor(s, rid, c, 5000) || c.outcome != Ticket::Outcome::Value) {
                t.check(false, name + " produces a value");
                continue;
            }
            if (std::string_view(scenario.type).substr(0, 5) != "list<") {
                t.check(text(c.window) == scenario.expected[0], name);
                continue;
            }
            list::Reader list(c.window);
            std::vector<std::string> items;
            for (uint64_t i = 0; i < list.count(); ++i) items.push_back(text(list.itemRope(i)));
            t.check(items == scenario.expected, name);
        } catch (const std::exception& e) {
            t.check(false, name + ": " + e.what());
        }
    }
}

void groupFinishAfterEdit(Tally& t, const std::string& spillRoot) {
    enum class EditCase { Once, Probe, Lifted, Unrelated, SideParam };
    for (auto test : {EditCase::Once, EditCase::Probe, EditCase::Lifted, EditCase::Unrelated,
                      EditCase::SideParam}) {
        const bool lifted = test == EditCase::Lifted;
        const bool probe = test != EditCase::Once && !lifted;
        const bool remove = test != EditCase::Unrelated && test != EditCase::SideParam;
        Session s(sessionConfig(spillRoot, true));
        auto graph = json::parse(R"({
            "chains": {"def": {
                "nodes": {
                    "i": {"type":"chainInput","port":"i1","valueType":"bytes"},
                    "rev": {"type":"op","op":"bytes.order.reverse"},
                    "constant": {"type":"input","value":{"text":"abcd"}},
                    "side": {"type":"op","op":"bytes.order.reverse","params":{"unit":1}}
                },
                "wires": [
                    {"from":"i.out","to":"rev.in"},
                    {"from":"constant.out","to":"side.in"}
                ],
                "outputs": [
                    {"port":"o1","from":"rev.out","valueType":"bytes"},
                    {"port":"o2","valueType":"bytes"}
                ],
                "pair": {"from":"i1","to":"o1"}
            }},
            "nodes": {
                "source": {"type":"input","value":{"text":"abc"}},
                "g": {"type":"chain","chain":"def","repeat":{"until":"count","max":1}}
            },
            "wires": [{"from":"source.out","to":"g.i1"}]
        })");
        if (lifted) {
            graph["nodes"]["g"].erase("repeat");
            graph["nodes"]["chunks"] =
                json::parse(R"({"type":"op","op":"list.split.chunk","params":{"size":3}})");
            graph["wires"] = json::parse(R"([
                {"from":"source.out","to":"chunks.in"},
                {"from":"chunks.out","to":"g.i1"}
            ])");
        }
        s.command({{"cmd", "load"}, {"graph", graph}});
        Request request;
        request.node = probe ? "g/side" : "g";
        request.pass = probe ? 1 : 0;
        bool edited = false;
        EvaluatorHooks hooks;
        hooks.groupFinish = [&](const NodeId& node, bool finishingProbe, bool finishingLifted) {
            if (edited || node != "g" || finishingProbe != probe || finishingLifted != lifted)
                return;
            edited = true;
            if (remove) {
                graph["nodes"].erase("g");
                graph["wires"] = json::array();
            } else if (test == EditCase::SideParam) {
                graph["chains"]["def"]["nodes"]["side"]["params"]["unit"] = 2;
            } else {
                graph["nodes"]["other"] = {{"type", "input"}, {"value", {{"text", "independent"}}}};
            }
            s.command({{"cmd", "load"}, {"graph", graph}});
        };
        s.evaluator().setHooks(std::move(hooks));
        s.request(1, request, 0);
        Completion result;
        const bool got = waitFor(s, 1, result, 5000);
        if (test == EditCase::Unrelated) {
            t.check(edited && got && result.outcome == Ticket::Outcome::Value &&
                        text(result.window) == "dcba",
                    "session: a probe survives an unrelated edit before publication");
        } else {
            const char* name = lifted ? "lifted group" : probe ? "probe" : "whole group";
            t.check(edited && got && result.outcome == Ticket::Outcome::Stale,
                    std::string("session: an edited ") + name + " completes stale");
        }
        if (test == EditCase::SideParam) {
            s.request(2, request, 0);
            t.check(waitFor(s, 2, result, 5000) && result.outcome == Ticket::Outcome::Value &&
                        text(result.window) == "cdab",
                    "session: a probe reads the changed side branch after the old work finishes");
        }
    }
}

// Nothing the engine works out goes one call deeper with each node: a thread's stack holds a row of
// some hundred nodes at most (1 MB on Windows and in the browser)
void longRows(Tally& t, const std::string& spillRoot) {
    const int nodes = 1500;
    const json upper =
        json::parse(R"({"type":"op","op":"text.case.change","params":{"to":"upper"}})");
    for (const std::string kind : {"ops", "ops on a list", "chains on a list"}) {
        const bool chains = kind == "chains on a list";
        const char* in = chains ? ".i1" : ".in";
        const char* out = chains ? ".o1" : ".out";
        json graph = json::parse(R"({
            "chains": {"def": {
                "nodes": {"i": {"type":"chainInput","port":"i1","valueType":"text"}},
                "wires": [{"from":"i.out","to":"u.in"}],
                "outputs": [{"port":"o1","from":"u.out","valueType":"text"}]
            }},
            "nodes": {
                "a": {"type":"input","value":{"text":"b","valueType":"text"}},
                "lines": {"type":"op","op":"list.split.split"}
            },
            "wires": [{"from":"a.out","to":"lines.in"}]
        })");
        graph["chains"]["def"]["nodes"]["u"] = upper;
        std::string from = kind == "ops" ? "a.out" : "lines.out";
        for (int i = 0; i < nodes; ++i) {
            const std::string id = "n" + std::to_string(i);
            graph["nodes"][id] = chains ? json{{"type", "chain"}, {"chain", "def"}} : upper;
            graph["wires"].push_back({{"from", from}, {"to", id + in}});
            from = id + out;
        }
        Session s(sessionConfig(spillRoot, true));
        Request last;
        last.node = "n" + std::to_string(nodes - 1);
        auto given = [&](uint64_t rid) {
            s.request(rid, last, 0);
            Completion c;
            if (!waitFor(s, rid, c, 60'000) || c.outcome != Ticket::Outcome::Value)
                return std::string("no value");
            return text(c.window).substr(0, 1);
        };
        s.command({{"cmd", "load"}, {"graph", graph}});
        const std::string loaded = given(1);
        const json value{{"text", "c"}, {"valueType", "text"}};
        s.command({{"cmd", "edit"}, {"edit", {{"setInput", {{"node", "a"}, {"value", value}}}}}});
        const std::string edited = given(2);
        t.check(loaded == "B" && edited == "C", "session: a row of " + std::to_string(nodes) + " " +
                                                    kind + " gives " + loaded + ", " + edited);
    }
}

} // namespace

void runSessionTests(Tally& t, const std::string& spillRoot) {
    groupFinishAfterEdit(t, spillRoot);
    longRows(t, spillRoot);
#ifdef __EMSCRIPTEN__
    const bool modes[] = {true}; // no threads in the WebAssembly runner
#else
    const bool modes[] = {true, false};
#endif
    for (bool sliced : modes) {
        std::string mode = sliced ? "[sliced]" : "[threads]";
        Session s(sessionConfig(spillRoot, sliced));
        std::mutex m;
        int calls = 0;
        s.setListener([&] {
            std::lock_guard<std::mutex> l(m);
            ++calls;
        });
        const std::string b64 = "aGVsbG8gd29ybGQ=";
        // A file the host handed over: here a source over bytes in memory
        struct Bytes : ChunkSource {
            std::string b;
            uint64_t size() const override { return b.size(); }
            bool readAt(uint64_t o, uint8_t* d, size_t n) const override {
                if (o > b.size() || n > b.size() - o) return false;
                std::copy(b.begin() + static_cast<long>(o), b.begin() + static_cast<long>(o + n),
                          d);
                return true;
            }
        };
        auto file = std::make_shared<Bytes>();
        file->b = b64;
        s.addFile("f1", file, "16:1:stamp");
        t.check(s.fileCount() == 1, "session " + mode + ": a file registered");

        json r = s.command({{"cmd", "load"}, {"graph", chainGraph()}});
        t.check(r.value("generation", 0) == 1, "session " + mode + ": load gives generation 1");

        Request rq;
        rq.node = "rev";
        rq.offset = 0;
        rq.length = 64;
        s.request(7, rq, 99);
        Completion c;
        bool got = waitFor(s, 7, c, 10000);
        t.check(got && c.outcome == Ticket::Outcome::Value && text(c.window) == "dlrow olleh" &&
                    c.tag == 99 && c.size == 11,
                "session " + mode + ": a request completes with its window and its tag");
        {
            std::lock_guard<std::mutex> l(m);
            t.check(calls > 0, "session " + mode + ": the listener was called");
        }

        // An edit, then the status
        r = s.command(
            json::parse(R"({"cmd":"edit","edit":{"setBypass":{"node":"rev","bypass":true}}})"));
        t.check(r.value("generation", 0) == 2, "session " + mode + ": an edit gives generation 2");
        s.request(8, rq, 0);
        got = waitFor(s, 8, c, 10000);
        t.check(got && text(c.window) == "hello world",
                "session " + mode + ": bypass passes through");
        json st = s.command({{"cmd", "status"}});
        t.check(st["nodes"]["rev"].value("state", "") == "bypassed",
                "session " + mode + ": status names each node's state");

        // Repeat: the edit's form, and the facts in the completion and the status.
        // Reverse twice is the input: a hit by content, so pass 2 doesn't run.
        r = s.command(
            json::parse(R"({"cmd":"edit","edit":{"setBypass":{"node":"rev","bypass":false}}})"));
        r = s.command(json::parse(R"({"cmd":"edit","edit":{"setRepeat":{"node":"rev",
            "repeat":{"until":"count","max":2}}}})"));
        s.request(10, rq, 0);
        got = waitFor(s, 10, c, 10000);
        json facts = Session::repeatToJson(c.status.repeat);
        t.check(got && text(c.window) == "hello world" && c.status.repeat.on &&
                    facts.value("passes", 0) == 2 && facts.value("last", 0) == 2 &&
                    facts.value("stop", "") == "count" && facts["list"].size() == 2 &&
                    facts["list"][0].value("head", "") == "646c726f77206f6c6c6568",
                "session " + mode + ": a repeat's completion has its passes: " + facts.dump());
        st = s.command({{"cmd", "status"}});
        t.check(st["nodes"]["rev"].contains("repeat") &&
                    st["nodes"]["rev"]["repeat"].value("output", 0) == 2 &&
                    !st["nodes"]["b64"].contains("repeat"),
                "session " + mode + ": status has a repeating node's facts, only its");
        int badRepeat = 0;
        for (const char* e : {R"({"setRepeat":{"node":"rev","repeat":{"until":"often"}}})",
                              R"({"setRepeat":{"node":"rev","repeat":{"max":0}}})",
                              R"({"setRepeat":{"node":"rev","repeat":{"pass":"first"}}})",
                              R"({"setRepeat":{"node":"rev","repeat":{"times":3}}})",
                              R"({"setRepeat":{"node":"rev"}})"}) {
            try {
                s.command({{"cmd", "edit"}, {"edit", json::parse(e)}});
            } catch (const FormError&) {
                ++badRepeat;
            }
        }
        t.check(badRepeat == 5, "session " + mode + ": a malformed repeat is refused (" +
                                    std::to_string(badRepeat) + " of 5)");
        s.command(
            json::parse(R"({"cmd":"edit","edit":{"setRepeat":{"node":"rev","repeat":null}}})"));
        s.command(
            json::parse(R"({"cmd":"edit","edit":{"setBypass":{"node":"rev","bypass":true}}})"));

        // Several edits as one: one generation, or, with a bad one among them, none and nothing
        // done
        const uint64_t before = s.command({{"cmd", "status"}}).value("generation", uint64_t{0});
        r = s.command(json::parse(R"({"cmd":"edit","edits":[
            {"setBypass":{"node":"rev","bypass":false}},
            {"setRepeat":{"node":"rev","repeat":{"until":"count","max":2}}},
            {"setRepeat":{"node":"rev","repeat":null}},
            {"setBypass":{"node":"rev","bypass":true}}]})"));
        t.check(r.value("generation", uint64_t{0}) == before + 1,
                "session " + mode + ": several edits make one generation");
        int badEdits = 0;
        for (const char* e : {R"([])", R"({})", R"([{"setBypass":{"node":"rev","bypass":false}},
                                  {"setBypass":{"node":"rev"}}])"}) {
            try {
                s.command({{"cmd", "edit"}, {"edits", json::parse(e)}});
            } catch (const FormError&) {
                ++badEdits;
            }
        }
        st = s.command({{"cmd", "status"}});
        t.check(badEdits == 3 && st.value("generation", uint64_t{0}) == before + 1 &&
                    st["nodes"]["rev"].value("state", "") == "bypassed",
                "session " + mode + ": malformed edits change nothing");

        // An unknown node: an error completion, not a throw
        Request bad = rq;
        bad.node = "nope";
        s.request(9, bad, 0);
        got = waitFor(s, 9, c, 2000);
        t.check(got && c.outcome == Ticket::Outcome::Error &&
                    c.status.errorKey == "engine.errors.graphUnknownNode",
                "session " + mode + ": an unknown node completes as an error");

        // Malformed and refused commands throw, and the session goes on
        int refused = 0;
        for (
            const char* cmd :
            {R"({})", R"({"cmd":5})", R"({"cmd":"nope"})", R"({"cmd":"load"})",
             R"({"cmd":"load","graph":{"nodes":[]}})",
             R"({"cmd":"load","graph":{"nodes":{"a":{"type":"input","value":{"file":"zz"}}}}})",
             R"({"cmd":"edit","edit":{"setParam":{"node":1}}})",
             R"({"cmd":"load","graph":{"nodes":{"a":{"type":"op","op":"bytes.order.reverse","params":{"x":[1]}}}}})",
             R"({"cmd":"load","graph":{"nodes":{"a":{"type":"input","value":{"hex":"abc"}}}}})",
             R"({"cmd":"status","nodes":"rev"})"}) {
            try {
                s.command(json::parse(cmd));
            } catch (const FormError&) {
                ++refused;
            } catch (const OpError&) {
                ++refused;
            }
        }
        t.check(refused == 10, "session " + mode + ": 10 malformed commands refused, " +
                                   std::to_string(refused) + " were");
        // A cycle is the engine's refusal (OpError), with the graph unchanged
        try {
            s.command(json::parse(
                R"({"cmd":"edit","edit":{"connect":{"from":"rev.out","to":"b64.in"}}})"));
            t.check(false, "session " + mode + ": a cycle is refused");
        } catch (const OpError& e) {
            t.check(e.key("") == "engine.errors.graphPortTaken" ||
                        e.key("") == "engine.errors.graphCycle",
                    "session " + mode + ": a cycle (or a taken port) is refused");
        } catch (const FormError&) {
            t.check(false, "session " + mode + ": a cycle is the engine's refusal");
        }
        s.request(10, rq, 0);
        got = waitFor(s, 10, c, 10000);
        t.check(got && text(c.window) == "hello world",
                "session " + mode + ": requests still work after the refusals");

        // A paused prefix outlives the ticket that asked for it: the session drops each ticket as
        // it completes, and the next window goes on from the prefix instead of running it again
        {
            s.addFile("pre", std::make_shared<GeneratedSource>("base64", 256u << 20, 5), "pre:1");
            s.command(json::parse(R"({"cmd":"load","graph":{
                "nodes": { "in": { "type": "input", "value": { "file": "pre" } },
                           "b64": { "type": "op", "op": "encode.base64.decode" } },
                "wires": [ { "from": "in.out", "to": "b64.in" } ] } })"));
            Request p;
            p.node = "b64";
            p.length = 64 * 1024;
            s.request(20, p, 0);
            bool a = waitFor(s, 20, c, 10000) && c.outcome == Ticket::Outcome::Value;
            uint64_t runs1 = s.evaluator().counters("b64").runs;
            p.offset = 512 * 1024; // inside what the first run made, or just past it
            s.request(21, p, 0);
            bool b = waitFor(s, 21, c, 10000) && c.outcome == Ticket::Outcome::Value;
            uint64_t runs2 = s.evaluator().counters("b64").runs;
            t.check(a && b && runs1 == 1 && runs2 == 1,
                    "session " + mode + ": a second window of a prefix runs nothing again (runs " +
                        std::to_string(runs1) + ", then " + std::to_string(runs2) + ")");
            t.check(s.evaluator().status("b64").state == NodeState::Partial,
                    "session " + mode + ": the prefix stays paused (partial)");
            s.removeFile("pre");
        }

        // A cancel completes the request as cancelled
        s.addFile("big", std::make_shared<GeneratedSource>("base64", 1ull << 30, 3), "big:1");
        s.command(json::parse(R"({"cmd":"load","graph":{
            "nodes": { "in": { "type": "input", "value": { "file": "big" } },
                       "b64": { "type": "op", "op": "encode.base64.decode" },
                       "rev": { "type": "op", "op": "bytes.order.reverse" } },
            "wires": [ { "from": "in.out", "to": "b64.in" }, { "from": "b64.out", "to": "rev.in" } ] } })"));
        s.request(11, rq, 0);
        if (sliced) s.pump(2);
        t.check(s.cancel(11), "session " + mode + ": cancel finds the pending request");
        got = waitFor(s, 11, c, 5000);
        t.check(got && c.outcome == Ticket::Outcome::Cancelled,
                "session " + mode + ": a cancelled request completes as cancelled");
        t.check(!s.cancel(11), "session " + mode + ": a finished request can't be cancelled");
        t.check(s.removeFile("big") && !s.removeFile("big"), "session " + mode + ": remove a file");

        // A removed file's values leave the cache; one worked out from bytes in memory stays. While
        // the same file is open under another id, as two documents of it are, they stay
        {
            s.addFile("small", std::make_shared<GeneratedSource>("base64", 4096, 7), "small:1");
            s.addFile("small2", std::make_shared<GeneratedSource>("base64", 4096, 7), "small:1");
            s.command(json::parse(R"({"cmd":"load","graph":{
                "nodes": { "in": { "type": "input", "value": { "file": "small" } },
                           "b64": { "type": "op", "op": "encode.base64.decode" },
                           "rev": { "type": "op", "op": "bytes.order.reverse" },
                           "text": { "type": "input", "value": { "hex": "616263" } },
                           "own": { "type": "op", "op": "bytes.order.reverse" } },
                "wires": [ { "from": "in.out", "to": "b64.in" }, { "from": "b64.out", "to": "rev.in" },
                           { "from": "text.out", "to": "own.in" } ] } })"));
            Request whole;
            whole.node = "rev";
            s.request(30, whole, 0);
            const bool fromFile = waitFor(s, 30, c, 10000) && c.outcome == Ticket::Outcome::Value;
            whole.node = "own";
            s.request(31, whole, 0);
            const bool fromBytes = waitFor(s, 31, c, 10000) && c.outcome == Ticket::Outcome::Value;
            const size_t kept = s.evaluator().cache().count();
            s.removeFile("small2");
            Request kept2;
            kept2.node = "rev";
            s.request(33, kept2, 0);
            const bool stillThere = waitFor(s, 33, c, 10000) &&
                                    c.outcome == Ticket::Outcome::Value &&
                                    s.evaluator().counters("rev").runs == 1;
            s.removeFile("small");
            const size_t left = s.evaluator().cache().count();
            Request again;
            again.node = "own";
            s.request(32, again, 0);
            const bool stays = waitFor(s, 32, c, 10000) && c.outcome == Ticket::Outcome::Value &&
                               s.evaluator().counters("own").runs == 1;
            t.check(stillThere,
                    "session " + mode + ": another id of the same file keeps its values");
            t.check(fromFile && fromBytes && kept >= 3 && left >= 1 && left < kept && stays,
                    "session " + mode + ": a removed file's values leave the cache (" +
                        std::to_string(kept) + " values, then " + std::to_string(left) + ")");
        }

        {
            const auto body = json::parse(R"({
              "nodes": {
                "report": {"type":"input","value":{"pending":"report-output","valueType":"text"}},
                "size": {"type":"op","op":"bytes.measure.size"}
              },
              "wires":[{"from":"report.out","to":"size.in"}]
            })");
            s.command({{"cmd", "load"}, {"graph", body}});
            Request page;
            page.node = "report";
            page.length = 64;
            s.request(700, page, 0);
            Request measured = page;
            measured.node = "size";
            s.request(701, measured, 0);
            t.check(s.evaluator().status("report").state == NodeState::Waiting &&
                        !waitFor(s, 700, c, 10) &&
                        s.evaluator().status("size").state != NodeState::Done,
                    "session " + mode + ": a pending text input has no completed window");
            t.check(s.evaluator().waitIdle(5000) && s.pendingCount() == 2,
                    "session " + mode + ": nothing runs while an op waits for a pending input");
            const auto hex = "3c703e34323c2f703e";
            const auto hash = std::string(64, 'a');
            const auto id = "report-" + hash;
            s.command({{"cmd", "stageInput"},
                       {"id", id},
                       {"hash", hash},
                       {"at", 0},
                       {"hex", hex},
                       {"last", true}});
            const json ref = {{"content", {{"id", id}, {"hash", hash}}}, {"valueType", "text"}};
            s.command(
                {{"cmd", "edit"}, {"edit", {{"setInput", {{"node", "report"}, {"value", ref}}}}}});
            t.check(waitFor(s, 701, c, 5000) && c.outcome == Ticket::Outcome::Stale,
                    "session " + mode + ": the input's value ends a request that waited for it");
            s.request(701, measured, 0);
            t.check(waitFor(s, 701, c, 5000) && c.outcome == Ticket::Outcome::Value,
                    "session " + mode + ": an op that waited runs on the input's value");
            s.request(702, page, 0);
            t.check(waitFor(s, 702, c, 5000) && c.outcome == Ticket::Outcome::Value &&
                        text(c.window) == "<p>42</p>",
                    "session " + mode + ": a staged input resolves through its content reference");
            s.command({{"cmd", "releaseInput"}, {"id", id}});
            s.request(703, page, 0);
            t.check(waitFor(s, 703, c, 5000) && text(c.window) == "<p>42</p>",
                    "session " + mode + ": the graph retains accepted content");

            auto grouped = json::parse(R"({
              "nodes": {
                "source": {"type":"input","value":{"text":"abcd","valueType":"text"}},
                "caller": {"type":"chain","chain":"doc","repeat":{"until":"count","max":2}}
              },
              "wires":[{"from":"source.out","to":"caller.i1"}],
              "chains":{"doc":{
                "nodes":{
                  "i1":{"type":"chainInput","port":"i1","valueType":"text"},
                  "report":{"type":"input","value":{"error":"reportGrouped","valueType":"text"}}
                },
                "outputs":[{"port":"o1","from":"report.out","valueType":"text"}],
                "pair":{"from":"i1","to":"o1"}
              }}
            })");
            s.command({{"cmd", "load"}, {"graph", grouped}});
            page.node = "caller";
            page.port = "o1";
            s.request(704, page, 0);
            t.check(waitFor(s, 704, c, 5000) && c.outcome == Ticket::Outcome::Error &&
                        c.status.errorKey == "engine.errors.reportGrouped" &&
                        c.status.errorNode == "caller/report" &&
                        s.evaluator().status("caller").state == NodeState::Error,
                    "session " + mode + ": a repeating page fails with its inner Report error");
            grouped["chains"]["doc"]["nodes"]["report"]["value"] = {{"text", "<p>static</p>"},
                                                                    {"valueType", "text"}};
            s.command({{"cmd", "load"}, {"graph", grouped}});
            s.request(705, page, 0);
            t.check(waitFor(s, 705, c, 5000) && text(c.window) == "<p>static</p>",
                    "session " + mode + ": a static page can repeat");
            grouped["nodes"]["caller"]["bypass"] = true;
            s.command({{"cmd", "load"}, {"graph", grouped}});
            s.request(706, page, 0);
            t.check(waitFor(s, 706, c, 5000) && text(c.window) == "abcd",
                    "session " + mode + ": bypass wins over a repeating page");
        }

        // Chains: an instance's status follows the inner node that runs, an error names its inner
        // node, cancelNode cancels what's asked inside, and an edit of a definition is one
        // generation
        {
            s.addFile("big2", std::make_shared<GeneratedSource>("base64", 1ull << 30, 4), "big2:1");
            const char* def = R"({
                "nodes": { "i1": { "type": "chainInput", "port": "i1", "valueType": "bytes" },
                           "dec": { "type": "op", "op": "encode.base64.decode",
                                    "params": { "strict": true } },
                           "rev": { "type": "op", "op": "bytes.order.reverse" } },
                "wires": [ { "from": "i1.out", "to": "dec.in" },
                           { "from": "dec.out", "to": "rev.in" } ],
                "outputs": [ { "port": "o1", "from": "rev.out", "valueType": "bytes" } ] })";
            json g = json::parse(R"({
                "nodes": { "in": { "type": "input", "value": { "file": "big2" } },
                           "bad": { "type": "input", "value": { "text": "a!b=" } },
                           "n5": { "type": "chain", "chain": "sha256:d" },
                           "n6": { "type": "chain", "chain": "sha256:d" } },
                "wires": [ { "from": "in.out", "to": "n5.i1" },
                           { "from": "bad.out", "to": "n6.i1" } ] })");
            g["chains"]["sha256:d"] = json::parse(def);
            r = s.command({{"cmd", "load"}, {"graph", g}});
            uint64_t gen0 = r.value("generation", uint64_t{0});
            Request q;
            q.node = "n5";
            s.request(30, q, 0);
            json st5;
            for (int i = 0; i < 5000; ++i) {
                if (sliced)
                    s.pump(1);
                else
                    std::this_thread::sleep_for(std::chrono::milliseconds(1));
                st5 = s.command({{"cmd", "status"}, {"nodes", {"n5"}}})["nodes"]["n5"];
                if (st5.value("state", "") == "running" && st5.value("done", uint64_t{0}) > 0)
                    break;
            }
            // Its ring follows the inner node: that node's progress over the 1 GiB it reads
            t.check(st5.value("state", "") == "running" && st5.value("inner", "") == "n5/dec" &&
                        st5.value("innerOp", "") == "encode.base64.decode" &&
                        st5.value("total", uint64_t{0}) == (1ull << 30),
                    "session " + mode + ": a running instance names its inner node: " + st5.dump());
            json all = s.command({{"cmd", "status"}})["nodes"];
            t.check(all.contains("n5") && all.contains("n6") && !all.contains("n5/dec"),
                    "session " + mode + ": the status lists the sheet's nodes, instances too");
            json some = s.command({{"cmd", "status"}, {"nodes", {"n6"}}});
            t.check(some["nodes"].size() == 1 && some["nodes"].contains("n6") &&
                        some.value("generation", uint64_t{1}) == gen0,
                    "session " + mode + ": a status of some nodes has them alone: " + some.dump());
            json cn = s.command({{"cmd", "cancelNode"}, {"node", "n5"}});
            got = waitFor(s, 30, c, 5000);
            t.check(cn.value("cancelled", 0) == 1 && got && c.outcome == Ticket::Outcome::Cancelled,
                    "session " + mode + ": cancelNode on the instance cancels its request");
            t.check(
                s.command({{"cmd", "cancelNode"}, {"node", "n5/dec"}}).value("cancelled", 1) == 0,
                "session " + mode + ": nothing left to cancel inside");
            q.node = "n6";
            s.request(31, q, 0);
            got = waitFor(s, 31, c, 5000);
            json st6 = s.command({{"cmd", "status"}, {"nodes", {"n6"}}})["nodes"]["n6"];
            t.check(got && c.outcome == Ticket::Outcome::Error && c.status.errorNode == "n6/dec" &&
                        st6.value("state", "") == "error" &&
                        st6["error"].value("node", "") == "n6/dec" &&
                        st6["error"].value("key", "") ==
                            "encode.base64.decode.errors.invalidCharacter" &&
                        st6.value("innerOp", "") == "encode.base64.decode",
                    "session " + mode + ": an inner error names its path: " + st6.dump());
            // A group job's status: its progress by items, its passes, and an item's failure
            // with the item, then the inner node
            {
                json pg = json::parse(R"({
                    "nodes": { "in": { "type": "input", "value": { "file": "big2" } },
                               "chunks": { "type": "op", "op": "list.split.chunk",
                                           "params": { "size": 1024 } },
                               "words": { "type": "input", "value": { "text": "aGk=,!!,eW8=" } },
                               "split": { "type": "op", "op": "list.split.split",
                                          "opVersion": 1, "params": { "by": "separator" } },
                               "n7": { "type": "chain", "chain": "sha256:d" },
                               "n8": { "type": "chain", "chain": "sha256:d" },
                               "n9": { "type": "chain", "chain": "sha256:d",
                                       "repeat": { "until": "count", "max": 2 } },
                               "two": { "type": "input", "value": { "text": "YUdrPQ==" } } },
                    "wires": [ { "from": "in.out", "to": "chunks.in" },
                               { "from": "chunks.out", "to": "n7.i1" },
                               { "from": "words.out", "to": "split.in" },
                               { "from": "split.out", "to": "n8.i1" },
                               { "from": "two.out", "to": "n9.i1" } ] })");
                pg["chains"]["sha256:d"] = json::parse(def);
                s.command({{"cmd", "load"}, {"graph", pg}});
                Request gq;
                gq.node = "n7";
                s.request(40, gq, 0);
                json st7;
                for (int i = 0; i < 20000; ++i) {
                    if (sliced)
                        s.pump(1);
                    else
                        std::this_thread::sleep_for(std::chrono::milliseconds(1));
                    st7 = s.command({{"cmd", "status"}, {"nodes", {"n7"}}})["nodes"]["n7"];
                    if (st7.value("state", "") == "running" && st7.contains("lift") &&
                        st7["lift"].value("done", uint64_t{0}) > 0)
                        break;
                }
                t.check(st7.value("state", "") == "running" &&
                            st7["lift"].value("items", uint64_t{0}) == (1ull << 30) / 1024 &&
                            st7["lift"].value("done", uint64_t{0}) > 0,
                        "session " + mode +
                            ": a chain run per item gives its items done: " + st7.dump());
                s.command({{"cmd", "cancelNode"}, {"node", "n7"}});
                waitFor(s, 40, c, 5000);
                gq.node = "n8";
                s.request(41, gq, 0);
                got = waitFor(s, 41, c, 5000);
                json st8 = s.command({{"cmd", "status"}, {"nodes", {"n8"}}})["nodes"]["n8"];
                const json& v8 = st8["error"]["values"];
                t.check(got && c.outcome == Ticket::Outcome::Error &&
                            st8["error"].value("node", "") == "n8/dec" &&
                            v8.value("item", "") == "2" && v8.value("items", "") == "3" &&
                            st8.value("inner", "") == "n8/dec" &&
                            st8.value("innerOp", "") == "encode.base64.decode",
                        "session " + mode +
                            ": an item's failure names the item and its inner "
                            "node: " +
                            st8.dump());
                gq.node = "n9";
                s.request(42, gq, 0);
                got = waitFor(s, 42, c, 5000);
                json st9 = s.command({{"cmd", "status"}, {"nodes", {"n9"}}})["nodes"]["n9"];
                // Decode then Reverse: pass 2 decodes the reversed text, and fails; N times, so
                // that's the instance's error, naming the pass
                t.check(got && c.outcome == Ticket::Outcome::Error &&
                            st9["repeat"].value("passes", uint64_t{0}) == 2 &&
                            st9["repeat"].value("stop", "") == "error" &&
                            st9["error"].value("node", "") == "n9/dec" &&
                            st9["error"]["values"].value("pass", "") == "2",
                        "session " + mode +
                            ": a repeating chain gives its passes and the pass "
                            "that failed: " +
                            st9.dump());
                // A request on a node inside, for item 3
                Request iq;
                iq.node = "n8/dec";
                iq.item = 3;
                s.request(43, iq, 0);
                got = waitFor(s, 43, c, 5000);
                t.check(got && c.outcome == Ticket::Outcome::Value,
                        "session " + mode + ": a node inside a chain run per item, by its item");
                r = s.command({{"cmd", "load"}, {"graph", g}});
                gen0 = r.value("generation", uint64_t{0});
            }
            json next = json::parse(def);
            next["nodes"]["dec"]["params"]["strict"] = false;
            r = s.command({{"cmd", "edit"},
                           {"edit", {{"setChain", {{"hash", "sha256:d"}, {"chain", next}}}}}});
            t.check(
                r.value("generation", uint64_t{0}) == gen0 + 1,
                "session " + mode + ": a definition's edit re-expands its uses in one generation");
            for (const char* malformed :
                 {R"({"nodes":{"c":{"type":"chainInput","port":"i1","valueType":"bytes"}}})",
                  R"({"nodes":{"a/b":{"type":"op","op":"bytes.order.reverse"}}})"}) {
                bool rejected = false;
                try {
                    s.command({{"cmd", "load"}, {"graph", json::parse(malformed)}});
                } catch (const FormError& e) {
                    rejected = std::string(e.what()).size() > 8;
                }
                t.check(rejected, "session " + mode + ": a malformed sheet is rejected with words");
            }
            struct BadDefinition {
                const char* form;
                const char* detail;
                const char* expectedType = nullptr;
            };
            const BadDefinition badDefinitions[] = {
                {R"({"nodes":{"i":{"type":"chainInput","port":"i1","valueType":"list<record>"}}})",
                 "list<T>"},
                {R"({"wires":[]})", "nodes"},
                {R"({"nodes":{},"params":[{"id":"p1","targets":[3]}]})", "node.param"},
                {R"({"nodes":{},"outputs":[{"port":"o1","from":"a"}]})", "node.port"},
                {R"({"nodes":{"i":{"type":"chainInput","port":"i1","valueType":"number",
                    "default":{"text":"letters","valueType":"number"}}}})",
                 "invalid number", "number"},
                {R"({"nodes":{"i":{"type":"chainInput","port":"i1","valueType":"bool",
                    "default":{"hex":"02","valueType":"bool"}}}})",
                 "invalid bool", "bool"},
            };
            uint64_t invalidRequest = 100;
            for (const auto& [form, detail, expectedType] : badDefinitions) {
                json body = json::parse(R"({
                    "nodes": {
                        "broken":{"type":"chain","chain":"bad"},
                        "other":{"type":"input","value":{"text":"available"}}
                    }
                })");
                body["chains"]["bad"] = json::parse(form);
                s.command({{"cmd", "load"}, {"graph", body}});
                q.node = "broken";
                s.request(++invalidRequest, q, 0);
                bool answered = waitFor(s, invalidRequest, c, 5000);
                const auto& errors = c.status.errorValues;
                const auto hasValue = [&](const char* name, const char* value) {
                    return std::any_of(errors.begin(), errors.end(), [&](const auto& v) {
                        return v.name == name && v.value == value;
                    });
                };
                const auto hasDetail =
                    std::any_of(errors.begin(), errors.end(), [&](const auto& v) {
                        return v.name == "detail" && v.value.find(detail) != std::string::npos;
                    });
                const bool correctError =
                    expectedType ? c.status.errorKey == "engine.errors.chainDefaultInvalid" &&
                                       errors.size() == 2 && hasValue("port", "i1") &&
                                       hasValue("type", expectedType)
                                 : c.status.errorKey == "engine.errors.chainInvalid" && hasDetail;
                t.check(answered && c.outcome == Ticket::Outcome::Error && correctError,
                        "session " + mode + ": an invalid definition reports " + detail);
                q.node = "other";
                q.length = 64;
                s.request(++invalidRequest, q, 0);
                t.check(waitFor(s, invalidRequest, c, 5000) &&
                            c.outcome == Ticket::Outcome::Value && text(c.window) == "available",
                        "session " + mode + ": the independent input still gives its value");
            }
            s.removeFile("big2");
        }
        chainDefaults(t, s, mode);
        s.setListener({});
    }
}

} // namespace bineye::bitsmixer::test
