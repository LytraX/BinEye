// The trees' shared code on its own (ENGINE.md, "Trees: built and changed"): the text slots'
// parser and substitution, the template's canonical JSON and its one cache key, and the edit,
// merge and record-over-text runs, which must write the same bytes whatever their step budget.
// The ops' own results are graph scenarios (graphs/tree-*.json, scripts/bitsmixer/tree-oracle.py).
#include "check.h"
#include "engine/cache.h"
#include "engine/evaluator.h"
#include "engine/executor.h"
#include "engine/graph.h"
#include "engine/op_spec.h"
#include "engine/params.h"
#include "engine/run.h"
#include "record/edit.h"
#include "record/format.h"
#include "record/json_index.h"
#include "record/json_value.h"
#include "record/jsonpath.h"
#include "record/text_slots.h"
#include "record/yaml_index.h"
#include "session/session.h"
#include "vectors.h"

#include "core/store.h"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <set>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {
namespace {

using record::JsonValueError;
using record::SlotError;

void textSlots(Tally& t) {
    auto names = [](std::string_view s) { return record::parseTextSlots(s).names; };
    auto sub = [](std::string_view s, std::vector<std::string> v) {
        return record::substituteSlots(record::parseTextSlots(s), v);
    };
    t.check(names("user-${n}") == std::vector<std::string>{"n"}, "slots: one name");
    t.check(names("${a} ${b} ${a}") == std::vector<std::string>{"a", "b"},
            "slots: each name once, in the order of first appearance");
    t.check(sub("user-${n}!", {"5"}) == "user-5!", "slots: a value put in");
    t.check(sub("${a}${b}${a}", {"x", "y"}) == "xyx", "slots: a name twice takes its value twice");
    t.check(names("$${x}").empty() && sub("$${x}", {}) == "${x}", "slots: $${ is a literal ${");
    t.check(
        sub("$${a}${b}", {"B"}) == "${a}B" && names("$${a}${b}") == std::vector<std::string>{"b"},
        "slots: a literal, then a slot");
    t.check(sub("$$ $ a$ {} $x", {}) == "$$ $ a$ {} $x", "slots: any other $ is itself");
    // The leftmost `$${` is the escape: a `$` before it is itself
    t.check(sub("$${a}", {}) == "${a}" && names("$${a}").empty(), "slots: $${a} is ${a}");
    t.check(sub("$$${a}", {}) == "$${a}" && names("$$${a}").empty(), "slots: $$${a} is $${a}");
    t.check(sub("$$$${a}", {}) == "$$${a}" && names("$$$${a}").empty(), "slots: $$$${a} is $$${a}");
    t.check(sub("", {}).empty() && names("").empty(), "slots: empty text");
    t.check(sub("${_A9}", {"v"}) == "v", "slots: underscores and digits after the first");
    t.check(sub("é${x}ü", {"\"q\"\n"}) == "é\"q\"\nü",
            "slots: values as they are (escaping is the caller's)");
    struct Bad {
        const char* text;
        const char* name;
        size_t offset;
    };
    for (Bad b :
         {Bad{"${", "slotUnclosed", 0}, Bad{"ab ${x", "slotUnclosed", 3},
          Bad{"${1x}", "slotName", 0}, Bad{"${}", "slotName", 0}, Bad{"${a-b}", "slotName", 0},
          Bad{"x\xC3\xA9${\xC3\xA9}", "slotName", 3}, Bad{"$${a} ${ b}", "slotName", 6}}) {
        std::string got = "nothing";
        try {
            record::parseTextSlots(b.text);
        } catch (const SlotError& e) {
            got = e.name + "@" + std::to_string(e.offset);
        }
        t.check(got == std::string(b.name) + "@" + std::to_string(b.offset),
                std::string("slots: ") + b.text + " refused (" + got + ")");
    }
}

void canonical(Tally& t) {
    auto canon = [](std::string_view s) {
        return record::canonicalJson(record::parseJsonValue(s));
    };
    t.check(canon(R"({"b":1,"a":[1, 2.50]})") == canon(" {\n \"a\" : [ 1 , 2.50 ] ,\t\"b\":1 } "),
            "canonical: white space and member order don't matter");
    t.check(canon(R"({"b":1,"a":[1, 2.50]})") == R"({"a":[1,2.50],"b":1})",
            "canonical: members by name, numbers as written");
    t.check(canon(R"("\u0041\/\u00e9")") == "\"A/\xC3\xA9\"",
            "canonical: escapes read, written as Format JSON does");
    t.check(canon(R"({"a":1})") != canon(R"({"a":2})"), "canonical: values differ");
    t.check(canon("1.0") != canon("1"), "canonical: a number's text is its own");
    t.check(canon(R"({"x":1,"x":2})") == R"({"x":1,"x":2})",
            "canonical: a name twice kept in order");
    for (const char* bad :
         {"{\"a\":}", "[1,]", "\"\\ud8\"", "01", "{\"a\" 1}", "[1] 2", "\"\x01\"", "\"\xff\""}) {
        bool refused = false;
        try {
            record::parseJsonValue(bad);
        } catch (const JsonValueError&) {
            refused = true;
        }
        t.check(refused, std::string("canonical: refused: ") + bad);
    }
    // A lone surrogate's escape is JSON, as the records read it: kept through, written again
    // lower-case, a pair still one character
    t.check(canon(R"("\uDDDD")") == R"("\udddd")", "canonical: a lone low surrogate kept");
    t.check(canon(R"("\uD800")") == R"("\ud800")", "canonical: a lone high surrogate kept");
    t.check(canon(R"("\ud800\u0041\ud800x")") == R"("\ud800A\ud800x")",
            "canonical: a high surrogate before another character or escape");
    t.check(canon(R"("\ud800\ud83d\ude00")") == "\"\\ud800\xF0\x9F\x98\x80\"",
            "canonical: a high surrogate before a pair");
    t.check(canon(R"({"\udfff":1})") == R"({"\udfff":1})", "canonical: a lone surrogate's name");
    bool deep = false;
    try {
        record::parseJsonValue(std::string(600, '[') + std::string(600, ']'));
    } catch (const JsonValueError&) {
        deep = true;
    }
    t.check(deep, "canonical: nesting past its limit refused");

    // One cache key for templates that differ only in white space and member order
    const OpSpec* spec = findOp("record.tree.build");
    if (!t.check(spec != nullptr, "the Tree op is in the table")) return;
    auto key = [&](const std::string& tpl) {
        RawParams p;
        p["template"] = RawParam::ofString(tpl);
        return opRunKey(*spec, ChunkHashAlgo::Xxh3_128Secret, p, {}, EffectiveLimits{});
    };
    std::string a =
        R"({"treeVersion":1,"outline":{"kind":"object","children":[{"kind":"number","name":"n","value":"1"}]}})";
    std::string b =
        R"({ "outline" : { "children" : [ { "value":"1", "name":"n", "kind":"number" } ], "kind":"object" }, "treeVersion" : 1 })";
    std::string c =
        R"({"treeVersion":1,"outline":{"kind":"object","children":[{"kind":"number","name":"n","value":"2"}]}})";
    t.check(key(a) == key(b), "the template's key: white space and member order don't change it");
    t.check(key(a) != key(c), "the template's key: another value is another key");
}

// A record of `text` by its parser, in the store
Rope recordOf(Store& st, const std::string& text, bool yaml = false) {
    Rope in = ropeFromBytes(st, reinterpret_cast<const uint8_t*>(text.data()), text.size());
    ChunkSink out(st);
    out.appendShared(in);
    if (yaml) {
        record::YamlIndexer ix(in, out, {});
        while (!ix.step(UINT64_MAX)) {
        }
        ix.finish();
    } else {
        record::JsonIndexer ix(in, out, {});
        while (!ix.step(UINT64_MAX)) {
        }
        ix.finish();
    }
    return out.finish();
}

std::string textOf(const Rope& r) {
    std::vector<uint8_t> b = readRope(r);
    return std::string(b.begin(), b.end());
}

template <typename Run>
std::string runAll(Store& st, Run& run, uint64_t steps) {
    ChunkSink sink(st);
    while (!run.step(steps, sink)) {
    }
    return textOf(sink.finish());
}

void stepsDontMatter(Tally& t, const std::string& spillRoot) {
    StoreConfig cfg;
    cfg.spillRoot = spillRoot;
    Store st(cfg);
    // A document with a member long enough to be shared, names twice, and nesting
    std::string big(100000, 'x');
    std::string doc =
        R"({"a": 1, "b": {"c": [1, 2, 3], "d": "x"}, "a": [ {"f": 1}, {"f": 2} ], "long": ")" +
        big + R"(", "e": {"f": {"f": 3}}})";
    for (bool yaml : {false, true}) {
        std::string text =
            yaml ? "a: 1\nb: {c: [1, 2, 3], d: x}\ne: {f: {f: 3}}\nl: [true, ~]\n" : doc;
        Rope rec = recordOf(st, text, yaml);
        record::Reader r(rec);
        auto q = jsonpath::parse("$..f");
        auto matches = jsonpath::evaluate(*q, r, false);
        std::vector<uint64_t> found;
        for (auto& m : matches) found.push_back(m.item);
        const char* kind = yaml ? "YAML" : "JSON";
        for (int what = 0; what < 3; ++what) {
            std::string one, all;
            for (uint64_t steps : {uint64_t{1}, uint64_t{7}, UINT64_MAX}) {
                record::EditPlan plan;
                if (what == 0) {
                    plan.replace = found;
                    plan.value = ropeFromBytes(st, reinterpret_cast<const uint8_t*>("[9]"), 3);
                } else if (what == 1) {
                    plan.remove = found;
                } else {
                    plan.appendTo = {r.trailer().root, r.trailer().root};
                    plan.appendName = "new";
                    plan.appendKey = "\"new\"";
                    plan.value = ropeFromBytes(st, reinterpret_cast<const uint8_t*>("null"), 4);
                }
                record::EditRun run(r, plan);
                std::string got = runAll(st, run, steps);
                if (steps == 1) one = got;
                if (steps == UINT64_MAX) all = got;
            }
            t.check(!one.empty() && one == all,
                    std::string("edit runs write the same text in steps of 1 and whole: ") + kind +
                        " " + std::to_string(what));
            try {
                record::parseJsonValue(all, 4096);
                t.check(true, "an edit run's text is JSON");
            } catch (const JsonValueError& e) {
                t.check(false,
                        "an edit run's text is JSON: " + e.reason + " in " + all.substr(0, 200));
            }
        }
    }
    // Merge, against itself and a YAML tree
    Rope a = recordOf(st, doc);
    Rope b = recordOf(st, "a: {k: 1}\nb: {c: [4], z: 1}\nnew: x\n", true);
    record::Reader ra(a), rb(b);
    for (bool concat : {false, true}) {
        std::string one, all;
        for (uint64_t steps : {uint64_t{1}, UINT64_MAX}) {
            record::MergeOptions o;
            o.concatArrays = concat;
            record::MergeRun run(ra, rb, o);
            (steps == 1 ? one : all) = runAll(st, run, steps);
        }
        t.check(!one.empty() && one == all,
                "merge runs write the same text in steps of 1 and whole");
    }
    // The record over a text, in steps of 1 byte and whole: the same bytes
    std::string one, all;
    for (uint64_t steps : {uint64_t{1}, UINT64_MAX}) {
        record::TextRecord tr(st, UINT64_MAX);
        tr.text().write(reinterpret_cast<const uint8_t*>(doc.data()), doc.size());
        ChunkSink out(st);
        while (!tr.index(steps, out)) {
        }
        (steps == 1 ? one : all) = textOf(out.finish());
    }
    t.check(one == all && one == textOf(recordOf(st, doc)),
            "the record over a text is Parse JSON's, in steps or whole");
    // The text's budget counts its shared bytes too
    bool limited = false;
    try {
        record::TextRecord tr(st, 1000);
        tr.text().appendShared(recordOf(st, doc));
        tr.checkBudget();
    } catch (const LimitError&) {
        limited = true;
    }
    t.check(limited, "the text's budget counts the bytes it shares");
}

} // namespace

