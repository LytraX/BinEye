// The session (session/session.h): the hosts' commands, file inputs by id, asynchronous requests
// and their completions, and malformed commands refused without harm (HOST.md, "Hostile input").
#include "check.h"
#include "graph_json.h"
#include "session/session.h"

#include <chrono>
#include <condition_variable>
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

} // namespace

void runSessionTests(Tally& t, const std::string& spillRoot) {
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

        // Repeat (task 123): the edit's form, and the facts in the completion and the status.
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
        s.setListener({});
    }
}

} // namespace bineye::bitsmixer::test
