// XPath 1.0 (record/xpath.h) against its made vectors (src-shared/xml/xpath-vectors.json, task
// 125): every case's document read by Parse XML's parser, its expression run, and the result
// (a node-set's nodes as index paths with their kind and string-value; a string, a number or a
// boolean as its string) compared with what scripts/bitsmixer/xpath-oracle.py worked out, an
// evaluator of its own over Python's minidom. An error case must be refused with its name.
//
// Every case is run whole, then again in steps of 1, 7 and 4096 (xpath::Evaluation): the same
// result each time. Each case is an `xpath` report line, compared between native and WebAssembly
// and checked again by xpath-oracle.py --report.
#include "check.h"
#include "vectors.h"
#include "core/chunk_sink.h"
#include "core/store.h"
#include "record/xml_index.h"
#include "record/xpath.h"

#include <nlohmann/json.hpp>

#include <fstream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

namespace bm::test {

using json = nlohmann::json;

namespace {

bool readAll(const std::string& path, std::string& out) {
    std::ifstream f(path, std::ios::binary);
    if (!f.good()) return false;
    std::stringstream ss;
    ss << f.rdbuf();
    out = ss.str();
    return true;
}

const char* kindWord(const std::string& k) {
    if (k == "processing instruction") return "pi";
    return k.c_str();
}

// The result as the oracle writes it, or {"error": name}
json resultOf(const record::Reader& r, const std::string& expr, uint64_t steps) {
    try {
        auto e = xpath::parse(expr);
        xpath::Evaluation ev(e, r);
        while (!ev.step(steps)) {
        }
        json out;
        switch (ev.type()) {
        case xpath::Type::NodeSet: {
            out["type"] = "node-set";
            json nodes = json::array();
            for (const xpath::Node& n : ev.nodes()) {
                std::string k = ev.kindName(n);
                nodes.push_back(
                    {ev.indexPath(n), k == "processing instruction" ? "pi" : k, ev.stringValue(n)});
            }
            out["nodes"] = nodes;
            break;
        }
        case xpath::Type::String:
            out = {{"type", "string"}, {"value", ev.string()}};
            break;
        case xpath::Type::Number:
            out = {{"type", "number"}, {"value", ev.string()}};
            break;
        case xpath::Type::Boolean:
            out = {{"type", "boolean"}, {"value", ev.boolean() ? "true" : "false"}};
            break;
        }
        return out;
    } catch (const xpath::XPathError& e) {
        return json{{"error", e.name}};
    }
}

} // namespace

void runXPathTests(Tally& t, const std::string& opsDir, std::ofstream* report) {
    const std::string file = opsDir + "/../xml/xpath-vectors.json";
    std::string text;
    if (!t.check(readAll(file, text), "xpath: " + file + " is there")) return;
    json all = json::parse(text);
    StoreConfig cfg;
    cfg.spill = false;
    cfg.memoryBudget = 64u << 20;
    Store store(cfg);
    std::map<std::string, Rope> records;
    for (auto& [name, doc] : all["docs"].items()) {
        std::string d = doc.get<std::string>();
        Rope in = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(d.data()), d.size());
        ChunkSink sink(store);
        sink.appendShared(in);
        try {
            record::XmlIndexer ix(in, sink, {});
            while (!ix.step(1u << 20)) {
            }
            ix.finish();
        } catch (const record::ParseError& e) {
            t.check(false, "xpath: the document " + name + " parses (" + e.name + ")");
            continue;
        }
        records.emplace(name, sink.finish());
    }
    int n = 0, ok = 0;
    for (const json& c : all["cases"]) {
        std::string doc = c["doc"], expr = c["expr"];
        auto f = records.find(doc);
        if (f == records.end()) continue;
        record::Reader r(f->second);
        json got = resultOf(r, expr, UINT64_MAX);
        json want = c["expected"];
        ++n;
        bool same = got == want;
        if (t.check(same, "xpath: " + doc + " " + json(expr).dump() + " gives " +
                              got.dump().substr(0, 300) + " | expected " +
                              want.dump().substr(0, 300))) {
            ++ok;
        }
        // In steps: the same result whatever the budget
        for (uint64_t steps : {uint64_t{1}, uint64_t{7}, uint64_t{4096}}) {
            json again = resultOf(r, expr, steps);
            t.check(again == got, "xpath: " + doc + " " + json(expr).dump() + " in steps of " +
                                      std::to_string(steps) + " gives the same");
        }
        if (report && report->is_open()) {
            *report << json{{"op", "xpath"}, {"doc", doc}, {"expr", expr}, {"result", got.dump()}}
                           .dump()
                    << "\n";
        }
    }
    std::printf("xpath: %d cases, %d as the oracle says\n", n, ok);
}

} // namespace bm::test
