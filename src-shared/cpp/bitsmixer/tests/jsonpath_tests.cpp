// JSONPath (record/jsonpath.h) against the JSONPath Compliance Test Suite (RFC 9535's), committed
// as data in src-shared/jsonpath/cts/ (its SOURCE.md): every case's selector parsed, refused when
// the suite says it's invalid, else run on the case's document (written by nlohmann's dump, read by
// Parse JSON's tokenizer) and its values and normalized paths compared with the suite's. The cases
// that call match() or search() (I-Regexp, RFC 9485: task 132) are counted apart too: they waited
// for the regex engine until task 132. Each case is a report line, compared between native and
// WebAssembly.
//
// Task 121: every case that passes is run again in steps of 1, 7 and 4096 (jsonpath::Evaluation),
// which must give the same nodes in the same order; then as the Query node runs it (record/query.h,
// in steps of 3), written back by Format, minified (record/format.h, in steps of 2). That text is
// the case's `jsonpath-query` report line: scripts/bitsmixer/query-oracle.py compares it, in
// Python, with the suite's result as JSON values, in order, and each match's text with its own
// text in the document.
//
// Format JSON's large case: Parse JSON's 1.2 MiB of mixed JSON (big-json.txt) formatted each way,
// in steps of 7 tokens; each output's sha256 and size is a `json-format` report line, which
// scripts/bitsmixer/json-oracle.py --report compares with its own layout of the file.
#include "check.h"
#include "vectors.h"
#include "core/chunk_sink.h"
#include "core/store.h"
#include "record/format.h"
#include "record/json_index.h"
#include "record/jsonpath.h"
#include "record/query.h"

#include <nlohmann/json.hpp>

#include <fstream>
#include <sstream>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

bool usesRegexp(const std::string& s) {
    return s.find("match(") != std::string::npos || s.find("search(") != std::string::npos;
}

} // namespace

