// Template's runs on their own (ENGINE.md, "Template"): the same text whatever the step budget,
// the bounds checked before the template is read, the output budget, and one cache key for slots'
// rules that differ only as JSON text. The expected texts themselves are the op's vectors and
// graph scenarios (scripts/bitsmixer/template-oracle.py). --bench-template times long templates
// and values and their longest slice.
#include "check.h"
#include "engine/cache.h"
#include "engine/evaluator.h"
#include "engine/executor.h"
#include "engine/graph.h"
#include "engine/op.h"
#include "engine/op_spec.h"
#include "engine/params.h"
#include "engine/run.h"
#include "vectors.h"

#include "core/store.h"
#include "record/text_slots.h"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {
namespace {

constexpr const char* kOp = "text.template.fill";

struct SlotIn {
    std::string bytes;
    ValueType type = ValueType::Text;
};

std::string textOf(const Rope& r) {
    std::string s(static_cast<size_t>(r.size()), '\0');
    if (!s.empty()) r.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
    return s;
}

// The op run as the evaluator runs a whole op, a step of `steps` bytes of work at a time; its
// text, or its error's key
std::string run(Store& st, const std::string& tpl, const std::string& slots,
                const std::vector<SlotIn>& in, uint64_t steps, EffectiveLimits limits = {},
                size_t* stepCount = nullptr) {
    const OpSpec* spec = findOp(kOp);
    RawParams p;
    p["template"] = RawParam::ofString(tpl);
    p["slots"] = RawParam::ofString(slots);
    RunInputs inputs;
    std::vector<ValueType> types;
    for (size_t k = 0; k < in.size(); ++k) {
        inputs["slot" + std::to_string(k + 1)] = ropeFromBytes(
            st, reinterpret_cast<const uint8_t*>(in[k].bytes.data()), in[k].bytes.size());
    }
    try {
        if (limits.outputAbsolute < 0 && limits.outputRatio == 0)
            limits = effectiveLimits(*spec, {});
        PreparedRun pr = prepareRun(*spec, p, inputs, limits);
        std::vector<ChunkSink> sinks = makeSinks(st, *spec, pr.limits);
        for (const PortSpec& port : spec->inputs) {
            size_t k = static_cast<size_t>(std::stoul(port.id.substr(4))) - 1;
            types.push_back(k < in.size() ? in[k].type : port.type);
        }
        CancelToken never;
        Progress progress;
        OpContext ctx(*spec, pr.params, pr.inputs, sinks, progress, never, pr.limits, &st,
                      {VType{ValueType::Text}}, types);
        std::unique_ptr<Op> op = spec->make();
        auto* whole = dynamic_cast<WholeOp*>(op.get());
        size_t count = 1;
        while (!whole->step(ctx, steps)) ++count;
        if (stepCount) *stepCount = count;
        return textOf(sinks[0].finish());
    } catch (const OpError& e) {
        return "error " + e.key(kOp);
    }
}

void stepsDontMatter(Tally& t, Store& st) {
    struct Case {
        const char* name;
        std::string tpl, slots;
        std::vector<SlotIn> in;
    };
    std::string longValue;
    for (int i = 0; longValue.size() < 300000; ++i)
        longValue += "line " + std::to_string(i) + " \"é€😀\" <&> a/b?c\n\t";
    std::string binary;
    for (int i = 0; i < 200003; ++i) binary += static_cast<char>((i * 7919) & 0xFF);
    std::string longTemplate;
    for (int i = 0; longTemplate.size() < 200000; ++i)
        longTemplate += "row " + std::to_string(i) + ": ${a} and $${not} ${b}\n";
    const std::vector<Case> cases = {
        {"every escaping on one long text",
         "${n}|${j}|${x}|${u}",
         R"([{"name":"n"},{"escape":"json","name":"j"},{"escape":"xml","name":"x"},{"escape":"url","name":"u"}])",
         {{longValue}, {longValue}, {longValue}, {longValue}}},
        {"long bytes as Base64, Hex and URL-escaped Base64",
         "${a}|${b}|${c}",
         R"([{"name":"a"},{"bytes":"hex","name":"b"},{"escape":"url","name":"c"}])",
         {{binary, ValueType::Bytes}, {binary, ValueType::Bytes}, {binary, ValueType::Bytes}}},
        {"long UTF-8 bytes as text, detected, escaped as JSON",
         "[${a}]",
         R"([{"bytes":"detect","escape":"json","name":"a"}])",
         {{longValue, ValueType::Bytes}}},
        {"a long template of many short pieces",
         longTemplate,
         R"([{"name":"a"},{"escape":"xml","name":"b"}])",
         {{"<A>"}, {"<B>"}}},
    };
    for (const Case& c : cases) {
        const std::string whole = run(st, c.tpl, c.slots, c.in, UINT64_MAX);
        bool same = whole.rfind("error", 0) != 0;
        for (uint64_t steps : {uint64_t{1}, uint64_t{7}, uint64_t{4096}})
            same = same && run(st, c.tpl, c.slots, c.in, steps) == whole;
        t.check(same,
                std::string("template: the same text in steps of 1, 7, 4096 and whole: ") + c.name);
    }
    // A UTF-8 character cut by a step's end is checked whole: the same refusal in any steps
    const std::string bad = longValue + "\xE2\x82";
    for (uint64_t steps : {uint64_t{1}, uint64_t{3}, UINT64_MAX}) {
        t.check(
            run(st, "${a}", R"([{"escape":"json","name":"a"}])", {{bad}}, steps) ==
                "error text.template.fill.errors.slotNotUtf8",
            "template: a cut character at the end is refused in steps of " + std::to_string(steps));
    }
    // Many short pieces take few steps: a piece costs its bytes, or a little
    size_t count = 0;
    run(st, longTemplate, R"([{"name":"a"},{"escape":"xml","name":"b"}])", {{"<A>"}, {"<B>"}},
        256u << 10, {}, &count);
    t.check(count <= 8,
            "template: 200 KB of short pieces in " + std::to_string(count) + " steps of 256 KiB");
}

void bounds(Tally& t, Store& st) {
    // The template's text past 1 MiB: refused before it's read; at 1 MiB, read
    std::string at(size_t{1} << 20, 'x');
    t.check(run(st, at, "[]", {}, UINT64_MAX) == at, "template: 1 MiB of text is read");
    std::string past = at + "${";
    t.check(run(st, past, "[]", {}, UINT64_MAX) == "error text.template.fill.errors.templateSize",
            "template: past 1 MiB refused before it's read (not as an unclosed slot)");
    // Past 256 distinct names: refused, and a megabyte of them read in one pass, not one name
    // against every other
    std::string names;
    for (int i = 0; names.size() < (size_t{1} << 20) - 16; ++i)
        names += "${n" + std::to_string(i) + "}";
    const auto t0 = std::chrono::steady_clock::now();
    const std::string many = run(st, names, "[]", {}, UINT64_MAX);
    const double ms =
        std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    t.check(many == "error text.template.fill.errors.templateSlotsMax" && ms < 1000,
            "template: 1 MiB of distinct slots refused in " + std::to_string(ms) + " ms");
    // The output budget: a value written twice past it, a long text shared and a short one copied
    EffectiveLimits small;
    small.outputAbsolute = 100000;
    const std::string value(70000, 'v');
    t.check(run(st, "${a}${a}", R"([{"name":"a"}])", {{value}}, UINT64_MAX, small) ==
                "error engine.errors.limitOutput",
            "template: the output budget holds, a shared text counted too");
    t.check(run(st, "${a}${a}", R"([{"escape":"json","name":"a"}])", {{value}}, 64, small) ==
                "error engine.errors.limitOutput",
            "template: the output budget holds in steps");
    std::string shortValue(4000, 'v'), uses;
    for (int i = 0; i < 30; ++i) uses += "${a}";
    t.check(run(st, uses, R"([{"name":"a"}])", {{shortValue}}, 64, small) ==
                "error engine.errors.limitOutput",
            "template: the output budget holds for a short value used many times");
    // The parameters' canonical JSON: one key for one set of rules
    const OpSpec* spec = findOp(kOp);
    auto key = [&](const std::string& slots) {
        RawParams p;
        p["template"] = RawParam::ofString("${a}");
        p["slots"] = RawParam::ofString(slots);
        return opRunKey(*spec, ChunkHashAlgo::Xxh3_128Secret, p, {}, EffectiveLimits{});
    };
    t.check(key(R"([{"name":"a","escape":"json"}])") ==
                key(" [ { \"escape\" : \"json\", \"name\":\"a\" } ] "),
            "template: the slots' rules' key: white space and member order don't change it");
    t.check(key(R"([{"name":"a","escape":"json"}])") != key(R"([{"name":"a","escape":"xmlText"}])"),
            "template: the slots' rules' key: another rule is another key");
}

// Each syntax reads a megabyte of its worst texts in one pass: every character a mark, every few
// characters a slot, an opener whose close is never found
void syntaxes(Tally& t) {
    using record::SlotSyntax;
    struct Case {
        const char* what;
        SlotSyntax syntax;
        std::string unit;
        size_t names; // the slots' distinct names; SIZE_MAX: refused
    };
    const std::vector<Case> cases = {
        {"dollar: every character a $", SlotSyntax::Dollar, "$", 0},
        {"dollar: a slot every 4 characters", SlotSyntax::Dollar, "${a}", 1},
        {"shell: every character a $$", SlotSyntax::Shell, "$$", 0},
        {"shell: a slot every 3 characters", SlotSyntax::Shell, "$a ", 1},
        {"braces: every character a {{", SlotSyntax::Brace, "{{", 0},
        {"braces: a slot every 3 characters", SlotSyntax::Brace, "{a}", 1},
        {"mustache: every character a brace", SlotSyntax::Mustache, "{}", 0},
        {"mustache: a slot every 5 characters", SlotSyntax::Mustache, "{{a}}", 1},
        {"percent: every character a %%", SlotSyntax::Percent, "%%", 0},
        {"percent: a slot every 3 characters", SlotSyntax::Percent, "%a%", 1},
    };
    for (const Case& c : cases) {
        std::string text;
        while (text.size() + c.unit.size() <= (size_t{1} << 20)) text += c.unit;
        const auto t0 = std::chrono::steady_clock::now();
        const record::TextSlots parsed = record::parseTextSlots(text, c.syntax);
        const double ms =
            std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0)
                .count();
        t.check(parsed.names.size() == c.names && ms < 1000,
                "template syntax: 1 MiB, " + std::string(c.what) + ", read in " +
                    std::to_string(ms) + " ms");
    }
    // An opener whose close is never found: one search, refused at the opener
    const std::string far(size_t{1} << 20, 'x');
    const std::vector<std::pair<SlotSyntax, std::string>> opened = {{SlotSyntax::Dollar, "${"},
                                                                    {SlotSyntax::Shell, "${"},
                                                                    {SlotSyntax::Brace, "{"},
                                                                    {SlotSyntax::Mustache, "{{"},
                                                                    {SlotSyntax::Percent, "%"}};
    for (const auto& [syntax, open] : opened) {
        std::string error;
        size_t offset = 0;
        try {
            record::parseTextSlots("ab" + open + far, syntax);
        } catch (const record::SlotError& e) {
            error = e.name;
            offset = e.offset;
        }
        t.check(error == "slotUnclosed" && offset == 2,
                "template syntax: " + open + " never closed is refused at its place");
    }
}

