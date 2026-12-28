// Lists and the run per item (bitsmixer-lists.md 2): the lifting rule on every op, from
// each op's own vectors, and the rule's edges.
//
// - The rule, generated: for every op whose main input takes a single value, three of its vector
//   cases that share their parameters and other inputs are made a list in that port; the
//   evaluator's run per item must give, on each output, a list of the three outputs, in order,
//   equal to three separate runs (runOp). An op that would give a list or a record per item
//   (Split, the parsers) must be refused, with the design's words. Each op's count is a report
//   line (`lift-rule`), compared between native and WebAssembly.
// - The edges: two lists paired and their length error; a single value with a list; an item
//   failing in the middle (the node stops and names it); an empty list; Skip; bypass and repeat on
//   a list; a wired parameter from a list; the refusals; the cache per item (an item changed runs
//   that item only); a 1 M-item list's cancel; the number value's reserved decimal kind.
// - Running total: each item is what Reduce gives for the list up to it.
#include "check.h"
#include "graph_json.h"
#include "engine/evaluator.h"
#include "engine/list.h"
#include "core/number.h"
#include "core/numeric.h"
#include "engine/run.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <iterator>
#include <map>
#include <random>
#include <string>
#include <thread>

namespace bineye::bitsmixer::test {

namespace {

using json = nlohmann::json;
using Bytes = std::vector<uint8_t>;

StoreConfig liftStore(uint64_t budget, const std::string& spillRoot) {
    StoreConfig c;
    c.memoryBudget = budget;
    c.spillRoot = spillRoot;
    c.spillLimit = 2ull << 30;
    return c;
}

std::shared_ptr<const InputValue> listInput(Store& store, ValueType item,
                                            const std::vector<Bytes>& items) {
    Bytes b = listBytes(item, items);
    return InputValue::ofRope(ropeFromBytes(store, b.data(), b.size()), VType::listOf(item));
}

void addInputNode(Graph& g, const std::string& id, std::shared_ptr<const InputValue> v) {
    Node n;
    n.id = id;
    n.kind = Node::Kind::Input;
    n.value = std::move(v);
    g.addNode(n);
}

void addOpNode(Graph& g, const std::string& id, const std::string& op, RawParams p = {}) {
    Node n;
    n.id = id;
    n.op = op;
    n.params = std::move(p);
    g.addNode(n);
}

struct Got {
    Ticket::Outcome outcome = Ticket::Outcome::Pending;
    Rope value;
    NodeStatus status;
};

Got ask(Evaluator& ev, const std::string& node, const std::string& port = "") {
    Request rq;
    rq.node = node;
    rq.port = port;
    TicketPtr tk = ev.request(rq);
    tk->wait(120000);
    Got g;
    g.outcome = tk->outcome();
    g.value = tk->window();
    g.status = tk->status();
    return g;
}

std::vector<Bytes> itemsOf(const Rope& v, ValueType* type = nullptr) {
    list::Reader r(v);
    if (type) *type = r.itemType();
    std::vector<Bytes> out;
    for (uint64_t i = 0; i < r.count(); ++i) out.push_back(r.itemBytes(i));
    return out;
}

std::string errorOf(const Got& g) {
    return g.status.errorKey;
}

std::string valueOf(const NodeStatus& s, const std::string& name) {
    for (auto& v : s.errorValues) {
        if (v.name == name) return v.value;
    }
    return "";
}

Bytes text(const std::string& s) {
    return Bytes(s.begin(), s.end());
}

int mainIndexOf(const OpSpec& s) {
    int from, to;
    if (s.bypassPair(from, to)) return from;
    return s.inputs.empty() ? -1 : 0;
}

// The lifting rule on one op, from its vectors: the lifted runs checked, or why it isn't run
struct RuleResult {
    std::string op;
    int groups = 0, items = 0;
    std::string skipped; // why the rule doesn't apply (no single-value input, ...)
    std::string refused; // the error a list into it is refused with
};

RuleResult liftRule(const OpVectors& ov, const std::string& spillRoot, Tally& t,
                    std::ofstream* report) {
    RuleResult res;
    res.op = ov.opId;
    const OpSpec* spec = findOp(ov.opId);
    if (!spec) return res;
    int mi = mainIndexOf(*spec);
    if (mi < 0) {
        res.skipped = "no input";
        return res;
    }
    const PortSpec& port = spec->inputs[static_cast<size_t>(mi)];
    if (port.takesList()) {
        res.skipped = "it takes a list whole";
        return res;
    }
    if (!listItemType(port.type)) {
        res.skipped = std::string("its input is a ") + valueTypeName(port.type);
        return res;
    }
    // The cases that give a value, grouped by everything but the main input
    std::map<std::string, std::vector<const VectorCase*>> groups;
    for (auto& vc : ov.cases) {
        if (!vc.errorKey.empty() || vc.budget) continue;
        auto in = vc.inputs.find(port.id);
        if (in == vc.inputs.end() || in->second.list || in->second.bytes.size() > (4u << 20))
            continue;
        json key = json::object();
        for (auto& [k, p] : vc.params) {
            key["p"][k] = {static_cast<int>(p.kind),
                           p.b,
                           p.i,
                           p.d,
                           p.s,
                           hexOf(p.bytes.data(), p.bytes.size())};
        }
        for (auto& [k, v] : vc.inputs) {
            if (k != port.id) key["i"][k] = hexOf(v.bytes.data(), v.bytes.size());
        }
        for (auto& [k, v] : vc.types) key["t"][k] = typeName(v);
        groups[key.dump()].push_back(&vc);
    }
    // The item type: the port's, or text when the vectors give the main input as text
    Store store(liftStore(512u << 20, spillRoot));
    SlicedExecutor exec(4, 64 * 1024);
    bool refusedOnce = false;
    for (auto& [key, cases] : groups) {
        std::vector<const VectorCase*> three;
        for (size_t k = 0; three.size() < 3; ++k) three.push_back(cases[k % cases.size()]);
        const VectorCase& first = *three[0];
        ValueType item = port.type;
        if (auto ty = first.types.find(port.id); ty != first.types.end()) item = ty->second.base;
        std::vector<Bytes> items;
        for (auto* vc : three) items.push_back(vc->inputs.at(port.id).bytes);
        // Three separate runs
        std::vector<std::vector<Bytes>> separate(spec->outputs.size());
        std::map<size_t, std::string> own; // an output's own error, in the first run that has one
        bool runsOk = true;
        for (auto* vc : three) {
            try {
                RunInputs in;
                for (auto& [k, v] : vc->inputs)
                    in[k] = ropeFromBytes(store, v.bytes.data(), v.bytes.size());
                RunOptions opt;
                opt.inputTypes = vc->types;
                RunResult r = runOp(store, *spec, vc->params, in, opt);
                for (auto& [p, failure] : r.failures) own.emplace(p, failure.first);
                for (size_t p = 0; p < r.outputs.size(); ++p)
                    separate[p].push_back(readRope(r.outputs[p]));
            } catch (const OpError&) {
                runsOk = false;
            }
        }
        if (!runsOk) continue;
        // The same as one run per item
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(g, "list", listInput(store, item, items));
        for (auto& [k, v] : first.inputs) {
            if (k == port.id) continue;
            VType ty = spec->inputIndex(k) >= 0
                           ? spec->inputs[static_cast<size_t>(spec->inputIndex(k))].type
                           : spec->param(k)->portType;
            if (auto f = first.types.find(k); f != first.types.end()) ty = f->second;
            addInputNode(g, "in_" + k,
                         InputValue::bytes(store, v.bytes.data(), v.bytes.size(), ty));
        }
        addOpNode(g, "op", ov.opId, first.params);
        for (auto& [k, v] : first.inputs) {
            if (k != port.id) g.connect({{"in_" + k, "out"}, {"op", k}});
        }
        try {
            g.connect({{"list", "out"}, {"op", port.id}});
        } catch (const OpError& e) {
            // Nothing but lists and records per item: refused, as the design says (2.1)
            std::string why = e.key("");
            bool expected =
                why == "engine.errors.listOfLists" || why == "engine.errors.listOfRecords";
            t.check(expected, ov.opId + ": a list into " + port.id + " is refused with " + why);
            res.refused = why;
            refusedOnce = true;
            break;
        }
        ev.load(g);
        bool ok = true;
        std::string detail;
        json shas = json::object();
        for (size_t p = 0; p < spec->outputs.size(); ++p) {
            const PortSpec& output = spec->outputs[p];
            Got got = ask(ev, "op", output.id);
            // An output that is a list or a record already has no value in a run per item, and the
            // others don't mind
            if (output.type == ValueType::List || output.type == ValueType::Record) {
                std::string why = errorOf(got);
                if (why != (output.type == ValueType::List ? "engine.errors.listOfLists"
                                                           : "engine.errors.listOfRecords")) {
                    ok = false;
                    detail = "output " + output.id + " isn't left out: " + why;
                }
                continue;
            }
            // An error of its own is that output's alone
            if (auto failure = own.find(p); failure != own.end()) {
                if (errorOf(got) != failure->second) {
                    ok = false;
                    detail = "output " + output.id + " doesn't fail with " + failure->second;
                }
                continue;
            }
            if (got.outcome != Ticket::Outcome::Value) {
                ok = false;
                detail = "output " + spec->outputs[p].id + ": " + errorOf(got);
                break;
            }
            ValueType type;
            std::vector<Bytes> list;
            try {
                list = itemsOf(got.value, &type);
            } catch (const OpError& e) {
                ok = false;
                detail = std::string("not a list: ") + e.what();
                break;
            }
            shas[spec->outputs[p].id] = sha256Hex(got.value);
            if (list != separate[p]) {
                ok = false;
                detail = "output " + spec->outputs[p].id + ": the items differ from the runs";
            }
            if (!got.status.lift.on || got.status.lift.items != 3) {
                ok = false;
                detail = "the facts: " + std::to_string(got.status.lift.items) + " items";
            }
        }
        t.check(ok, ov.opId + " / " + first.name +
                        ": a list of three gives the three runs' outputs" +
                        (detail.empty() ? "" : " (" + detail + ")"));
        if (ok) {
            ++res.groups;
            res.items += 3;
        }
        if (report && *report) {
            *report << json{{"op", "lift-rule"},
                            {"case", ov.opId + " / " + first.name},
                            {"result", shas},
                            {"checks", {{"lift", ok}}}}
                           .dump()
                    << "\n";
        }
    }
    if (!refusedOnce && res.groups == 0 && res.skipped.empty()) res.skipped = "no case to run";
    return res;
}

void edges(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    auto line = [&](const std::string& name, const json& result, bool ok) {
        if (report && *report)
            *report << json{{"op", "lift"},
                            {"case", name},
                            {"result", result},
                            {"checks", {{"ok", ok}}}}
                           .dump()
                    << "\n";
    };
    Store store(liftStore(512u << 20, spillRoot));
    SlicedExecutor exec(4, 64 * 1024);
    auto texts = [](std::initializer_list<const char*> l) {
        std::vector<Bytes> v;
        for (auto* s : l) v.push_back(text(s));
        return v;
    };

    // Two lists paired by position, and their lengths' error naming both
    {
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(g, "a", listInput(store, ValueType::Bytes, texts({"a1", "a2", "a3"})));
        addInputNode(g, "b", listInput(store, ValueType::Bytes, texts({"b1", "b2", "b3"})));
        addOpNode(g, "cat", "bytes.join.concat");
        g.connect({{"a", "out"}, {"cat", "a"}});
        g.connect({{"b", "out"}, {"cat", "b"}});
        ev.load(g);
        Got got = ask(ev, "cat");
        auto items =
            got.outcome == Ticket::Outcome::Value ? itemsOf(got.value) : std::vector<Bytes>{};
        bool ok = items == texts({"a1b1", "a2b2", "a3b3"});
        t.check(ok, "two lists pair by position (Concat): a1b1, a2b2, a3b3");
        line("two lists paired", {{"items", items.size()}}, ok);
        Edit e;
        e.kind = Edit::Kind::SetInput;
        e.nodeId = "b";
        e.input = listInput(store, ValueType::Bytes, texts({"b1", "b2"}));
        ev.edit(e);
        got = ask(ev, "cat");
        ok = errorOf(got) == "engine.errors.listLengths" && valueOf(got.status, "aCount") == "3" &&
             valueOf(got.status, "bCount") == "2" && valueOf(got.status, "a") == "a" &&
             valueOf(got.status, "b") == "b";
        t.check(ok, "lists of 3 and 2 items: listLengths naming both (" + errorOf(got) + ")");
        line("two lists, different lengths", {{"error", errorOf(got)}}, ok);
    }
    // A single value with a list: it applies to every item
    {
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(g, "a", listInput(store, ValueType::Bytes, texts({"x", "y", "z"})));
        addInputNode(g, "b", InputValue::bytes(store, reinterpret_cast<const uint8_t*>("!"), 1));
        addOpNode(g, "cat", "bytes.join.concat");
        g.connect({{"a", "out"}, {"cat", "a"}});
        g.connect({{"b", "out"}, {"cat", "b"}});
        ev.load(g);
        Got got = ask(ev, "cat");
        bool ok = got.outcome == Ticket::Outcome::Value &&
                  itemsOf(got.value) == texts({"x!", "y!", "z!"});
        t.check(ok, "a single value applies to every item: x!, y!, z!");
        line("a single value with a list", {}, ok);
    }
    // A wired parameter from a list: one of the lists, paired (XOR's key per item)
    {
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(g, "data", listInput(store, ValueType::Bytes, {{0x0F, 0x0F}, {0xF0}}));
        addInputNode(g, "keys", listInput(store, ValueType::Bytes, {{0x01}, {0xFF}}));
        addOpNode(g, "x", "bits.logic.xor");
        g.connect({{"data", "out"}, {"x", "in"}});
        bool wired = true;
        try {
            g.connect({{"keys", "out"}, {"x", "key"}});
        } catch (const OpError&) {
            wired = false;
        }
        if (wired) {
            ev.load(g);
            Got got = ask(ev, "x");
            bool ok = got.outcome == Ticket::Outcome::Value &&
                      itemsOf(got.value) == std::vector<Bytes>{{0x0E, 0x0E}, {0x0F}};
            t.check(ok, "a wired parameter from a list pairs with the input's items (XOR key)");
            line("a wired parameter from a list", {}, ok);
        }
    }
    // An item failing in the middle: the node stops and names it, with its range in the source
    {
        Evaluator ev(store, exec);
        Graph g;
        const char* src = "aGVsbG8=\n!!notbase64!!\nd29ybGQ=";
        addInputNode(g, "in",
                     InputValue::bytes(store, reinterpret_cast<const uint8_t*>(src),
                                       std::strlen(src), ValueType::Text));
        addOpNode(g, "split", "list.split.split");
        addOpNode(g, "dec", "encode.base64.decode", {{"strict", RawParam::ofBool(true)}});
        g.connect({{"in", "out"}, {"split", "in"}});
        g.connect({{"split", "out"}, {"dec", "in"}});
        ev.load(g);
        Got got = ask(ev, "dec");
        bool ok = got.outcome == Ticket::Outcome::Error &&
                  got.status.errorKey.rfind("encode.base64.decode.errors.", 0) == 0 &&
                  valueOf(got.status, "item") == "2" && valueOf(got.status, "items") == "3" &&
                  valueOf(got.status, "itemOffset") == "9" &&
                  valueOf(got.status, "itemLength") == "13" && got.status.errorNode == "dec";
        t.check(ok, "item 2 of 3 fails: the node's error names it, at 9 for 13 bytes (" +
                        got.status.errorKey + ", item " + valueOf(got.status, "item") + ")");
        line("an item failing in the middle", {{"error", got.status.errorKey}}, ok);
    }
    // An empty list: an empty list of the output's type
    {
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(g, "in", listInput(store, ValueType::Text, {}));
        addOpNode(g, "num", "bridge.text.to-number");
        g.connect({{"in", "out"}, {"num", "in"}});
        ev.load(g);
        Got got = ask(ev, "num");
        ValueType type = ValueType::Bytes;
        bool ok = got.outcome == Ticket::Outcome::Value && itemsOf(got.value, &type).empty() &&
                  type == ValueType::Number;
        t.check(ok, "an empty list of texts gives an empty list of numbers");
        line("an empty list", {}, ok);
    }
    // Skip: Text to number's Items that don't fit
    {
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(g, "in", listInput(store, ValueType::Text, texts({"1", "x", "3", "4 kg"})));
        addOpNode(g, "num", "bridge.text.to-number", {{"misfit", RawParam::ofString("skip")}});
        g.connect({{"in", "out"}, {"num", "in"}});
        ev.load(g);
        Got got = ask(ev, "num");
        std::vector<Bytes> items =
            got.outcome == Ticket::Outcome::Value ? itemsOf(got.value) : std::vector<Bytes>{};
        bool ok =
            items.size() == 2 && number::text(items[0]) == "1" && number::text(items[1]) == "3" &&
            got.status.lift.skipped == 2 && got.status.lift.skippedList.size() == 2 &&
            got.status.lift.skippedList[0].item == 2 && got.status.lift.skippedList[1].item == 4;
        list::Info info;
        if (ok) info = *list::readInfo(got.value);
        ok = ok && info.skipped == 2;
        t.check(ok,
                "Skip leaves items 2 and 4 out: 2 numbers, 2 skipped, listed with their positions");
        line("Skip", {{"items", items.size()}}, ok);
        // Stop (the default) names the first
        Edit e;
        e.kind = Edit::Kind::SetParam;
        e.nodeId = "num";
        e.param = "misfit";
        e.value = RawParam::ofString("stop");
        ev.edit(e);
        got = ask(ev, "num");
        ok = got.status.errorKey == "bridge.text.to-number.errors.notNumber" &&
             valueOf(got.status, "item") == "2";
        t.check(ok, "Stop names item 2 of 4");
        line("Stop", {{"error", got.status.errorKey}}, ok);
    }
    // Bypass on a list: the list passes through
    {
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(g, "in", listInput(store, ValueType::Bytes, texts({"abc", "de"})));
        addOpNode(g, "rev", "bytes.order.reverse");
        g.connect({{"in", "out"}, {"rev", "in"}});
        ev.load(g);
        Got got = ask(ev, "rev");
        bool ok =
            got.outcome == Ticket::Outcome::Value && itemsOf(got.value) == texts({"cba", "ed"});
        Edit e;
        e.kind = Edit::Kind::SetBypass;
        e.nodeId = "rev";
        e.flag = true;
        ev.edit(e);
        got = ask(ev, "rev");
        ok = ok && got.outcome == Ticket::Outcome::Value &&
             itemsOf(got.value) == texts({"abc", "de"});
        t.check(ok, "Reverse per item, then bypassed: the list passes through");
        line("bypass on a list", {}, ok);
    }
    // Repeat on a list: each pass runs on the whole list
    {
        Evaluator ev(store, exec);
        Graph g;
        // Two layers of Base64 on each item: until it fails, two passes count
        addInputNode(g, "in", listInput(store, ValueType::Bytes, texts({"WVdKag==", "WkdWbQ=="})));
        Node n;
        n.id = "dec";
        n.op = "encode.base64.decode";
        n.params = {{"strict", RawParam::ofBool(true)}};
        n.repeat = RepeatMode{};
        g.addNode(n);
        g.connect({{"in", "out"}, {"dec", "in"}});
        ev.load(g);
        Got got = ask(ev, "dec");
        bool ok = got.outcome == Ticket::Outcome::Value &&
                  itemsOf(got.value) == texts({"abc", "def"}) && got.status.repeat.last == 2;
        t.check(ok, "repeat on a list: two passes over both items, the third fails (last " +
                        std::to_string(got.status.repeat.last) + ")");
        line("repeat on a list", {{"last", got.status.repeat.last}}, ok);
    }
    // The refusals: a list per item, a record per item, a record into text
    {
        Graph g;
        addInputNode(g, "in", listInput(store, ValueType::Text, texts({"a,b", "c"})));
        addOpNode(g, "split", "list.split.split");
        addOpNode(g, "json", "parse.json.parse");
        std::string a, b;
        try {
            g.connect({{"in", "out"}, {"split", "in"}});
        } catch (const OpError& e) {
            a = e.key("");
        }
        try {
            g.connect({{"in", "out"}, {"json", "in"}});
        } catch (const OpError& e) {
            b = e.key("");
        }
        bool ok = a == "engine.errors.listOfLists" && b == "engine.errors.listOfRecords";
        t.check(ok, "Split on a list is refused (" + a + "), a parser on a list too (" + b + ")");
        line("refusals", {{"split", a}, {"parse", b}}, ok);
        // Downstream: a list reaching Split through another node is refused at the wire that makes
        // it
        Graph h;
        addInputNode(h, "in", listInput(store, ValueType::Text, texts({"a"})));
        addInputNode(
            h, "one",
            InputValue::bytes(store, reinterpret_cast<const uint8_t*>("x"), 1, ValueType::Text));
        addOpNode(h, "dec", "encode.url.decode");
        addOpNode(h, "split", "list.split.split");
        h.connect({{"dec", "out"}, {"split", "in"}});
        std::string c;
        try {
            h.connect({{"in", "out"}, {"dec", "in"}});
        } catch (const OpError& e) {
            c = e.key("");
        }
        t.check(
            c == "engine.errors.listOfLists",
            "a list that would reach Split through URL decode is refused at its wire (" + c + ")");
        line("refusal downstream", {{"error", c}}, c == "engine.errors.listOfLists");
    }
    // The cache per item: changing one item of a 100 k-item list runs that item only
    {
        Evaluator ev(store, exec);
        std::vector<Bytes> items;
        for (int i = 0; i < 100000; ++i) items.push_back(text("a%20" + std::to_string(i)));
        Graph g;
        addInputNode(g, "in", listInput(store, ValueType::Bytes, items));
        addOpNode(g, "dec", "encode.url.decode");
        g.connect({{"in", "out"}, {"dec", "in"}});
        ev.load(g);
        Got first = ask(ev, "dec");
        items[50000] = text("changed%21");
        Edit e;
        e.kind = Edit::Kind::SetInput;
        e.nodeId = "in";
        e.input = listInput(store, ValueType::Bytes, items);
        ev.edit(e);
        Got second = ask(ev, "dec");
        auto out =
            second.outcome == Ticket::Outcome::Value ? itemsOf(second.value) : std::vector<Bytes>{};
        bool ok = first.outcome == Ticket::Outcome::Value && out.size() == 100000 &&
                  out[50000] == text("changed!") && out[49999] == text("a 49999") &&
                  second.status.lift.reused == 99999;
        t.check(ok, "one item of 100,000 changed: " + std::to_string(second.status.lift.reused) +
                        " found by their key, 1 run");
        line("the cache per item", {{"reused", second.status.lift.reused}}, ok);
    }
    // The number value's kind byte: 2 (a decimal) is reserved, refused by every reader
    {
        number::ReadResult r = number::read(Bytes{2, 0, 64, 0, 0, 0, 0, 0, 0, 0, 0, 0});
        number::ReadResult r9 = number::read(Bytes{9, 0, 8, 0, 1});
        bool ok = r.why == "numberKind" && r.kind == 2 && r9.why == "numberKind" &&
                  number::text(Bytes{2, 0, 64, 0, 0, 0, 0, 0, 0, 0, 0, 0}) == "?";
        t.check(ok,
                "a number of kind 2 (decimal, reserved) or 9 is refused, never read as another");
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(
            g, "in",
            listInput(store, ValueType::Number,
                      {number::writeFloat(1.5), Bytes{2, 0, 64, 0, 0, 0, 0, 0, 0, 0, 0, 0}}));
        addOpNode(g, "fmt", "format.json.format");
        g.connect({{"in", "out"}, {"fmt", "in"}});
        ev.load(g);
        Got got = ask(ev, "fmt");
        bool fmt = got.status.errorKey == "engine.errors.numberKind";
        t.check(fmt, "Format JSON of a list with a decimal-kind number refuses it (" +
                         got.status.errorKey + ")");
        line("the reserved decimal kind", {{"error", got.status.errorKey}}, ok && fmt);
    }
}

// A list whose stride's last item wraps past 2^64 (CI run 45805518698's fuzz finding,
// crash-5a18df10f054b539a40bf51aab65b125385be4b9 on list.choose.unique): 256 items of stride 2^56,
// the last 2^56 long, in a 1-byte payload. base + 255 x stride + lastLength is 2^64, which wrapped
// to 0 and passed readInfo's "the items end inside the payload", so item 255 asked for 2^56 + 1
// bytes (ASan's allocation-size-too-big). The fuzzer's input is kept whole: its first byte is the
// target's cut (fuzz_op.cpp), the rest the list value. Every op with a list input refuses it as
// listInvalid, as they all read lists through list::Reader.
void wrappedStride(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    static const char* kCrash =
        "f9ce424d4c310100012a00010000000000000100000000000000000000000000000100000000000000"
        "00000000000000000148000000480a0048484848484848487a";
    Bytes crash;
    for (const char* p = kCrash; p[0] && p[1]; p += 2) {
        crash.push_back(static_cast<uint8_t>(std::stoi(std::string(p, 2), nullptr, 16)));
    }
    Store store(liftStore(64u << 20, spillRoot));
    Rope value = ropeFromBytes(store, crash.data() + 1, crash.size() - 1);
    bool refused = !list::readInfo(value);
    t.check(crash.size() == 66 && refused,
            "a stride whose last item ends at 2^64 isn't a list (readInfo refuses it)");
    auto line = [&](const std::string& name, const json& result, bool ok) {
        if (report && *report) {
            *report << json{{"op", "lift"},
                            {"case", name},
                            {"result", result},
                            {"checks", {{"ok", ok}}}}
                           .dump()
                    << "\n";
        }
    };
    line("a stride wrapping past 2^64", {{"refused", refused}}, refused);
    int ops = 0;
    for (const OpSpec& spec : opTable()) {
        if (spec.inputs.empty() || spec.inputs[0].type != ValueType::List) continue;
        RunInputs in{{spec.inputs[0].id, value}};
        std::string e;
        try {
            runOp(store, spec, {}, in, RunOptions{});
        } catch (const OpError& err) {
            e = err.id().name;
        } catch (const std::exception& err) {
            e = std::string("other: ") + err.what();
        }
        // An op with a second input that's missing may say so first; never anything else
        bool ok = e == "listInvalid" ||
                  (spec.inputs.size() > 1 && !e.empty() && e.rfind("other: ", 0) != 0);
        t.check(ok, spec.id + " refuses the wrapped stride (" + e + ")");
        ++ops;
    }
    t.check(ops >= 10, "the ops with a list input: " + std::to_string(ops));
    std::printf("wrapped stride: %d ops with a list input refuse it\n", ops);
}

// PBKDF2 per item at its defaults, under a time limit (the `list` target's timeout,
// timeout-28f96aabbc6d2ad6b9e5b7335a13bd8891a94433, 115 s under AddressSanitizer). The fuzzer's
// 18 bytes made Split by lines (one item: no newline), Join, and PBKDF2 per item with Whirlpool
// and its other parameters at their defaults, as fuzz_list.cpp never sets a wirable one: 600,000
// iterations, about 1 s natively, twice (the node and the target's separate run). That's PBKDF2's
// design, with progress and a cancel; the target now gives the node and its separate runs the
// engine's 1 s time limit, as fuzz_op.cpp does. Here, the same graph under a 50 ms limit ends as
// "time", soon after it.
void slowPerItem(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    // mode (by lines), separator, Join's separator, the op, Whirlpool, then the input
    static const uint8_t kTimeout[] = {0x01, 0x03, 0x62, 0x2c, 0xd3, 0xd3, 0xfe, 0x7e, 0x00,
                                       0x61, 0xac, 0x62, 0x2c, 0x2c, 0x07, 0x2e, 0x63, 0x2c};
    Store store(liftStore(64u << 20, spillRoot));
    SlicedExecutor exec(2, 1024);
    Evaluator ev(store, exec);
    Graph g;
    addInputNode(g, "in",
                 InputValue::bytes(store, kTimeout + 7, sizeof kTimeout - 7, ValueType::Bytes));
    addOpNode(g, "split", "list.split.split",
              {{"by", RawParam::ofString("lines")}, {"keepEmpty", RawParam::ofBool(false)}});
    Node x;
    x.id = "x";
    x.op = "kdf.pbkdf2.derive";
    x.params = {{"hash", RawParam::ofString("whirlpool")}};
    x.limits.timeMs = LimitOverride::of(50);
    g.addNode(x);
    g.connect({{"in", "out"}, {"split", "in"}});
    g.connect({{"split", "out"}, {"x", "in"}});
    ev.load(g);
    auto t0 = std::chrono::steady_clock::now();
    Got got = ask(ev, "x");
    auto ms =
        std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0)
            .count();
    bool time = got.status.errorKey == "engine.errors.limitTime" || got.status.cutLimit == "time";
    bool ok = got.outcome == Ticket::Outcome::Error && time && ms < 5000;
    t.check(ok, "PBKDF2-Whirlpool per item at 600,000 iterations ends at a 50 ms limit (" +
                    got.status.errorKey + ", " + std::to_string(ms) + " ms)");
    if (report && *report) {
        *report << json{{"op", "lift"},
                        {"case", "PBKDF2 per item past its time limit"},
                        {"result", {{"error", got.status.errorKey}}},
                        {"checks", {{"ok", ok}}}}
                       .dump()
                << "\n";
    }
    std::printf("PBKDF2 per item past its time limit: %s in %lld ms\n", got.status.errorKey.c_str(),
                static_cast<long long>(ms));
}

// A list into an input that accepts one isn't run per item (the `list` target's finding on PEM
// encode, whose Bytes input accepts a list): the fuzzer's 19 bytes made Split by lines (one item of
// bytes: the input isn't UTF-8) and PEM encode after it, and the target read PEM encode's text as a
// list. The node is one run of the whole list: one PEM block, text, not a list.
void wholeListInput(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    // mode (by lines), separator, Join's separator, the op, PEM encode's line ends, then the input
    static const uint8_t kCrash[] = {0x01, 0x72, 0x66, 0x63, 0x39, 0x32, 0x34, 0x66, 0x6d, 0x77,
                                     0x77, 0x77, 0x02, 0x69, 0x22, 0x5d, 0x00, 0x73, 0x8a};
    Store store(liftStore(64u << 20, spillRoot));
    SlicedExecutor exec(2, 1024);
    Evaluator ev(store, exec);
    Graph g;
    addInputNode(g, "in",
                 InputValue::bytes(store, kCrash + 6, sizeof kCrash - 6, ValueType::Bytes));
    addOpNode(g, "split", "list.split.split",
              {{"by", RawParam::ofString("lines")}, {"keepEmpty", RawParam::ofBool(false)}});
    addOpNode(g, "pem", "encode.pem.encode");
    g.connect({{"in", "out"}, {"split", "in"}});
    g.connect({{"split", "out"}, {"pem", "in"}});
    ev.load(g);
    Got split = ask(ev, "split");
    Got got = ask(ev, "pem");
    auto bytesOf = [](const Rope& r) {
        Bytes b(static_cast<size_t>(r.size()));
        if (!b.empty()) r.read(0, b.size(), b.data());
        return b;
    };
    Bytes text = bytesOf(got.value);
    // The same as one run of PEM encode on the whole list
    Bytes alone;
    try {
        RunOptions o;
        o.inputTypes["in"] = VType::listOf(ValueType::Bytes);
        alone = bytesOf(
            runOp(store, *findOp("encode.pem.encode"), {}, {{"in", split.value}}, o).outputs.at(0));
    } catch (const OpError&) {
    }
    const std::string begin = "-----BEGIN CERTIFICATE-----\n";
    bool ok = got.outcome == Ticket::Outcome::Value && !got.status.lift.on &&
              !list::readInfo(got.value) && text.size() > begin.size() &&
              std::equal(begin.begin(), begin.end(), text.begin()) && text == alone;
    t.check(ok,
            "a list into PEM encode is taken whole: one PEM block, its separate run on the list");
    if (report && *report) {
        *report << json{{"op", "lift"},
                        {"case", "a list into an input that accepts one, taken whole"},
                        {"result", {{"bytes", text.size()}}},
                        {"checks", {{"ok", ok}}}}
                       .dump()
                << "\n";
    }
    std::printf("a list into PEM encode, taken whole: %zu bytes of text\n", text.size());
}

// A 1 M-item list's cancel: Split a 1 M-line text, URL decode each; the run goes in slices between
// items, and a cancel lands at the next one
void bigCancel(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    Store store(liftStore(512u << 20, spillRoot));
    SlicedExecutor exec(1, 256 * 1024);
    Evaluator ev(store, exec);
    std::string big;
    big.reserve(9u << 20);
    for (int i = 0; i < 1000000; ++i) big += "x%41" + std::to_string(i % 10) + "\n";
    Graph g;
    addInputNode(g, "in",
                 InputValue::bytes(store, reinterpret_cast<const uint8_t*>(big.data()), big.size(),
                                   ValueType::Text));
    addOpNode(g, "split", "list.split.split");
    addOpNode(g, "dec", "encode.url.decode");
    g.connect({{"in", "out"}, {"split", "in"}});
    g.connect({{"split", "out"}, {"dec", "in"}});
    ev.load(g);
    Request rq;
    rq.node = "dec";
    TicketPtr tk = ev.request(rq);
    double longest = 0;
    NodeStatus mid;
    for (int k = 0; k < 400; ++k) {
        auto t0 = std::chrono::steady_clock::now();
        exec.pump(1);
        double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0)
                        .count();
        longest = std::max(longest, ms);
        mid = ev.status("dec");
        if (mid.lift.done > 20000) break;
    }
    auto c0 = std::chrono::steady_clock::now();
    tk->cancel();
    size_t after = exec.pump(1000);
    double cancelMs =
        std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - c0).count();
    NodeStatus s = ev.status("dec");
    bool ok = mid.lift.on && mid.lift.items == 1000000 && mid.lift.done > 0 &&
              mid.lift.done < 1000000 && mid.state == NodeState::Running &&
              tk->outcome() == Ticket::Outcome::Cancelled && after == 0 &&
              s.state == NodeState::Cancelled;
    t.check(ok, "a 1 M-item run: " + std::to_string(mid.lift.done) + " of " +
                    std::to_string(mid.lift.items) + " items as it runs; a cancel lands at once (" +
                    std::to_string(cancelMs) + " ms), nothing runs after it; longest slice " +
                    std::to_string(longest) + " ms");
    std::printf(
        "lift: 1 M items, %llu done when cancelled, cancel %.2f ms, longest slice %.2f ms\n",
        static_cast<unsigned long long>(mid.lift.done), cancelMs, longest);
    if (report && *report)
        *report << json{{"op", "lift"},
                        {"case", "a 1 M-item list's cancel"},
                        {"result", {{"items", mid.lift.items}}},
                        {"checks", {{"ok", ok}}}}
                       .dump()
                << "\n";
}