void runJsonPathTests(Tally& t, const std::string& opsDir, std::ofstream* report) {
    std::string path = opsDir + "/../jsonpath/cts/cts.json";
    std::ifstream f(path, std::ios::binary);
    if (!t.check(f.good(), "jsonpath: the suite is there (" + path + ")")) return;
    std::stringstream ss;
    ss << f.rdbuf();
    json all = json::parse(ss.str());
    StoreConfig cfg;
    cfg.spill = false;
    cfg.memoryBudget = 256u << 20;
    Store store(cfg);
    int passed = 0, later = 0, total = 0, stepped = 0, queried = 0, regexCases = 0, regexPassed = 0;
    for (const json& c : all["tests"]) {
        ++total;
        std::string name = c["name"];
        std::string sel = c["selector"];
        int passedBefore = passed;
        bool invalid = c.value("invalid_selector", false);
        std::string outcome;
        std::shared_ptr<const jsonpath::Query> q;
        std::string refused;
        try {
            q = jsonpath::parse(sel);
        } catch (const jsonpath::PathError& e) {
            refused = e.name;
        }
        if (invalid) {
            outcome = q ? "accepted" : "refused";
            if (t.check(!q, "jsonpath: " + name + ": " + sel + " is refused")) ++passed;
        } else if (!q) {
            if (usesRegexp(sel) && refused == "pathFunctionLater") {
                outcome = "later (I-Regexp)";
                ++later;
            } else {
                outcome = "refused " + refused;
                t.check(false, "jsonpath: " + name + ": " + sel + " is refused (" + refused + ")");
            }
        } else {
            std::string doc = c["document"].dump();
            Rope in =
                ropeFromBytes(store, reinterpret_cast<const uint8_t*>(doc.data()), doc.size());
            ChunkSink sink(store);
            sink.appendShared(in);
            record::JsonIndexer ix(in, sink, {});
            while (!ix.step(1u << 20)) {
            }
            ix.finish();
            Rope rec = sink.finish();
            record::Reader r(rec);
            std::vector<jsonpath::Match> got;
            try {
                got = jsonpath::evaluate(*q, r, true);
            } catch (const jsonpath::PathError& e) {
                outcome = "error " + e.name;
            }
            json values = json::array(), paths = json::array();
            for (auto& m : got) {
                values.push_back(json::parse(r.raw(r.item(m.item))));
                paths.push_back(m.path);
            }
            bool ok = false;
            if (c.contains("result")) {
                ok = values == c["result"] && paths == c["result_paths"];
            } else if (c.contains("results")) {
                for (size_t i = 0; i < c["results"].size() && !ok; ++i) {
                    ok = values == c["results"][i] && paths == c["results_paths"][i];
                }
            }
            if (outcome.empty()) outcome = paths.dump();
            if (t.check(ok, "jsonpath: " + name + ": " + sel + " gives " + values.dump() + " at " +
                                paths.dump()))
                ++passed;
            if (ok) {
                // In steps: the same nodes, in the same order, whatever the budget
                for (uint64_t budget : {uint64_t{1}, uint64_t{7}, uint64_t{4096}}) {
                    jsonpath::Evaluation ev(q, r, true);
                    while (!ev.step(budget)) {
                    }
                    bool same = ev.size() == got.size();
                    for (size_t i = 0; same && i < got.size(); ++i) {
                        same = ev.item(i) == got[i].item && ev.path(i) == got[i].path;
                    }
                    if (same) ++stepped;
                    t.check(same, "jsonpath: " + name + ": in steps of " + std::to_string(budget) +
                                      ", the same nodes");
                }
                // The Query node's record, then Format, minified
                std::string text;
                try {
                    ChunkSink qs(store);
                    record::QueryRun run(r, q, {});
                    while (!run.step(3, qs)) {
                    }
                    Rope qrec = qs.finish();
                    record::Reader qr(qrec);
                    t.check(qr.valid() && qr.root().count == got.size(),
                            "jsonpath: " + name + ": the query's record holds every match");
                    ChunkSink fs(store);
                    record::FormatOptions fo;
                    fo.pretty = false;
                    record::FormatRun fmt(qr, fo);
                    while (!fmt.step(2, fs)) {
                    }
                    Rope ftext = fs.finish();
                    text.resize(static_cast<size_t>(ftext.size()));
                    ftext.read(0, text.size(), reinterpret_cast<uint8_t*>(text.data()));
                } catch (const jsonpath::PathError& e) {
                    t.check(false, "jsonpath: " + name + ": the query failed: " + e.name);
                }
                if (report && report->is_open()) {
                    *report << json{{"op", "jsonpath-query"},
                                    {"file", "jsonpath/cts/cts.json"},
                                    {"case", name},
                                    {"document", doc},
                                    {"result", text}}
                                   .dump()
                            << "\n";
                }
                ++queried;
            }
        }
        if (usesRegexp(sel)) {
            ++regexCases;
            if (passed > passedBefore) ++regexPassed;
        }
        if (report && report->is_open()) {
            *report << json{{"op", "jsonpath-cts"},
                            {"file", "jsonpath/cts/cts.json"},
                            {"case", name},
                            {"result", outcome}}
                           .dump()
                    << "\n";
        }
    }
    std::printf("jsonpath: %d cases, %d passed; %d call match() or search(), %d of them passed\n",
                total, passed, regexCases, regexPassed);
    t.check(later == 0, "jsonpath: no case waits for I-Regexp");
    std::printf(
        "jsonpath: %d stepped runs equal, %d queried and formatted (query-oracle.py checks)\n",
        stepped, queried);

    // Format JSON on 1.2 MiB of mixed JSON, each way
    const std::string big = "parse/json-parse/vectors/big-json.txt";
    std::ifstream bf(opsDir + "/" + big, std::ios::binary);
    if (!t.check(bf.good(), "json-format: " + big + " is there")) return;
    std::stringstream bs;
    bs << bf.rdbuf();
    std::string text = bs.str();
    Rope in = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(text.data()), text.size());
    ChunkSink sink(store);
    sink.appendShared(in);
    record::JsonIndexer ix(in, sink, {});
    while (!ix.step(1u << 20)) {
    }
    ix.finish();
    Rope rec = sink.finish();
    record::Reader r(rec);
    struct Way {
        const char* style;
        const char* indent;
        bool pretty;
        const char* chars;
    };
    for (const Way& w : {Way{"pretty", "two", true, "  "}, Way{"pretty", "four", true, "    "},
                         Way{"pretty", "tab", true, "\t"}, Way{"minified", "", false, ""}}) {
        ChunkSink out(store);
        record::FormatOptions fo;
        fo.pretty = w.pretty;
        fo.indent = w.chars;
        record::FormatRun fmt(r, fo);
        while (!fmt.step(7, out)) {
        }
        Rope formatted = out.finish();
        std::string sha = sha256Hex(formatted);
        t.check(formatted.size() > 0, std::string("json-format: ") + big + ", " + w.style);
        std::printf("json-format: %s, %s %s: %llu bytes, sha256 %s\n", big.c_str(), w.style,
                    w.indent, static_cast<unsigned long long>(formatted.size()), sha.c_str());
        if (report && report->is_open()) {
            json line = {{"op", "json-format"},
                         {"file", big},
                         {"style", w.style},
                         {"sha256", sha},
                         {"size", formatted.size()}};
            if (w.pretty) line["indent"] = w.indent;
            *report << line.dump() << "\n";
        }
    }
}

} // namespace bineye::bitsmixer::test