// The tree ops on a large JSON, each timed beside Format JSON over the same record: the record
// made first (not timed), then each op's value whole, with its longest slice (the evaluator's
// slices of 4 chunks natively, a 256 KiB piece's worth in the worker's executor)
void runTreeBench(const std::string& spillRoot, uint64_t mib) {
    // One array of every object (Parse JSON writes its 1.4 M children as one run when it closes,
    // its longest step), and an object of 1,000 arrays
    for (bool nested : {false, true}) {
        std::string text = nested ? "{" : "[";
        uint64_t items = 0;
        const uint64_t perGroup = (mib << 20) / 1000 / 72 + 1;
        for (uint64_t i = 0; text.size() < (mib << 20); ++i, ++items) {
            if (nested && i % perGroup == 0) {
                if (i) text += "],";
                text += "\"g" + std::to_string(i / perGroup) + "\":[";
            } else if (i) {
                text += ',';
            }
            text += R"({"id":)" + std::to_string(i) + R"(,"name":"user )" + std::to_string(i) +
                    R"(","tags":["a","b"],"score":1.5,"on":true})";
        }
        text += nested ? "]}" : "]";
        std::printf("tree bench: %.1f MiB of JSON, %llu objects, %s\n", text.size() / 1048576.0,
                    static_cast<unsigned long long>(items),
                    nested ? "an object of 1,000 arrays" : "one array");
        struct Case {
            const char* name;
            const char* op;
            RawParams params;
            bool small = false; // Merge's B: a small tree
        };
        std::string mid = nested ? "$.g500[" + std::to_string(perGroup / 2) + "].name"
                                 : "$[" + std::to_string(items / 2) + "].name";
        std::string every = nested ? "$.*[*].name" : "$[*].name";
        std::vector<Case> cases = {
            {"Format JSON minified",
             "format.json.format",
             {{"style", RawParam::ofString("minified")}}},
            {"Format JSON pretty", "format.json.format", {{"style", RawParam::ofString("pretty")}}},
            {"Set at path, one member", "record.path.set", {{"path", RawParam::ofString(mid)}}},
            {"Set at path, no match", "record.path.set", {{"path", RawParam::ofString("$.none")}}},
            {"Parse JSON (the items alone)",
             "parse.json.parse",
             {{"maxDepth", RawParam::ofInt(511)}}},
            {"Set at path, every name", "record.path.set", {{"path", RawParam::ofString(every)}}},
            {"Delete at path, one member",
             "record.path.delete",
             {{"path", RawParam::ofString(mid)}}},
            {"Merge with a small B (replace)", "record.tree.merge", {}, true},
            {"Merge, arrays concatenated",
             "record.tree.merge",
             {{"arrays", RawParam::ofString("concat")}},
             true},
        };
        if (nested) cases.resize(cases.size() - 1); // B's array against A's object: B wins
        StoreConfig cfg;
        cfg.spillRoot = spillRoot;
        // Natively, slices of 4 chunks; and the web worker's, one 256 KiB piece a slice
        for (size_t piece : {size_t{0}, size_t{256} << 10}) {
            std::printf(piece ? " slices of a 256 KiB piece (the web worker's):\n"
                              : " slices of 4 chunks:\n");
            for (const Case& c : cases) {
                double best = 1e300, slice = 0;
                for (int round = 0; round < 3; ++round) {
                    Store store(cfg);
                    SlicedExecutor exec(piece ? 1 : 4, piece);
                    Evaluator ev(store, exec);
                    Graph g;
                    Node in;
                    in.id = "src";
                    in.kind = Node::Kind::Input;
                    in.value =
                        InputValue::bytes(store, reinterpret_cast<const uint8_t*>(text.data()),
                                          text.size(), ValueType::Text);
                    g.addNode(in);
                    Node parse;
                    parse.id = "p";
                    parse.op = "parse.json.parse";
                    g.addNode(parse);
                    g.connect({{"src", "out"}, {"p", "in"}});
                    Node op;
                    op.id = "op";
                    op.op = c.op;
                    op.params = c.params;
                    g.addNode(op);
                    if (std::string(c.op) == "record.tree.merge") {
                        Node b;
                        b.id = "b";
                        b.kind = Node::Kind::Input;
                        const char* small = R"([{"id":-1,"extra":true}])";
                        b.value = InputValue::bytes(store, reinterpret_cast<const uint8_t*>(small),
                                                    std::strlen(small), ValueType::Text);
                        g.addNode(b);
                        Node pb;
                        pb.id = "pb";
                        pb.op = "parse.json.parse";
                        g.addNode(pb);
                        g.connect({{"b", "out"}, {"pb", "in"}});
                        g.connect({{"p", "out"}, {"op", "a"}});
                        g.connect({{"pb", "out"}, {"op", "b"}});
                    } else {
                        // Parse JSON of the text itself: what building the items costs alone
                        bool ofText = std::string(c.op) == "parse.json.parse";
                        g.connect({{ofText ? "src" : "p", "out"}, {"op", "in"}});
                        if (std::string(c.op) == "record.path.set") {
                            Node v;
                            v.id = "v";
                            v.kind = Node::Kind::Input;
                            v.value = InputValue::bytes(
                                store, reinterpret_cast<const uint8_t*>("new"), 3, ValueType::Text);
                            g.addNode(v);
                            g.connect({{"v", "out"}, {"op", "value"}});
                        }
                    }
                    ev.load(g);
                    Request rp;
                    rp.node = "p";
                    auto tp = ev.request(rp);
                    if (!tp->wait(600000) || tp->outcome() != Ticket::Outcome::Value) {
                        std::printf("  %s: the record failed\n", c.name);
                        return;
                    }
                    if (std::string(c.op) == "record.tree.merge") {
                        Request rb;
                        rb.node = "pb";
                        ev.request(rb)->wait(60000);
                    }
                    std::chrono::steady_clock::time_point at;
                    double longest = 0;
                    EvaluatorHooks hooks;
                    hooks.sliceStart = [&](const std::vector<NodeId>&) {
                        at = std::chrono::steady_clock::now();
                    };
                    hooks.sliceEnd = [&](const std::vector<NodeId>&) {
                        longest = std::max(longest, std::chrono::duration<double, std::milli>(
                                                        std::chrono::steady_clock::now() - at)
                                                        .count());
                    };
                    ev.setHooks(hooks);
                    Request rq;
                    rq.node = "op";
                    auto t0 = std::chrono::steady_clock::now();
                    auto tk = ev.request(rq);
                    bool ok = tk->wait(600000) && tk->outcome() == Ticket::Outcome::Value;
                    double ms = std::chrono::duration<double, std::milli>(
                                    std::chrono::steady_clock::now() - t0)
                                    .count();
                    ev.setHooks({});
                    if (!ok) {
                        std::printf("  %s: failed (%s)\n", c.name, tk->status().errorKey.c_str());
                        return;
                    }
                    if (ms < best) {
                        best = ms;
                        slice = longest;
                    }
                }
                std::printf("  %-34s %9.0f ms (best of 3), longest slice %.2f ms\n", c.name, best,
                            slice);
            }
        }
    }
}