void sourceItems(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    constexpr size_t chunkSize = 16384;
    constexpr size_t orderedCount = 512, orderedItemSize = 16;
    Bytes bytes(chunkSize * 6);
    GeneratedSource::fill("mix", 19, 0, bytes.data(), bytes.size());
    const auto path = (std::filesystem::path(spillRoot) / "lift-source.bin").generic_string();
    {
        std::ofstream file(path, std::ios::binary);
        file.write(reinterpret_cast<const char*>(bytes.data()),
                   static_cast<std::streamsize>(orderedCount * orderedItemSize));
        if (!file) throw std::runtime_error("could not write the lift fixture");
    }

    // "recency": items in chunks 0, 1, 2, 3, 0, 4, 0 over the walk's four slots. The least
    // recently used slot goes first, so chunk 4 takes chunk 1's slot and the last item finds chunk
    // 0 still held: 5 loads. First in, first out would drop chunk 0 for chunk 4 and load it again
    // (6)
    constexpr size_t recencyChunks[] = {0, 1, 2, 3, 0, 4, 0};
    for (std::string mode :
         {"generated", "file", "alternating", "cycling", "straddling", "recency"}) {
        const bool recency = mode == "recency";
        const size_t count = mode == "straddling" ? 2048
                             : recency            ? std::size(recencyChunks)
                                                  : orderedCount;
        const size_t itemSize = mode == "straddling" ? 17 : orderedItemSize;
        const size_t cycle = mode == "cycling" ? 6 : mode == "alternating" ? 2 : 1;
        const size_t sourceSize = recency     ? 5 * chunkSize
                                  : cycle > 1 ? cycle * chunkSize
                                              : count * itemSize;
        StoreConfig cfg = liftStore(256u << 10, spillRoot);
        cfg.chunkSize = chunkSize;
        Store store(cfg);
        SlicedExecutor exec(1, 4096);
        auto source = mode == "file"
                          ? InputValue::file(store, path, "lift-source")
                          : InputValue::source(
                                store, std::make_shared<GeneratedSource>("mix", sourceSize, 19),
                                "lift-source");
        if (!source) throw std::runtime_error("could not open the lift fixture");

        std::vector<Bytes> items;
        auto slicedList = [&](size_t adjustment) {
            ChunkSink sink(store);
            sink.appendShared(source->rope);
            list::Builder builder(store, sink, ValueType::Bytes, list::kSource);
            items.clear();
            for (size_t i = 0; i < count; ++i) {
                const size_t offset =
                    recency ? recencyChunks[i] * chunkSize + i * itemSize
                            : (i % cycle) * chunkSize + ((i + adjustment) % count) * itemSize;
                builder.add(offset, itemSize);
                items.emplace_back(bytes.begin() + static_cast<ptrdiff_t>(offset),
                                   bytes.begin() + static_cast<ptrdiff_t>(offset + itemSize));
            }
            builder.finish();
            return InputValue::ofRope(sink.finish(), VType::listOf(ValueType::Bytes));
        };
        auto residentSources = [&] {
            size_t resident = 0;
            for (size_t i = 0; i < source->rope.pieceCount(); ++i)
                resident += source->rope.piece(i).chunk->resident();
            return resident;
        };
        auto graph = [&](std::shared_ptr<const InputValue> input) {
            Graph g;
            addInputNode(g, "list", std::move(input));
            addOpNode(g, "encode", "encode.base64.encode");
            g.connect({{"list", "out"}, {"encode", "in"}});
            return g;
        };

        Evaluator ev(store, exec);
        ev.load(graph(slicedList(0)));
        const auto before = store.stats().sourceReloads;
        Request rq;
        rq.node = "encode";
        auto tk = ev.request(rq);
        size_t maxHeld = 0;
        bool ok = true;
        if (!recency) {
            // A run cancelled part way through lets every chunk go
            while (!tk->done() && ev.status(rq.node).lift.done < count / 4 && exec.pump(1)) {
                maxHeld = std::max(maxHeld, residentSources());
            }
            ok = !tk->done() && maxHeld > 0 && maxHeld <= 4;
            tk->cancel();
            exec.pump(1);
            ok = ok && tk->outcome() == Ticket::Outcome::Cancelled && residentSources() == 0;
        } else {
            tk->cancel();
            exec.pump(1);
        }

        const auto restart = store.stats().sourceReloads;
        tk = ev.request(rq);
        while (!tk->done() && exec.pump(1)) {
            maxHeld = std::max(maxHeld, residentSources());
        }
        const auto value = tk->window();
        const auto loads = store.stats().sourceReloads - restart;
        const size_t expectedLoads = mode == "cycling" ? count
                                     : recency         ? 5
                                                       : (sourceSize + chunkSize - 1) / chunkSize;
        ok = ok && tk->outcome() == Ticket::Outcome::Value && residentSources() == 0 &&
             maxHeld <= 4 && loads == expectedLoads;
        if (mode == "generated" || mode == "file") ok = ok && restart - before == 1;

        if (mode == "generated" && tk->outcome() == Ticket::Outcome::Value) {
            const auto orderedItems = items;
            Edit edit;
            edit.kind = Edit::Kind::SetInput;
            edit.nodeId = "list";
            edit.input = slicedList(1);
            ev.edit(edit);
            const auto reusedFrom = store.stats().sourceReloads;
            const auto reused = ask(ev, rq.node);
            ok = ok && reused.outcome == Ticket::Outcome::Value &&
                 reused.status.lift.reused == count &&
                 store.stats().sourceReloads - reusedFrom == 1 && residentSources() == 0;
            if (reused.outcome == Ticket::Outcome::Value) {
                auto expected = itemsOf(value);
                std::rotate(expected.begin(), expected.begin() + 1, expected.end());
                ok = ok && itemsOf(reused.value) == expected;
            }
            items = orderedItems;
        }

        SlicedExecutor wholeExec(1, 4096);
        Evaluator whole(store, wholeExec);
        whole.load(graph(listInput(store, ValueType::Bytes, items)));
        const auto expected = ask(whole, rq.node);
        ok = ok && expected.outcome == Ticket::Outcome::Value &&
             itemsOf(value) == itemsOf(expected.value) && store.stats().peak <= cfg.memoryBudget;
        t.check(ok, "lift reads and releases source items: " + mode);
        if (report && *report)
            *report << json{{"op", "lift"},
                            {"case", "source items: " + mode},
                            {"result", {{"items", count}, {"loads", loads}, {"maxHeld", maxHeld}}},
                            {"checks", {{"ok", ok}}}}
                           .dump()
                    << "\n";
    }
}

