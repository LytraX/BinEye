// Parse YAML and Parse TOML against their formats' own test suites (task 124), committed as data
// (their SOURCE.md files); no code of the suites is used.
//
// - **YAML** (src-shared/yaml/test-suite): every case of the YAML test suite that has a JSON form
//   (in.json, one JSON value per document). Its in.yaml is read with Document: All, written back
//   by Format JSON, minified, and compared with the suite's JSON as values (nlohmann's, which
//   compares numbers by value). Document: First gives the first document. The three cases that
//   also say `error` must be refused. Each case is a `yaml-suite` report line, which
//   scripts/bitsmixer/yaml-oracle.py --report compares again, in Python, with the suite's JSON.
// - **TOML** (src-shared/toml/toml-test): the files toml-test lists for TOML 1.0.0. A valid case's
//   record is written as toml-test's tagged JSON ({"type": "integer", "value": "42"}) and compared
//   with the suite's .json; an invalid case must be refused. Each case is a `toml-suite` report
//   line, which scripts/bitsmixer/toml-oracle.py --report compares with the suite's JSON and with
//   Python's tomllib.
// - **XML** (src-shared/xml/xmlconf, task 125): the W3C XML Conformance Test Suite's cases that
//   scripts/bitsmixer/xml-suite.py picked (cases.json: XML 1.0 fifth edition, valid and not
//   well-formed, each skip with its reason). A valid case's record is written in the suite's
//   canonical form (James Clark's: no declaration, doctype or comment, attributes sorted, every
//   special character a reference) and compared with its out/ file; a not-well-formed case must be
//   refused. Each case is an `xml-suite` report line, which xml-suite.py --report checks again
//   from expat's events.
#include "check.h"
#include "vectors.h"
#include "core/chunk_sink.h"
#include "core/errors.h"
#include "core/store.h"
#include "record/format.h"
#include "record/scalar_text.h"
#include "record/toml_index.h"
#include "record/xml_index.h"
#include "record/xml_text.h"
#include "record/yaml_index.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <cstdlib>
#include <fstream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