namespace {

// The Tree op's template past its bounds: refused before it's read whole, or as the rows are read
void templateBounds(Tally& t, const std::string& spillRoot) {
    StoreConfig cfg;
    cfg.spillRoot = spillRoot;
    Store st(cfg);
    const OpSpec* spec = findOp("record.tree.build");
    if (!t.check(spec != nullptr, "the Tree op is in the table")) return;
    // The refusal's key, and with `reason` its reason value too
    auto refusal = [&](const std::string& tpl, bool reason = false) {
        RawParams p;
        p["template"] = RawParam::ofString(tpl);
        try {
            runOp(st, *spec, p, {});
        } catch (const OpError& e) {
            std::string out = e.key(spec->id);
            for (const auto& v : e.values()) {
                if (reason && v.name == "reason") out += ": " + v.value;
            }
            return out;
        }
        return std::string("no error");
    };
    const std::string head = R"({"treeVersion":1,"outline":{"kind":"array","children":[)";
    // A literal past 1 MiB: refused before the text is read
    std::string big =
        head + R"({"kind":"text","value":")" + std::string((1u << 20) + 1, 'x') + "\"}]}}";
    t.check(refusal(big) == "record.tree.build.errors.treeTemplateSize",
            "the template past 1 MiB is refused before it's read (" + refusal(big) + ")");
    // About 300,000 rows within 1 MiB: refused at the 257th row, while it's read
    std::string rows = head;
    while (rows.size() < (1u << 20) - 64) rows += "{},";
    rows += "{}]}}";
    t.check(refusal(rows) == "record.tree.build.errors.treeRows",
            "300,000 forged rows are refused as they're read (" + refusal(rows) + ")");
    // 70,000 values that aren't rows: past the values read
    std::string values = head;
    for (int i = 0; i < 70000; ++i) values += i ? ",1" : "1";
    values += "]}}";
    const std::string got = refusal(values, true);
    t.check(got.rfind("record.tree.build.errors.treeTemplate: more than 65536 values", 0) == 0,
            "70,000 forged values are refused as they're read (" + got + ")");
    // Within the bounds, the same shape is read: 256 rows
    std::string fine = head;
    for (int i = 0; i < 255; ++i) fine += i ? R"(,{"kind":"null"})" : R"({"kind":"null"})";
    fine += "]}}";
    t.check(refusal(fine) == "no error", "256 rows are read (" + refusal(fine) + ")");
    // The parameter keeps a text past the bounds as it is (not canonical), for the op to refuse
    RawParams p;
    p["template"] = RawParam::ofString(big);
    t.check(ParamSet::validate(*spec, p).at(0).s.size() == big.size(),
            "a template past 1 MiB isn't read to make its canonical text");
}