void itemKeyDeadline(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    constexpr size_t chunkSize = 16384;
    struct SlowSource : ChunkSource {
        uint64_t size() const override { return 2 * chunkSize; }
        bool readAt(uint64_t, uint8_t* dst, size_t n) const override {
            std::this_thread::sleep_for(std::chrono::milliseconds(30));
            std::memset(dst, 'a', n);
            return true;
        }
    };
    auto cfg = liftStore(256u << 10, spillRoot);
    cfg.chunkSize = chunkSize;
    Store store(cfg);
    SlicedExecutor exec(4);
    Evaluator ev(store, exec);
    Graph g;
    auto source = std::make_shared<SlowSource>();
    addInputNode(g, "in", InputValue::source(store, source, "slow source"));
    addOpNode(g, "chunk", "list.split.chunk", {{"size", RawParam::ofString("32768")}});
    Node encode;
    encode.id = "encode";
    encode.op = "encode.base64.encode";
    encode.limits.timeMs = LimitOverride::of(10);
    g.addNode(encode);
    g.connect({{"in", "out"}, {"chunk", "in"}});
    g.connect({{"chunk", "out"}, {"encode", "in"}});
    ev.load(g);
    const auto got = ask(ev, "encode");
    const auto& values = got.status.errorValues;
    const auto has = [&](const char* name, const char* value) {
        return std::any_of(values.begin(), values.end(),
                           [&](const auto& v) { return v.name == name && v.value == value; });
    };
    const bool ok = got.outcome == Ticket::Outcome::Error &&
                    got.status.errorKey == "engine.errors.limitTime" && has("item", "1") &&
                    has("items", "1");
    t.check(ok, "the time limit while hashing an item names the item");
    if (report && *report)
        *report << json{{"op", "lift"},
                        {"case", "an item's key past its time limit"},
                        {"result", {{"error", got.status.errorKey}}},
                        {"checks", {{"ok", ok}}}}
                       .dump()
                << "\n";
}

} // namespace