void occurrenceOptions(Tally& t) {
    using record::SlotSyntax;
    struct Case {
        std::string_view text, expected;
        size_t errorOffset = 0;
    };
    const Case cases[] = {
        {"%x|width=50%, height=25%%", "value"},
        {"% x | width \t=\t50% \t% suffix", "value suffix"},
        {"%x|width=abc50%%", "slotUnclosed", 15},
        {"%x|width 50%%", "slotUnclosed", 12},
        {"%x|width=\n50%%", "slotName"},
        {"%x|as=text\r,width=50%%", "slotName"},
        {"%x|width=50%, height=25%", "value"},
    };
    for (const auto& c : cases) {
        std::string got;
        size_t offset = 0;
        try {
            const auto parsed = record::parseTextSlots(c.text, SlotSyntax::Percent, true);
            if (parsed.names == std::vector<std::string>{"x"})
                got = record::substituteSlots(parsed, {"value"});
        } catch (const record::SlotError& e) {
            got = e.name;
            offset = e.offset;
        }
        t.check(got == c.expected && offset == c.errorOffset,
                "template percent option: " + std::string(c.text));
    }
}

} // namespace

void runTemplateTests(Tally& t, const std::string& spillRoot) {
    StoreConfig cfg;
    cfg.spillRoot = spillRoot;
    Store st(cfg);
    if (!t.check(findOp(kOp) != nullptr, "the Template op is in the table")) return;
    stepsDontMatter(t, st);
    bounds(t, st);
    syntaxes(t);
    occurrenceOptions(t);
}