namespace bm::test {

using json = nlohmann::json;

namespace {

bool readFile(const std::string& path, std::string& out) {
    std::ifstream f(path, std::ios::binary);
    if (!f.good()) return false;
    std::stringstream ss;
    ss << f.rdbuf();
    out = ss.str();
    return true;
}

std::string errorText(const record::ParseError& e) {
    std::string s = "error " + e.name;
    for (auto& [k, v] : e.values) s += " " + k + "=" + v;
    return s;
}

// Parses `text` as YAML; the record's JSON (Format JSON, minified), or the error
std::string yamlToJson(Store& store, const std::string& text, bool all, bool& refused) {
    refused = false;
    Rope in = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(text.data()), text.size());
    ChunkSink sink(store);
    sink.appendShared(in);
    try {
        record::YamlOptions opt;
        opt.allDocuments = all;
        record::YamlIndexer ix(in, sink, opt);
        while (!ix.step(1u << 20)) {
        }
        ix.finish();
    } catch (const record::ParseError& e) {
        refused = true;
        return errorText(e);
    }
    Rope rec = sink.finish();
    record::Reader r(rec);
    if (!r.valid()) {
        refused = true;
        return "error notRecord";
    }
    try {
        ChunkSink fs(store);
        record::FormatOptions fo;
        fo.pretty = false;
        record::FormatRun fmt(r, fo);
        while (!fmt.step(64, fs)) {
        }
        Rope t = fs.finish();
        std::string s(static_cast<size_t>(t.size()), '\0');
        t.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
        return s;
    } catch (const record::FormatError& e) {
        refused = true;
        return "error format " + e.name + " at " + e.path;
    } catch (const OpError& e) {
        refused = true;
        return std::string("error ") + e.id().name;
    }
}

std::string cut(const std::string& s, size_t n = 160) {
    return s.size() <= n ? s : s.substr(0, n) + "…";
}

void runYamlSuite(Tally& t, const std::string& opsDir, std::ofstream* report, Store& store) {
    const std::string dir = opsDir + "/../yaml/test-suite";
    std::string manifest;
    if (!t.check(readFile(dir + "/cases.json", manifest), "yaml-suite: " + dir + " is there"))
        return;
    json cases = json::parse(manifest)["cases"];
    // The cases rapidyaml reads wrong (src-shared/yaml/ryml-fails.json, with the reasons)
    std::string fails;
    t.check(readFile(dir + "/../ryml-fails.json", fails), "yaml-suite: ryml-fails.json is there");
    json known = fails.empty() ? json::object() : json::parse(fails)["cases"];
    int total = 0, passed = 0, refusedOk = 0, inRyml = 0;
    for (const json& c : cases) {
        std::string id = c["id"];
        bool expectError = c.value("error", false);
        std::string yaml, expected;
        readFile(dir + "/" + id + "/in.yaml", yaml);
        readFile(dir + "/" + id + "/in.json", expected);
        ++total;
        bool refused = false;
        std::string got = yamlToJson(store, yaml, true, refused);
        std::string outcome;
        if (expectError) {
            outcome = refused ? "refused" : "accepted";
            if (t.check(refused,
                        "yaml-suite: " + id + " (" + std::string(c["name"]) + ") is refused")) {
                ++refusedOk;
            }
        } else {
            // The suite's JSON: one value per document
            std::vector<json> docs;
            std::istringstream es(expected);
            for (;;) {
                es >> std::ws;
                if (es.peek() == EOF) break;
                json v;
                es >> v;
                docs.push_back(std::move(v));
            }
            bool ok = false;
            if (!refused) {
                try {
                    json g = json::parse(got);
                    ok = g == json(docs);
                } catch (const std::exception&) {
                    ok = false;
                }
            }
            if (ok && !docs.empty()) {
                // Document: First gives the first
                bool r1 = false;
                std::string first = yamlToJson(store, yaml, false, r1);
                ok = !r1 && json::parse(first) == docs[0];
                if (!ok) got = "First: " + first;
            }
            if (known.contains(id)) {
                // ryml's: counted apart, and checked to stay as it is
                t.check(!ok, "yaml-suite: " + id + " passes now: take it off ryml-fails.json");
                if (!ok) ++inRyml;
                outcome = "ryml: " + got;
            } else {
                t.check(ok, "yaml-suite: " + id + " (" + std::string(c["name"]) + "): " + cut(got) +
                                " | expected " + cut(json(docs).dump()));
                if (ok) ++passed;
                outcome = got;
            }
        }
        if (report && report->is_open()) {
            *report << json{{"op", "yaml-suite"},
                            {"file", "yaml/test-suite/" + id + "/in.yaml"},
                            {"case", id},
                            {"result", outcome}}
                           .dump()
                    << "\n";
        }
    }
    std::printf(
        "yaml-suite: %d cases, %d equal the suite's JSON, %d refused as the suite says, "
        "%d that ryml reads wrong (ryml-fails.json)\n",
        total, passed, refusedOk, inRyml);
}

// ---- TOML
// -----------------------------------------------------------------------------------------

// toml-test's tagged JSON of a record's value
json tagged(const record::Reader& r, const record::Item& it, int depth = 0) {
    if (depth > 512) return nullptr;
    using record::Kind;
    switch (it.kind) {
    case Kind::Object: {
        json o = json::object();
        for (uint64_t k = 0; k < it.count; ++k) {
            record::Item c = r.child(it, k);
            o[r.key(c)] = tagged(r, c, depth + 1);
        }
        return o;
    }
    case Kind::Array: {
        json a = json::array();
        for (uint64_t k = 0; k < it.count; ++k) a.push_back(tagged(r, r.child(it, k), depth + 1));
        return a;
    }
    case Kind::True:
    case Kind::False:
        return json{{"type", "bool"}, {"value", it.kind == Kind::True ? "true" : "false"}};
    case Kind::Number: {
        bool integer = (it.flags & record::kInteger) != 0;
        std::string v = r.numberText(it);
        if (v.empty()) {
            // inf and nan, as toml-test writes them
            std::string raw = r.raw(it);
            v = raw[0] == '+' ? raw.substr(1) : raw;
        }
        return json{{"type", integer ? "integer" : "float"}, {"value", v}};
    }
    case Kind::String: {
        static const char* kinds[] = {"string", "datetime", "datetime-local", "date-local",
                                      "time-local"};
        uint16_t d = record::style::date(it.style);
        return json{{"type", kinds[d <= 4 ? d : 0]}, {"value", d ? r.raw(it) : r.text(it)}};
    }
    default:
        return nullptr;
    }
}

// A date-time as RFC 3339 compares it: `T` and `Z` upper case (TOML also writes a space and a
// lower case t or z)
std::string normalDate(std::string v) {
    if (v.size() > 10 && (v[10] == ' ' || v[10] == 't')) v[10] = 'T';
    for (char& c : v) {
        if (c == 'z') c = 'Z';
    }
    // A fraction of a second, its trailing zeros dropped (.600 is .6)
    size_t dot = v.find('.');
    if (dot != std::string::npos) {
        size_t end = dot + 1;
        while (end < v.size() && v[end] >= '0' && v[end] <= '9') ++end;
        size_t last = end;
        while (last > dot + 1 && v[last - 1] == '0') --last;
        if (last == dot + 1) last = dot;
        v = v.substr(0, last) + v.substr(end);
    }
    return v;
}

// toml-test's comparison of tagged values: the same types, floats by value (nan is nan),
// date-times as RFC 3339 times, everything else by its text
bool sameTagged(const json& a, const json& b) {
    if (a.is_object() && a.contains("type") && a.contains("value") && a.size() == 2 &&
        b.is_object() && b.contains("type") && b.contains("value") && b.size() == 2) {
        std::string ta = a["type"], tb = b["type"], va = a["value"], vb = b["value"];
        if (ta != tb) return false;
        if (ta == "float") {
            auto num = [](std::string s) {
                if (s == "nan" || s == "+nan" || s == "-nan") return std::nan("");
                if (s == "inf" || s == "+inf") return HUGE_VAL;
                if (s == "-inf") return -HUGE_VAL;
                return std::strtod(s.c_str(), nullptr);
            };
            double x = num(va), y = num(vb);
            return (std::isnan(x) && std::isnan(y)) || x == y;
        }
        if (ta.rfind("date", 0) == 0 || ta.rfind("time", 0) == 0) {
            return normalDate(va) == normalDate(vb);
        }
        return va == vb;
    }
    if (a.is_object() && b.is_object()) {
        if (a.size() != b.size()) return false;
        for (auto it = a.begin(); it != a.end(); ++it) {
            if (!b.contains(it.key()) || !sameTagged(it.value(), b[it.key()])) return false;
        }
        return true;
    }
    if (a.is_array() && b.is_array()) {
        if (a.size() != b.size()) return false;
        for (size_t i = 0; i < a.size(); ++i) {
            if (!sameTagged(a[i], b[i])) return false;
        }
        return true;
    }
    return a == b;
}

void runTomlSuite(Tally& t, const std::string& opsDir, std::ofstream* report, Store& store) {
    const std::string dir = opsDir + "/../toml/toml-test";
    std::string list;
    if (!t.check(readFile(dir + "/files-toml-1.0.0", list), "toml-suite: " + dir + " is there"))
        return;
    std::istringstream ls(list);
    std::string rel;
    int valid = 0, validOk = 0, invalid = 0, invalidOk = 0;
    while (ls >> rel) {
        if (rel.size() < 5 || rel.substr(rel.size() - 5) != ".toml") continue;
        std::string text;
        readFile(dir + "/" + rel, text);
        bool isValid = rel.rfind("valid/", 0) == 0;
        Rope in = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(text.data()), text.size());
        ChunkSink sink(store);
        sink.appendShared(in);
        std::string outcome;
        bool refused = false;
        try {
            record::TomlIndexer ix(in, sink, {});
            while (!ix.step(7)) {
            }
            ix.finish();
        } catch (const record::ParseError& e) {
            refused = true;
            outcome = errorText(e);
        }
        if (!refused) {
            Rope rec = sink.finish();
            record::Reader r(rec);
            outcome = r.valid() ? tagged(r, r.root()).dump() : "error notRecord";
            refused = !r.valid();
        }
        if (isValid) {
            ++valid;
            std::string want;
            readFile(dir + "/" + rel.substr(0, rel.size() - 5) + ".json", want);
            bool ok = !refused && sameTagged(json::parse(outcome), json::parse(want));
            if (t.check(ok, "toml-suite: " + rel + " gives " + cut(outcome) + " | expected " +
                                cut(json::parse(want).dump()))) {
                ++validOk;
            }
        } else {
            ++invalid;
            if (t.check(refused, "toml-suite: " + rel + " is refused")) ++invalidOk;
        }
        if (report && report->is_open()) {
            *report << json{{"op", "toml-suite"},
                            {"file", "toml/toml-test/" + rel},
                            {"result", outcome}}
                           .dump()
                    << "\n";
        }
    }
    std::printf("toml-suite: %d valid, %d equal the suite's JSON; %d invalid, %d refused\n", valid,
                validOk, invalid, invalidOk);
}