// A parameter's port that accepts `list` (PEM encode's Label) takes a list whole, as an input that
// accepts one does; a port without it (XOR's Key) runs the op per item. The typing's verdicts are
// the page's too (list-types.ts, lists.test.ts: the same cases)
void paramPortLists(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    auto line = [&](const std::string& name, const json& result, bool ok) {
        if (report && *report)
            *report << json{{"op", "lift"},
                            {"case", name},
                            {"result", result},
                            {"checks", {{"ok", ok}}}}
                           .dump()
                    << "\n";
    };
    Store store(liftStore(512u << 20, spillRoot));
    SlicedExecutor exec(4, 64 * 1024);
    auto has = [](const std::vector<std::string>& v, const char* s) {
        return std::find(v.begin(), v.end(), s) != v.end();
    };
    const std::string one = "-----BEGIN A-----\nAQID\n-----END A-----\n";
    const std::string two = one + "-----BEGIN B C-----\nBAU=\n-----END B C-----\n";
    auto label = [&](const char* s) {
        return InputValue::bytes(store, reinterpret_cast<const uint8_t*>(s), std::strlen(s),
                                 ValueType::Text);
    };
    // A single value into the port: as before, the wire wins
    {
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(g, "der", InputValue::bytes(store, Bytes{1, 2, 3}.data(), 3));
        addInputNode(g, "lab", label("A"));
        addOpNode(g, "pem", "encode.pem.encode", {{"label", RawParam::ofString("TYPED")}});
        g.connect({{"der", "out"}, {"pem", "in"}});
        g.connect({{"lab", "out"}, {"pem", "label"}});
        ev.load(g);
        const Typing& ty = g.typing(*g.node("pem"));
        Got got = ask(ev, "pem");
        bool ok = ty.ok && !ty.lifted && ty.listParams.empty() &&
                  got.outcome == Ticket::Outcome::Value && readRope(got.value) == text(one);
        t.check(ok, "a text into PEM encode's Label: one block under it, not lifted");
        line("param port: a single value", {{"lifted", ty.lifted}}, ok);
    }
    // A list into the port that accepts one: taken whole, paired with the list of blocks
    {
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(g, "ders", listInput(store, ValueType::Bytes, {Bytes{1, 2, 3}, Bytes{4, 5}}));
        addInputNode(g, "labs", listInput(store, ValueType::Text, {text("A"), text("B C")}));
        addOpNode(g, "pem", "encode.pem.encode");
        g.connect({{"ders", "out"}, {"pem", "in"}});
        g.connect({{"labs", "out"}, {"pem", "label"}});
        ev.load(g);
        const Typing& ty = g.typing(*g.node("pem"));
        Got got = ask(ev, "pem");
        bool ok = ty.ok && !ty.lifted && has(ty.listParams, "label") && ty.outputs.size() == 1 &&
                  !ty.outputs[0].list && ty.outputs[0].base == ValueType::Text &&
                  got.outcome == Ticket::Outcome::Value && readRope(got.value) == text(two);
        t.check(ok, "lists into PEM encode's Bytes and Label: taken whole, one text, two blocks");
        line("param port: a list taken whole", {{"listParams", ty.listParams}}, ok);
        // The label's wire gone: the typed label (the default) for both blocks
        Edit e;
        e.kind = Edit::Kind::Disconnect;
        e.wire.to = {"pem", "label"};
        ev.edit(e);
        got = ask(ev, "pem");
        const std::string typed =
            "-----BEGIN CERTIFICATE-----\nAQID\n-----END CERTIFICATE-----\n"
            "-----BEGIN CERTIFICATE-----\nBAU=\n-----END CERTIFICATE-----\n";
        ok = got.outcome == Ticket::Outcome::Value && readRope(got.value) == text(typed);
        t.check(ok, "Label's list unwired: the typed label for every block");
        line("param port: the list unwired", {}, ok);
    }
    // A list into a port without `accepts` (XOR's Key): the op runs per item, as before
    {
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(g, "data", InputValue::bytes(store, Bytes{0x0F}.data(), 1));
        addInputNode(g, "keys", listInput(store, ValueType::Bytes, {Bytes{0x01}, Bytes{0xF0}}));
        addOpNode(g, "xor", "bits.logic.xor");
        g.connect({{"data", "out"}, {"xor", "in"}});
        g.connect({{"keys", "out"}, {"xor", "key"}});
        ev.load(g);
        const Typing& ty = g.typing(*g.node("xor"));
        Got got = ask(ev, "xor");
        bool ok = ty.ok && ty.lifted && has(ty.liftedPorts, "key") && ty.listParams.empty() &&
                  got.outcome == Ticket::Outcome::Value &&
                  itemsOf(got.value) == std::vector<Bytes>{Bytes{0x0E}, Bytes{0xFF}};
        t.check(ok, "a list into XOR's Key (no accepts): run per item, 0E and FF");
        line("param port: lifted without accepts", {{"lifted", ty.lifted}}, ok);
    }
    // A list into the port of a type it doesn't take as items: still whole (the op refuses it
    // with the item's place), as an input that accepts `list` takes any list
    {
        Evaluator ev(store, exec);
        Graph g;
        addInputNode(g, "ders", listInput(store, ValueType::Bytes, {Bytes{1}}));
        Bytes n1 = number::writeFloat(1.5), n2 = number::writeFloat(2.5);
        addInputNode(g, "nums", listInput(store, ValueType::Number, {n1, n2}));
        addOpNode(g, "pem", "encode.pem.encode");
        g.connect({{"ders", "out"}, {"pem", "in"}});
        g.connect({{"nums", "out"}, {"pem", "label"}});
        ev.load(g);
        const Typing& ty = g.typing(*g.node("pem"));
        Got got = ask(ev, "pem");
        bool ok = ty.ok && !ty.lifted && has(ty.listParams, "label") &&
                  errorOf(got) == "encode.pem.encode.errors.labelItemType" &&
                  valueOf(got.status, "position") == "1" && valueOf(got.status, "type") == "number";
        t.check(ok,
                "a list of numbers into Label: whole, refused with item 1 (" + errorOf(got) + ")");
        line("param port: a list of another item type", {{"error", errorOf(got)}}, ok);
    }
}