// The Tree op takes a template whose names and texts hold lone surrogates, and writes them as the
// records keep them: as their escapes
void surrogateTemplate(Tally& t, const std::string& spillRoot) {
    StoreConfig cfg;
    cfg.spillRoot = spillRoot;
    Store st(cfg);
    const OpSpec* spec = findOp("record.tree.build");
    if (!t.check(spec != nullptr, "the Tree op is in the table")) return;
    RawParams p;
    p["template"] =
        RawParam::ofString(R"({"treeVersion":1,"outline":{"kind":"object","children":[)"
                           R"({"kind":"text","name":"a\uDDDD","value":"x\uD800y"},)"
                           R"({"kind":"text","name":"b","value":"\ud83d\ude00\udc00"}]}})");
    std::string got;
    try {
        RunResult r = runOp(st, *spec, p, {});
        record::Reader reader(r.outputs.at(0));
        record::FormatOptions options;
        options.pretty = false;
        record::FormatRun format(reader, options);
        got = runAll(st, format, UINT64_MAX);
    } catch (const OpError& e) {
        got = e.what();
    }
    t.check(got == "{\"a\\udddd\":\"x\\ud800y\",\"b\":\"\xF0\x9F\x98\x80\\udc00\"}",
            "a template with lone surrogates is built (" + got + ")");

    // A refusal that quotes such a name can still be sent
    p["template"] = RawParam::ofString(R"({"treeVersion":1,"outline":{"kind":"object","children":[)"
                                       R"({"kind":"text","name":"\uDDDD","value":"a"},)"
                                       R"({"kind":"text","name":"\uDDDD","value":"b"}]}})");
    try {
        runOp(st, *spec, p, {});
        t.check(false, "a name twice is refused");
    } catch (const OpError& e) {
        std::string reply;
        try {
            reply = Session::errorJson(e.key(""), e.values()).dump();
        } catch (const std::exception& x) {
            t.check(false, std::string("the refusal is written: ") + x.what());
        }
        t.check(reply.find("\xEF\xBF\xBD") != std::string::npos,
                "its name is replaced in the refusal (" + reply + ")");
    }
}