// James Clark's canonical form of an XML record (the suite's out/ files)
void canonicalText(const std::string& t, std::string& out) {
    for (char c : t) {
        switch (c) {
        case '&':
            out += "&amp;";
            break;
        case '<':
            out += "&lt;";
            break;
        case '>':
            out += "&gt;";
            break;
        case '"':
            out += "&quot;";
            break;
        case '\t':
            out += "&#9;";
            break;
        case '\n':
            out += "&#10;";
            break;
        case '\r':
            out += "&#13;";
            break;
        default:
            out += c;
        }
    }
}

void canonical(const record::Reader& r, const record::Item& it, std::string& out, int depth) {
    using record::Kind;
    if (depth > 4096) throw std::runtime_error("too deep");
    switch (it.kind) {
    case Kind::Document:
        for (uint64_t k = 0; k < it.count; ++k) canonical(r, r.child(it, k), out, depth + 1);
        break;
    case Kind::Element: {
        out += "<" + r.key(it);
        std::vector<std::pair<std::string, std::string>> atts;
        for (uint64_t k = 0; k < it.attrs; ++k) {
            record::Item a = r.child(it, k);
            atts.push_back({r.key(a), r.text(a)});
        }
        std::sort(atts.begin(), atts.end());
        for (auto& [n, v] : atts) {
            out += " " + n + "=\"";
            canonicalText(v, out);
            out += "\"";
        }
        out += ">";
        for (uint64_t k = it.attrs; k < it.count; ++k) canonical(r, r.child(it, k), out, depth + 1);
        out += "</" + r.key(it) + ">";
        break;
    }
    case Kind::Text:
    case Kind::CData:
        canonicalText(r.text(it), out);
        break;
    case Kind::PI:
        out += "<?" + r.key(it) + " " + r.text(it) + "?>";
        break;
    default: // comments and the doctype aren't in the first canonical form
        break;
    }
}