void runTemplateBench(const std::string& spillRoot, uint64_t mib) {
    std::string value;
    value.reserve(static_cast<size_t>(mib << 20) + 64);
    for (uint64_t i = 0; value.size() < (mib << 20); ++i)
        value += "line " + std::to_string(i) + " \"quoted\" <tag> & a/b?c=é€\n";
    std::string longTemplate;
    for (int i = 0; longTemplate.size() < (1u << 20) - 64; ++i)
        longTemplate += "row " + std::to_string(i) + ": ${a}, ${b}\n";
    struct Case {
        const char* name;
        std::string tpl, slots;
        bool longValue;
        ValueType type = ValueType::Text;
    };
    const std::vector<Case> cases = {
        {"a long text, none (shared)", "<${v}>", R"([{"name":"v"}])", true},
        {"a long text, JSON", "\"${v}\"", R"([{"escape":"json","name":"v"}])", true},
        {"a long text, XML", "<a>${v}</a>", R"([{"escape":"xml","name":"v"}])", true},
        {"a long text, URL", "?q=${v}", R"([{"escape":"url","name":"v"}])", true},
        {"long bytes, Base64", "${v}", R"([{"name":"v"}])", true, ValueType::Bytes},
        {"long bytes, Hex", "${v}", R"([{"bytes":"hex","name":"v"}])", true, ValueType::Bytes},
        {"long bytes, detected, JSON", "${v}", R"([{"bytes":"detect","escape":"json","name":"v"}])",
         true, ValueType::Bytes},
        {"a 1 MiB template of 60,000 slots", longTemplate,
         R"([{"name":"a"},{"escape":"xml","name":"b"}])", false},
    };
    std::printf("template bench: a %.1f MiB value; a %.1f MiB template\n", value.size() / 1048576.0,
                longTemplate.size() / 1048576.0);
    {
        double best = 1e300;
        for (int i = 0; i < 3; ++i) {
            const auto t0 = std::chrono::steady_clock::now();
            const record::TextSlots parsed = record::parseTextSlots(longTemplate);
            best = std::min(best, std::chrono::duration<double, std::milli>(
                                      std::chrono::steady_clock::now() - t0)
                                      .count());
        }
        std::printf(" the 1 MiB template's parse alone: %.2f ms\n", best);
    }
    StoreConfig cfg;
    cfg.spillRoot = spillRoot;
    for (size_t piece : {size_t{0}, size_t{256} << 10}) {
        std::printf(piece ? " slices of a 256 KiB piece (the web worker's):\n"
                          : " slices of 4 chunks:\n");
        for (const Case& c : cases) {
            double best = 1e300, slice = 0;
            size_t slices = 0;
            uint64_t size = 0;
            for (int round = 0; round < 3; ++round) {
                Store store(cfg);
                SlicedExecutor exec(piece ? 1 : 4, piece);
                Evaluator ev(store, exec);
                Graph g;
                const std::string& v = c.longValue ? value : std::string("<v&>");
                Node in;
                in.id = "v";
                in.kind = Node::Kind::Input;
                in.value = InputValue::bytes(store, reinterpret_cast<const uint8_t*>(v.data()),
                                             v.size(), c.type);
                g.addNode(in);
                Node b;
                b.id = "b";
                b.kind = Node::Kind::Input;
                b.value = InputValue::bytes(store, reinterpret_cast<const uint8_t*>("<b>"), 3,
                                            ValueType::Text);
                g.addNode(b);
                Node op;
                op.id = "op";
                op.op = kOp;
                op.params = {{"template", RawParam::ofString(c.tpl)},
                             {"slots", RawParam::ofString(c.slots)}};
                g.addNode(op);
                g.connect({{"v", "out"}, {"op", "slot1"}});
                if (!c.longValue) g.connect({{"b", "out"}, {"op", "slot2"}});
                ev.load(g);
                std::chrono::steady_clock::time_point at;
                double longest = 0;
                size_t count = 0;
                EvaluatorHooks hooks;
                hooks.sliceStart = [&](const std::vector<NodeId>&) {
                    at = std::chrono::steady_clock::now();
                };
                hooks.sliceEnd = [&](const std::vector<NodeId>&) {
                    ++count;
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
                double ms =
                    std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0)
                        .count();
                ev.setHooks({});
                if (!ok) {
                    std::printf("  %s: failed (%s)\n", c.name, tk->status().errorKey.c_str());
                    return;
                }
                if (ms < best) {
                    best = ms;
                    slice = longest;
                    slices = count;
                    size = static_cast<uint64_t>(std::max<int64_t>(tk->valueSize(), 0));
                }
            }
            std::printf(
                "  %-36s %8.0f ms (best of 3), %6zu slices, longest %.2f ms, %.1f MiB out\n",
                c.name, best, slices, slice, size / 1048576.0);
        }
    }
}

} // namespace bineye::bitsmixer::test