void exactListArithmetic(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    Store store(liftStore(16u << 20, spillRoot));
    SlicedExecutor exec(2);
    Graph g;
    for (const auto& pair :
         {std::pair{"a", "10\n20\n-30\n40"}, std::pair{"b", "11\n-22\n33\n44"}}) {
        std::string id = pair.first;
        Bytes src = text(pair.second);
        addInputNode(g, id + "-text",
                     InputValue::bytes(store, src.data(), src.size(), ValueType::Text));
        addOpNode(g, id, "list.make.lines", {{"itemType", RawParam::ofString("number")}});
        g.connect({{id + "-text", "out"}, {id, "in"}});
    }
    addOpNode(g, "sub", "math.arithmetic.two", {{"operation", RawParam::ofString("sub")}});
    g.connect({{"a", "out"}, {"sub", "a"}});
    g.connect({{"b", "out"}, {"sub", "b"}});
    Evaluator ev(store, exec);
    ev.load(g);
    Got got = ask(ev, "sub");
    const std::vector<Bytes> want{
        {0, 1, 8, 0, 255}, {0, 0, 8, 0, 42}, {0, 1, 8, 0, 193}, {0, 1, 8, 0, 252}};
    std::vector<Bytes> values;
    if (got.outcome == Ticket::Outcome::Value) values = itemsOf(got.value);
    bool ok = t.check(values == want, "two typed lists subtract to [-1, 42, -63, -4]");
    if (report && *report)
        *report << json{{"op", "lift-edges"},
                        {"case", "two typed lists subtract exactly"},
                        {"result", values},
                        {"checks", {{"expected", ok}}}}
                       .dump()
                << "\n";
}