void runXmlSuite(Tally& t, const std::string& opsDir, std::ofstream* report, Store& store) {
    const std::string dir = opsDir + "/../xml/xmlconf";
    std::string list;
    if (!t.check(readFile(dir + "/cases.json", list), "xml-suite: " + dir + " is there")) return;
    json all = json::parse(list);
    int valid = 0, validOk = 0, invalid = 0, invalidOk = 0, skipped = 0;
    for (const json& c : all["cases"]) {
        if (c.contains("skip")) {
            ++skipped;
            continue;
        }
        std::string rel = c["uri"], text;
        readFile(dir + "/" + rel, text);
        bool isValid = c["type"] == "valid";
        Rope in = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(text.data()), text.size());
        ChunkSink sink(store);
        sink.appendShared(in);
        std::string outcome;
        bool refused = false;
        try {
            record::XmlIndexer ix(in, sink, {});
            // Steps of 7 bytes: every construct cut across steps
            while (!ix.step(7)) {
            }
            ix.finish();
        } catch (const record::ParseError& e) {
            refused = true;
            outcome = errorText(e);
        }
        if (!refused) {
            Rope rec = sink.finish();
            record::Reader r(rec);
            if (!r.valid()) {
                refused = true;
                outcome = "error notRecord";
            } else {
                canonical(r, r.root(), outcome, 0);
            }
        }
        std::string id = c["id"];
        if (isValid) {
            ++valid;
            std::string want;
            bool hasOut =
                c.contains("output") && readFile(dir + "/" + c["output"].get<std::string>(), want);
            bool ok = !refused && (!hasOut || outcome == want);
            if (t.check(ok, "xml-suite: " + id + " (" + rel + ") gives " + cut(outcome) +
                                " | expected " + cut(hasOut ? want : "a record"))) {
                ++validOk;
            }
        } else {
            ++invalid;
            if (t.check(refused, "xml-suite: " + id + " (" + rel + ") is refused")) ++invalidOk;
        }
        if (report && report->is_open()) {
            *report << json{{"op", "xml-suite"}, {"file", rel}, {"result", outcome}}.dump() << "\n";
        }
    }
    std::printf(
        "xml-suite: %d valid, %d equal the suite's output; %d not well-formed, %d refused; "
        "%d skipped (cases.json says why)\n",
        valid, validOk, invalid, invalidOk, skipped);
}

} // namespace