// Parse TLV's rows mark their elements' bytes: the range of each item is what its members say, and
// starts with its tag. The vectors compare the members only.
void tlvRanges(Tally& t, const std::string& spillRoot) {
    StoreConfig c;
    c.spillRoot = spillRoot;
    Store st(c);
    struct Case {
        const char* form;
        std::vector<uint8_t> in;
        int items;
    };
    const Case cases[] = {
        // 6F { 84, A5 { 5F2D, zeros } }, zeros, and half a tag
        {"emv",
         {0x6F, 0x0E, 0x84, 0x02, 0xA0, 0x01, 0xA5, 0x08, 0x5F, 0x2D, 0x02, 'e', 'n', 0, 0, 0, 0, 0,
          0x9F},
         7},
        {"fixed", {1, 2, 'a', 'b', 2, 0, 3}, 3},
    };
    for (const Case& k : cases) {
        RunInputs inputs;
        inputs["in"] = ropeFromBytesCut(st, k.in.data(), k.in.size(), {});
        RunResult res =
            runOp(st, *findOp("parse.tlv.parse"), {{"form", RawParam::ofString(k.form)}}, inputs);
        record::Reader r(res.outputs.at(0));
        int items = 0;
        auto walk = [&](auto& self, const record::Item& list) -> void {
            for (uint32_t i = 0; i < list.count; ++i) {
                record::Item it = r.child(list, i);
                uint64_t offset = 0, length = 0;
                std::string tag, raw = r.raw(it);
                for (uint32_t m = 0; m < it.count; ++m) {
                    record::Item member = r.child(it, m);
                    const std::string name = r.key(member);
                    if (name == "offset") offset = std::stoull(r.raw(member));
                    if (name == "length" || name == "headerLength")
                        length += std::stoull(r.raw(member));
                    if (name == "tag") tag = r.text(member);
                    if (name == "children") self(self, member);
                }
                std::string head;
                for (size_t b = 0; b < tag.size() / 2 && b < raw.size(); ++b) {
                    char hex[3];
                    std::snprintf(hex, sizeof hex, "%02X", static_cast<uint8_t>(raw[b]));
                    head += hex;
                }
                t.check(it.offset == offset && it.length == length && head == tag,
                        std::string("Parse TLV, ") + k.form + ": the item at " +
                            std::to_string(offset) + " has the bytes it says (" +
                            std::to_string(it.offset) + ", " + std::to_string(it.length) + ")");
                ++items;
            }
        };
        walk(walk, r.root());
        t.check(items == k.items,
                std::string("Parse TLV, ") + k.form + ": " + std::to_string(items) + " items");
    }
}

} // namespace

void runTreeTests(Tally& t, const std::string& spillRoot) {
    textSlots(t);
    canonical(t);
    stepsDontMatter(t, spillRoot);
    templateBounds(t, spillRoot);
    surrogateTemplate(t, spillRoot);
    tlvRanges(t, spillRoot);
}

} // namespace bineye::bitsmixer::test