// Running total's item i is Reduce of the first i items, byte for byte: seeded lists of mixed kinds
// and widths, for every By the two share. A beginning Reduce refuses (a float among AND's, a
// product past 1024 bits) stops Running total with the same error.
void runningTotals(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    Store store(liftStore(64u << 20, spillRoot));
    const OpSpec& reduce = *findOp("list.reduce.numbers");
    const OpSpec& running = *findOp("list.accumulate.numbers");
    std::mt19937_64 rnd(1);
    auto listOf = [&](const std::vector<Bytes>& items, size_t n) {
        Bytes b = listBytes(ValueType::Number, {items.begin(), items.begin() + n});
        return ropeFromBytes(store, b.data(), b.size());
    };
    // kinds: 0 chosen widths to 64 bits, 1 any width, 2 no chosen width, 3 floats too
    auto number = [&](int kinds) {
        if (kinds == 3 && rnd() % 3 == 0) {
            static const double some[] = {0.1,  -2.5, 1e308,    -1e308,    5e-324, -0.0,
                                          3.75, 1e16, INFINITY, -INFINITY, NAN,    7};
            return numeric::floatValue(numeric::bitsOf(some[rnd() % 12]));
        }
        unsigned width = 8u << (rnd() % (kinds == 0 ? 4 : 8));
        bool chosen = kinds == 0 || (kinds != 2 && rnd() % 2);
        bool isSigned = rnd() % 2;
        wide::Int v = wide::fromU64(rnd() % 4 ? rnd() : rnd() % 5);
        if (width > 64 && rnd() % 2) v = wide::mul(v, wide::shiftLeft(v, width - 128));
        return numeric::integerValue(wide::wrap(v, width, isSigned), width, isSigned, chosen);
    };
    auto run = [&](const OpSpec& op, const char* by, const Rope& in, std::string& error) {
        error.clear();
        try {
            return runOp(store, op, {{"by", RawParam::ofString(by)}}, {{"in", in}}, RunOptions{})
                .outputs.at(0);
        } catch (const OpError& e) {
            error = e.id().name;
            return Rope{};
        }
    };
    auto bytesOf = [](const Rope& r) {
        Bytes b(static_cast<size_t>(r.size()));
        if (!b.empty()) r.read(0, b.size(), b.data());
        return b;
    };
    int items = 0, refused = 0;
    bool all = true;
    for (const char* by : {"sum", "product", "min", "max", "average", "and", "or", "xor"}) {
        bool ok = true;
        for (int k = 0; k < 48 && ok; ++k) {
            std::vector<Bytes> xs;
            for (size_t n = 1 + rnd() % 12; xs.size() < n;) xs.push_back(number(k % 4));
            std::string stopped, why;
            Rope got = run(running, by, listOf(xs, xs.size()), stopped);
            std::vector<Bytes> totals;
            if (stopped.empty()) totals = itemsOf(got);
            for (size_t i = 0; i < xs.size() && ok; ++i) {
                Bytes want = bytesOf(run(reduce, by, listOf(xs, i + 1), why));
                if (!why.empty()) {
                    ok = why == stopped;
                    ++refused;
                    break;
                }
                if (stopped.empty()) ok = i < totals.size() && totals[i] == want;
                ++items;
            }
            ok = ok && (stopped.empty() ? totals.size() == xs.size() : stopped == why);
        }
        all = t.check(ok, std::string("Running total is Reduce of each beginning: ") + by) && all;
    }
    std::printf("Running total against Reduce: %d items, %d lists refused by both\n", items,
                refused);
    if (report && *report)
        *report << json{{"op", "lift-edges"},
                        {"case", "Running total is Reduce of each beginning"},
                        {"result", {{"items", items}, {"refused", refused}}},
                        {"checks", {{"ok", all}}}}
                       .dump()
                << "\n";

    // A cancel stops it within a step
    std::string big;
    for (int i = 0; i < 1000000; ++i) big += std::to_string(i % 1000) + "\n";
    Store large(liftStore(512u << 20, spillRoot));
    SlicedExecutor exec(1, 256 * 1024);
    Evaluator ev(large, exec);
    Graph g;
    addInputNode(g, "text",
                 InputValue::bytes(large, reinterpret_cast<const uint8_t*>(big.data()), big.size(),
                                   ValueType::Text));
    addOpNode(g, "list", "list.make.lines", {{"itemType", RawParam::ofString("number")}});
    addOpNode(g, "run", "list.accumulate.numbers");
    g.connect({{"text", "out"}, {"list", "in"}});
    g.connect({{"list", "out"}, {"run", "in"}});
    ev.load(g);
    ask(ev, "list");
    Request rq;
    rq.node = "run";
    TicketPtr tk = ev.request(rq);
    for (int k = 0; k < 3; ++k) exec.pump(1);
    bool under = tk->outcome() == Ticket::Outcome::Pending;
    tk->cancel();
    size_t after = exec.pump(1000);
    t.check(under && tk->outcome() == Ticket::Outcome::Cancelled && after == 0,
            "a Running total of 1 M items stops at a cancel");
    std::printf("Running total, 1 M items:");
    Rope million = ask(ev, "list").value;
    for (const char* by : {"sum", "average", "xor"}) {
        std::string error;
        auto t0 = std::chrono::steady_clock::now();
        Rope got = run(running, by, million, error);
        std::printf(" %s %.0f ms", by,
                    std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0)
                        .count());
        t.check(error.empty() && list::Reader(got).count() == 1000000,
                std::string("1 M running totals by ") + by);
    }
    for (const char* by : {"sum", "average", "stdev", "distinct"}) {
        std::string error;
        auto t0 = std::chrono::steady_clock::now();
        run(reduce, by, million, error);
        std::printf(", Reduce %s %.0f ms", by,
                    std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0)
                        .count());
        t.check(error.empty(), std::string("Reduce of 1 M items by ") + by);
    }
    std::printf("\n");
}

