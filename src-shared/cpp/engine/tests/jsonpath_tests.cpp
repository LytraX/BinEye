// JSONPath (record/jsonpath.h) against the JSONPath Compliance Test Suite (RFC 9535's), committed
// as data in src-shared/jsonpath/cts/ (its SOURCE.md): every case's selector parsed, refused when
// the suite says it's invalid, else run on the case's document (written by nlohmann's dump, read by
// Parse JSON's tokenizer) and its values and normalized paths compared with the suite's. The cases
// that call match() or search() wait for I-Regexp (RFC 9485, the regex engine): counted apart,
// never as passed. Each case is a report line, compared between native and WebAssembly.
#include "check.h"
#include "core/chunk_sink.h"
#include "core/store.h"
#include "record/json_index.h"
#include "record/jsonpath.h"

#include <nlohmann/json.hpp>

#include <fstream>
#include <sstream>
#include <string>
#include <vector>

namespace bm::test {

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
    int passed = 0, later = 0, total = 0;
    for (const json& c : all["tests"]) {
        ++total;
        std::string name = c["name"];
        std::string sel = c["selector"];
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
    std::printf("jsonpath: %d cases, %d passed, %d wait for I-Regexp\n", total, passed, later);
}

} // namespace bm::test