// The scalars both readers run (the page's in Jest): their text from their raw bytes and style
void runScalarVectors(Tally& t, const std::string& opsDir) {
    const std::string file = opsDir + "/../typescript/bitsmixer/record/scalar-text-vectors.json";
    std::string text;
    if (!t.check(readFile(file, text), "scalar-text: " + file + " is there")) return;
    json all = json::parse(text);
    int n = 0;
    for (const json& c : all["yaml"]) {
        std::string raw = c["raw"], want = c["text"];
        std::string got = record::yaml::scalarText(raw, c["style"].get<uint16_t>(),
                                                   c.value("indent", uint32_t{0}));
        t.check(got == want, "scalar-text: YAML " + json(raw).dump() + " is " + json(got).dump());
        ++n;
    }
    for (const json& c : all["toml"]) {
        std::string raw = c["raw"], want = c["text"];
        std::string got = record::toml::stringText(raw, c["style"].get<uint16_t>());
        t.check(got == want, "scalar-text: TOML " + json(raw).dump() + " is " + json(got).dump());
        ++n;
    }
    std::printf("scalar-text: %d cases\n", n);
}

// XML's texts both readers decode (the page's in Jest): their text from their raw bytes, as expat
// gives it (task 125, xml-oracle.py)
void runXmlTextVectors(Tally& t, const std::string& opsDir) {
    const std::string file = opsDir + "/../typescript/bitsmixer/record/xml-text-vectors.json";
    std::string text;
    if (!t.check(readFile(file, text), "xml-text: " + file + " is there")) return;
    json all = json::parse(text);
    const std::map<std::string, record::Kind> kinds = {{"text", record::Kind::Text},
                                                       {"cdata", record::Kind::CData},
                                                       {"attribute", record::Kind::Attribute},
                                                       {"comment", record::Kind::Comment},
                                                       {"pi", record::Kind::PI}};
    int n = 0;
    for (const json& c : all["cases"]) {
        std::string raw = c["raw"], want = c["text"];
        std::string got =
            record::xml::itemText(kinds.at(c["kind"].get<std::string>()),
                                  c["style"].get<uint16_t>(), c["flags"].get<uint8_t>(), raw);
        t.check(got == want, "xml-text: " + c["kind"].get<std::string>() + " " + json(raw).dump() +
                                 " is " + json(got).dump() + " | expected " + json(want).dump());
        ++n;
    }
    std::printf("xml-text: %d cases\n", n);
}

void runSuiteTests(Tally& t, const std::string& opsDir, std::ofstream* report) {
    runScalarVectors(t, opsDir);
    runXmlTextVectors(t, opsDir);
    StoreConfig cfg;
    cfg.spill = false;
    cfg.memoryBudget = 256u << 20;
    Store store(cfg);
    runYamlSuite(t, opsDir, report, store);
    runTomlSuite(t, opsDir, report, store);
    runXmlSuite(t, opsDir, report, store);
}

} // namespace bm::test