void runLiftRule(Tally& t, const std::string& opsDir, const std::vector<std::string>& folders,
                 const std::string& spillRoot, std::ofstream* report, size_t part, size_t parts) {
    int ops = 0, refused = 0;
    for (size_t f = part; f < folders.size(); f += parts) {
        const OpVectors ov = loadVectors(opsDir, folders[f]).at(0);
        RuleResult r = liftRule(ov, spillRoot, t, report);
        if (!r.refused.empty()) {
            ++refused;
            std::printf("lift rule %-28s refused: %s\n", r.op.c_str(), r.refused.c_str());
        } else if (r.groups) {
            ++ops;
            std::printf("lift rule %-28s %3d lists of 3 (%d items)\n", r.op.c_str(), r.groups,
                        r.items);
        } else {
            std::printf("lift rule %-28s not run: %s\n", r.op.c_str(), r.skipped.c_str());
        }
        if (report && *report) {
            *report
                << json{{"op", "lift-rule-count"},
                        {"case", r.op},
                        {"result",
                         {{"groups", r.groups}, {"refused", r.refused}, {"skipped", r.skipped}}},
                        {"checks", json::object()}}
                       .dump()
                << "\n";
        }
    }
    std::printf("lift rule: %d ops run per item, %d refused\n", ops, refused);
}

void runLiftEdges(Tally& t, const std::string& spillRoot, std::ofstream* report) {
    edges(t, spillRoot, report);
    wrappedStride(t, spillRoot, report);
    slowPerItem(t, spillRoot, report);
    wholeListInput(t, spillRoot, report);
    sourceItems(t, spillRoot, report);
    itemKeyDeadline(t, spillRoot, report);
    bigCancel(t, spillRoot, report);
    paramPortLists(t, spillRoot, report);
    exactListArithmetic(t, spillRoot, report);
    runningTotals(t, spillRoot, report);
}

} // namespace bineye::bitsmixer::test
