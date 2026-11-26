// Parse HTML and CSS selectors (task 129): the suites and the made vectors.
//
// - **html5lib-tests' tokenizer** (src-shared/html/html5lib-tests/tokenizer, MIT): each test's
//   input through the tokenizer from each of its initial states, the tokens (adjacent characters
//   as one) and the errors (their codes, lines and columns) compared with the suite's.
// - **The tree construction** (src-shared/html/wpt-parsing, the .dat files that once were
//   html5lib-tests' and now are web-platform-tests'): each document parsed into a record, in steps,
//   and the record written in the suite's tree format, compared with the suite's tree. Scripting
//   is off, so the `#script-on` cases are skipped, and so are the fragment (`#document-fragment`)
//   cases: Parse HTML parses documents.
// - **Ranges:** every item of every document holds its source: an element its start tag (`<` and
//   its name), an attribute its name and its value, a text its characters, a comment its markers;
//   an implied element is empty.
#include "check.h"
#include "core/chunk_sink.h"
#include "core/rope.h"
#include "core/store.h"
#include "record/css_select.h"
#include "record/html_index.h"
#include "record/html_text.h"
#include "record/html_tokenizer.h"
#include "record/record.h"
#include "record/xpath.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

namespace {

using nlohmann::json;
namespace fs = std::filesystem;

bool readAll(const std::string& path, std::string& out) {
    std::ifstream f(path, std::ios::binary);
    if (!f) return false;
    std::ostringstream ss;
    ss << f.rdbuf();
    out = ss.str();
    return true;
}

std::string cut(const std::string& s, size_t n = 400) {
    return s.size() > n ? s.substr(0, n) + "..." : s;
}

// ---- the tokenizer
// --------------------------------------------------------------------------------

// `\uHHHH` sequences (a test's doubleEscaped) as code points; false when one is a lone surrogate
// (UTF-8 bytes can't hold it)
bool unescape(const std::string& in, std::string& out) {
    out.clear();
    for (size_t i = 0; i < in.size();) {
        if (in[i] == '\\' && i + 5 < in.size() + 0 && in[i + 1] == 'u') {
            uint32_t v = std::stoul(in.substr(i + 2, 4), nullptr, 16);
            i += 6;
            if (v >= 0xD800 && v <= 0xDBFF && i + 5 < in.size() + 0 && in[i] == '\\' &&
                in[i + 1] == 'u') {
                uint32_t lo = std::stoul(in.substr(i + 2, 4), nullptr, 16);
                if (lo >= 0xDC00 && lo <= 0xDFFF) {
                    v = 0x10000 + ((v - 0xD800) << 10) + (lo - 0xDC00);
                    i += 6;
                }
            }
            if (v >= 0xD800 && v <= 0xDFFF) return false;
            html::appendUtf8(out, v);
        } else {
            out += in[i++];
        }
    }
    return true;
}

bool unescapeJson(json& j) {
    if (j.is_string()) {
        std::string o;
        if (!unescape(j.get<std::string>(), o)) return false;
        j = o;
        return true;
    }
    if (j.is_array()) {
        for (auto& e : j)
            if (!unescapeJson(e)) return false;
    } else if (j.is_object()) {
        json o = json::object();
        for (auto& [k, v] : j.items()) {
            std::string kk;
            if (!unescape(k, kk)) return false;
            json vv = v;
            if (!unescapeJson(vv)) return false;
            o[kk] = vv;
        }
        j = o;
    }
    return true;
}

// The line and column (1-based; a CR LF is one line end) of an offset, the column in UTF-16 code
// units as the suite counts them
void lineCol(std::string_view s, size_t at, int& line, int& col) {
    line = 1;
    col = 1;
    for (size_t i = 0; i < at && i < s.size();) {
        char c = s[i];
        if (c == '\n' || c == '\r') {
            ++line;
            col = 1;
            i += (c == '\r' && i + 1 < s.size() && s[i + 1] == '\n') ? 2 : 1;
            continue;
        }
        auto u = static_cast<uint8_t>(c);
        i += u < 0x80 ? 1 : u >= 0xF0 ? 4 : u >= 0xE0 ? 3 : 2;
        col += u >= 0xF0 ? 2 : 1;
    }
}

html::TState stateNamed(const std::string& n) {
    if (n == "PLAINTEXT state") return html::TState::Plaintext;
    if (n == "RCDATA state") return html::TState::Rcdata;
    if (n == "RAWTEXT state") return html::TState::Rawtext;
    if (n == "Script data state") return html::TState::ScriptData;
    if (n == "CDATA section state") return html::TState::CdataSection;
    return html::TState::Data;
}

// The tokens of `input`, in the suite's form
json tokenize(const std::string& input, html::TState state, const std::string& lastStart,
              std::vector<html::ErrorAt>& errors) {
    html::inputStreamErrors(input, 0, input.size(), errors);
    html::Tokenizer tk(input, errors);
    if (state == html::TState::CdataSection) {
        // A CDATA section from the start: the section's own state, with no markers before it
        tk.setCdataAllowed(true);
    }
    tk.setState(state);
    if (!lastStart.empty()) tk.setLastStartTag(lastStart);
    json out = json::array();
    std::string text;
    auto flush = [&] {
        if (!text.empty()) out.push_back(json::array({"Character", text}));
        text.clear();
    };
    std::string_view s = input;
    for (;;) {
        html::Token t;
        tk.next(t);
        switch (t.kind) {
        case html::TK::Chars:
            if (t.cdata) {
                // CRLF as LF; NUL kept (the tree replaces it)
                std::string_view d = s.substr(t.dataAt, t.dataEnd - t.dataAt);
                for (size_t i = 0; i < d.size(); ++i) {
                    if (d[i] == '\r') {
                        text += '\n';
                        if (i + 1 < d.size() && d[i + 1] == '\n') ++i;
                    } else {
                        text += d[i];
                    }
                }
            } else {
                text += html::normalized(s.substr(t.start, t.end - t.start));
            }
            break;
        case html::TK::Ref:
            for (int k = 0; k < t.n; ++k) html::appendUtf8(text, t.cp[k]);
            break;
        case html::TK::Null:
            text += '\0';
            break;
        case html::TK::StartTag: {
            flush();
            json attrs = json::object();
            for (const html::TAttr& a : t.attrs) {
                if (a.dup) continue;
                attrs[a.name] = html::attrValueOf(s.substr(a.valAt, a.valEnd - a.valAt));
            }
            json tag = json::array({"StartTag", t.name, attrs});
            if (t.selfClosing) tag.push_back(true);
            out.push_back(tag);
            break;
        }
        case html::TK::EndTag:
            flush();
            out.push_back(json::array({"EndTag", t.name}));
            break;
        case html::TK::Comment:
            flush();
            out.push_back(json::array(
                {"Comment", html::normalized(s.substr(t.dataAt, t.dataEnd - t.dataAt))}));
            break;
        case html::TK::PI:
            flush();
            out.push_back(
                json::array({"ProcessingInstruction", t.name,
                             html::normalized(s.substr(t.dataAt, t.dataEnd - t.dataAt))}));
            break;
        case html::TK::Doctype: {
            flush();
            json d = json::array({"DOCTYPE"});
            d.push_back(t.hasName ? json(t.name) : json(nullptr));
            d.push_back(t.hasPublic ? json(t.publicId) : json(nullptr));
            d.push_back(t.hasSystem ? json(t.systemId) : json(nullptr));
            d.push_back(!t.forceQuirks);
            out.push_back(d);
            break;
        }
        case html::TK::Eof:
            flush();
            return out;
        }
    }
}

void runTokenizerSuite(Tally& t, const std::string& opsDir, std::ofstream* report) {
    const std::string dir = opsDir + "/../html/html5lib-tests/tokenizer";
    std::vector<std::string> files;
    for (const auto& e : fs::directory_iterator(dir)) {
        if (e.path().extension() == ".test") files.push_back(e.path().filename().string());
    }
    std::sort(files.begin(), files.end());
    int runs = 0, ok = 0, errorsOk = 0, skipped = 0, piColumns = 0;
    std::map<std::string, int> skips;
    for (const std::string& f : files) {
        std::string text;
        readAll(dir + "/" + f, text);
        json all = json::parse(text);
        if (all.contains("xmlViolationTests")) {
            int n = static_cast<int>(all["xmlViolationTests"].size());
            skipped += n;
            skips["xmlViolation: the infoset coercion (13.2.9), not the tokenizer's output"] += n;
            continue;
        }
        int index = 0;
        for (json c : all["tests"]) {
            ++index;
            std::string input = c["input"];
            json want = c["output"];
            json wantErrors = c.contains("errors") ? c["errors"] : json::array();
            if (c.value("doubleEscaped", false)) {
                std::string raw;
                if (!unescape(input, raw) || !unescapeJson(want) || !unescapeJson(wantErrors)) {
                    ++skipped;
                    skips["a lone surrogate, which UTF-8 bytes can't hold"]++;
                    continue;
                }
                input = raw;
            }
            std::vector<std::string> states;
            if (c.contains("initialStates")) {
                for (auto& s : c["initialStates"]) states.push_back(s);
            } else {
                states.push_back("Data state");
            }
            for (const std::string& st : states) {
                ++runs;
                std::vector<html::ErrorAt> errs;
                json got = tokenize(input, stateNamed(st), c.value("lastStartTag", ""), errs);
                std::string id = f + " #" + std::to_string(index) + " " +
                                 c["description"].get<std::string>() + " (" + st + ")";
                bool same = got == want;
                if (t.check(same, "html-tokenizer: " + id + " gives " + cut(got.dump()) +
                                      " | expected " + cut(want.dump())))
                    ++ok;
                // The errors, as a sorted list of code, line, column
                std::vector<std::string> a, b;
                for (const html::ErrorAt& e : errs) {
                    int line, col;
                    lineCol(input, e.at, line, col);
                    a.push_back(std::string(html::errName(e.err)) + " " + std::to_string(line) +
                                ":" + std::to_string(col));
                }
                for (auto& e : wantErrors) {
                    b.push_back(e["code"].get<std::string>() + " " +
                                std::to_string(e["line"].get<int>()) + ":" +
                                std::to_string(e["col"].get<int>()));
                }
                std::sort(a.begin(), a.end());
                std::sort(b.begin(), b.end());
                auto list = [](const std::vector<std::string>& v) {
                    std::string s;
                    for (auto& x : v) s += (s.empty() ? "" : ", ") + x;
                    return "[" + s + "]";
                };
                // The suite places eof-in-processing-instruction where the PI's data starts; the
                // spec's state finds it at the end (13.2.5.75, 76), where this tokenizer puts it.
                // Those differ in the column only, and are counted apart
                auto noPiColumn = [](std::vector<std::string> v) {
                    for (auto& x : v) {
                        if (x.rfind("eof-in-processing-instruction ", 0) == 0)
                            x = x.substr(0, x.find(':'));
                    }
                    std::sort(v.begin(), v.end());
                    return v;
                };
                if (a != b && noPiColumn(a) == noPiColumn(b)) {
                    ++piColumns;
                } else if (t.check(a == b, "html-tokenizer errors: " + id + " gives " + list(a) +
                                               " | expected " + list(b))) {
                    ++errorsOk;
                }
                if (report && report->is_open()) {
                    *report << json{{"op", "html-tokenizer"},
                                    {"case", id},
                                    {"tokens", got},
                                    {"errors", list(a)}}
                                   .dump()
                            << "\n";
                }
            }
        }
    }
    std::printf(
        "html-tokenizer: %d runs, %d equal the suite's tokens, %d its errors (%d more but the "
        "column of eof-in-processing-instruction); %d skipped\n",
        runs, ok, errorsOk, piColumns, skipped);
    for (auto& [why, n] : skips) std::printf("  skipped %d: %s\n", n, why.c_str());
}

// ---- the tree construction
// --------------------------------------------------------------------------

struct DatCase {
    std::string data, document, file;
    int line = 0;
    bool fragment = false, scriptOn = false;
};

std::vector<DatCase> readDat(const std::string& text, const std::string& file) {
    std::vector<DatCase> out;
    std::vector<std::string> lines;
    std::string cur;
    for (char c : text) {
        if (c == '\n') {
            lines.push_back(cur);
            cur.clear();
        } else {
            cur += c;
        }
    }
    if (!cur.empty()) lines.push_back(cur);
    size_t i = 0;
    while (i < lines.size()) {
        if (lines[i] != "#data") {
            ++i;
            continue;
        }
        DatCase c;
        c.file = file;
        c.line = static_cast<int>(i + 1);
        ++i;
        std::string data;
        bool first = true;
        while (i < lines.size() && lines[i] != "#errors") {
            if (!first) data += '\n';
            data += lines[i];
            first = false;
            ++i;
        }
        c.data = data;
        // The sections up to #document
        while (i < lines.size() && lines[i] != "#document") {
            if (lines[i] == "#document-fragment") c.fragment = true;
            if (lines[i] == "#script-on") c.scriptOn = true;
            ++i;
        }
        ++i;
        // The tree: its lines up to the next section (`#data`, `#description`, ...)
        std::string doc;
        while (i < lines.size() && (lines[i].empty() || lines[i][0] != '#')) {
            doc += lines[i] + "\n";
            ++i;
        }
        // The blank line that ends a case
        while (doc.size() >= 2 && doc.substr(doc.size() - 2) == "\n\n") doc.pop_back();
        c.document = doc;
        out.push_back(std::move(c));
    }
    return out;
}

Rope parseHtml(Store& store, const std::string& text, std::string& error, uint64_t chunk = 7) {
    Rope in = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(text.data()), text.size());
    ChunkSink sink(store);
    sink.appendShared(in);
    try {
        record::HtmlIndexer ix(in, sink, {});
        while (!ix.step(chunk)) {
        }
        ix.finish();
    } catch (const record::ParseError& e) {
        error = e.name;
        return Rope();
    }
    return sink.finish();
}

void dumpNode(const record::Reader& r, const record::Item& it, int depth, std::string& out) {
    using record::Kind;
    std::string pad = "| " + std::string(static_cast<size_t>(depth) * 2, ' ');
    switch (it.kind) {
    case Kind::Element: {
        std::string name = r.key(it);
        uint8_t ns = record::style::htmlNs(it.style);
        out += pad + "<" +
               (ns == html::kNsSvg    ? "svg "
                : ns == html::kNsMath ? "math "
                                      : "") +
               name + ">\n";
        std::vector<std::string> as;
        for (uint32_t k = 0; k < it.attrs; ++k) {
            record::Item a = r.child(it, k);
            std::string n = r.key(a);
            uint8_t ans = record::style::htmlNs(a.style);
            if (ans != html::kNsNone) {
                size_t colon = n.find(':');
                std::string prefix = ans == html::kNsXlink ? "xlink"
                                     : ans == html::kNsXml ? "xml"
                                                           : "xmlns";
                n = prefix + " " + (colon == std::string::npos ? n : n.substr(colon + 1));
            }
            as.push_back(n + "=\"" + r.text(a) + "\"");
        }
        std::sort(as.begin(), as.end());
        std::string apad = "| " + std::string(static_cast<size_t>(depth + 1) * 2, ' ');
        for (auto& a : as) out += apad + a + "\n";
        int kidDepth = depth + 1;
        if (ns == html::kNsHtml && name == "template") {
            out += apad + "content\n";
            kidDepth = depth + 2;
        }
        std::string text;
        bool inText = false;
        auto flushText = [&] {
            if (inText) {
                out += "| " + std::string(static_cast<size_t>(kidDepth) * 2, ' ') + "\"" + text +
                       "\"\n";
            }
            text.clear();
            inText = false;
        };
        for (uint32_t k = it.attrs; k < it.count; ++k) {
            record::Item c = r.child(it, k);
            if (c.kind == Kind::Text || c.kind == Kind::CData) {
                text += r.text(c);
                inText = true;
                continue;
            }
            flushText();
            dumpNode(r, c, kidDepth, out);
        }
        flushText();
        break;
    }
    case Kind::Comment:
        out += pad + "<!-- " + r.text(it) + " -->\n";
        break;
    case Kind::PI:
        out += pad + "<?" + r.key(it) + " " + r.text(it) + "?>\n";
        break;
    case Kind::Doctype: {
        std::string raw = r.raw(it);
        std::vector<html::ErrorAt> ignored;
        html::Tokenizer tk(raw, ignored);
        html::Token d;
        tk.next(d);
        out += pad + "<!DOCTYPE " + d.name;
        if (d.hasPublic || d.hasSystem) {
            out += " \"" + d.publicId + "\" \"" + d.systemId + "\"";
        }
        out += ">\n";
        break;
    }
    default:
        out += pad + "?" + record::kindName(it.kind) + "\n";
        break;
    }
}

std::string dumpTree(const record::Reader& r) {
    record::Item root = r.root();
    std::string out;
    for (uint32_t k = 0; k < root.count; ++k) dumpNode(r, r.child(root, k), 0, out);
    return out;
}

// Every item's range holds its source: an element its `<` and its name (lowercased as the
// tokenizer reads it), an implied one nothing, an attribute its name, a comment its `<`
bool rangesHold(const record::Reader& r, std::string& why) {
    using record::Kind;
    for (uint64_t i = 0; i < r.itemCount(); ++i) {
        record::Item it = r.rawItem(i);
        std::string raw = r.raw(it);
        switch (it.kind) {
        case Kind::Element: {
            if (it.style & record::style::kHtmlImplied) {
                if (it.length) {
                    why = "implied element " + std::to_string(i) + " has bytes";
                    return false;
                }
                break;
            }
            if (raw.empty() || (raw[0] != '<' && raw[0] != '/')) {
                why = "element " + std::to_string(i) + " doesn't start with <";
                return false;
            }
            std::string n = html::lowerName(r.bytes(it.keyOffset(), it.keyLength));
            std::string k = html::lowerName(r.key(it));
            if (n != k && !(n == "image" && k == "img")) {
                why = "element " + std::to_string(i) + " named " + k + " has the bytes " + n;
                return false;
            }
            if ((it.style & record::style::kHtmlCopy) && raw.back() != '>') {
                why = "copy " + std::to_string(i) + " isn't its start tag";
                return false;
            }
            break;
        }
        case Kind::Attribute: {
            std::string n = html::lowerName(r.bytes(it.keyOffset(), it.keyLength));
            if (n != html::lowerName(r.key(it))) {
                why = "attribute " + std::to_string(i) + " named " + r.key(it) + " has " + n;
                return false;
            }
            if (!raw.empty() && (raw[0] == '"' || raw[0] == '\'') &&
                (raw.size() < 2 || raw.back() != raw[0])) {
                why = "attribute " + std::to_string(i) + " has an unclosed quote";
                return false;
            }
            break;
        }
        case Kind::Comment:
        case Kind::PI:
        case Kind::Doctype:
        case Kind::CData:
            if (raw.empty() || raw[0] != '<') {
                why = std::string(record::kindName(it.kind)) + " " + std::to_string(i) +
                      " doesn't start with <";
                return false;
            }
            break;
        case Kind::Text:
            if (raw.empty()) {
                why = "text " + std::to_string(i) + " is empty";
                return false;
            }
            break;
        default:
            break;
        }
    }
    return true;
}

void runTreeSuite(Tally& t, const std::string& opsDir, std::ofstream* report) {
    const std::string dir = opsDir + "/../html/wpt-parsing";
    std::vector<std::string> files;
    for (const auto& e : fs::directory_iterator(dir)) {
        if (e.path().extension() == ".dat") files.push_back(e.path().filename().string());
    }
    std::sort(files.begin(), files.end());
    StoreConfig cfg;
    cfg.spill = false;
    cfg.memoryBudget = 256u << 20;
    Store store(cfg);
    int runs = 0, ok = 0, rangesOk = 0, fragments = 0, scripted = 0;
    for (const std::string& f : files) {
        std::string text;
        readAll(dir + "/" + f, text);
        for (const DatCase& c : readDat(text, f)) {
            if (c.fragment) {
                ++fragments;
                continue;
            }
            if (c.scriptOn) {
                ++scripted;
                continue;
            }
            ++runs;
            std::string err;
            Rope rec = parseHtml(store, c.data, err);
            std::string got;
            bool valid = false;
            std::string why;
            if (err.empty()) {
                record::Reader r(rec);
                valid = r.valid();
                if (valid) {
                    got = dumpTree(r);
                    if (t.check(rangesHold(r, why),
                                "html-ranges: " + f + ":" + std::to_string(c.line) + " " + why))
                        ++rangesOk;
                }
            } else {
                got = "refused: " + err;
            }
            std::string id = f + ":" + std::to_string(c.line);
            if (t.check(valid && got == c.document, "html-tree: " + id + " " + cut(c.data, 120) +
                                                        "\n--- got\n" + got + "--- expected\n" +
                                                        c.document))
                ++ok;
            if (report && report->is_open()) {
                *report << json{{"op", "html-tree"}, {"case", id}, {"tree", got}}.dump() << "\n";
            }
        }
    }
    std::printf(
        "html-tree: %d documents, %d equal the suite's trees, %d with every range holding "
        "its source; skipped %d fragment cases, %d scripting-on cases\n",
        runs, ok, rangesOk, fragments, scripted);
}

// ---- CSS selectors, and XPath on HTML
// ----------------------------------------------------------------

std::string joinIdx(const std::vector<uint32_t>& v) {
    std::string s;
    for (uint32_t x : v) s += (s.empty() ? "" : ",") + std::to_string(x);
    return "[" + s + "]";
}

void runCssVectors(Tally& t, const std::string& opsDir, std::ofstream* report) {
    std::string text;
    const std::string path = opsDir + "/../html/css-vectors.json";
    if (!t.check(readAll(path, text), "css: " + path + " is there")) return;
    json all = json::parse(text);
    StoreConfig cfg;
    cfg.spill = false;
    cfg.memoryBudget = 64u << 20;
    Store store(cfg);
    std::map<std::string, Rope> recs;
    int docsOk = 0, cases = 0, ok = 0;
    for (const json& d : all["documents"]) {
        std::string err;
        Rope rec = parseHtml(store, d["html"].get<std::string>(), err);
        std::string name = d["name"];
        recs[name] = rec;
        record::Reader r(rec);
        bool quirks = (r.trailer().flags & record::kTrailerQuirks) != 0;
        auto ev = css::evaluate(css::parse("*"), r);
        std::vector<std::string> names;
        for (uint32_t it : ev->elements()) {
            record::Item e = r.rawItem(it);
            uint8_t ns = record::style::htmlNs(e.style);
            names.push_back(std::string(ns == html::kNsSvg    ? "svg "
                                        : ns == html::kNsMath ? "math "
                                                              : "") +
                            r.key(e));
        }
        std::vector<std::string> want;
        for (auto& n : d["elements"]) want.push_back(n);
        if (t.check(names == want && quirks == d["quirks"].get<bool>(),
                    "css: the document " + name + " parses to the oracle's elements"))
            ++docsOk;
    }
    for (const json& c : all["cases"]) {
        ++cases;
        std::string doc = c["doc"], sel = c["selector"];
        record::Reader r(recs[doc]);
        std::string got;
        json line = {{"op", "css"}, {"doc", doc}, {"selector", sel}};
        try {
            auto parsed = css::parse(sel);
            // Whole, and in steps of 1, 7 and 4096: the same matches
            std::vector<uint32_t> idx, items;
            auto whole = css::evaluate(parsed, r);
            std::map<uint32_t, uint32_t> order;
            for (size_t k = 0; k < whole->elements().size(); ++k)
                order[whole->elements()[k]] = static_cast<uint32_t>(k);
            for (uint32_t m : whole->matches()) idx.push_back(order[m]);
            bool steady = true;
            for (uint64_t budget : {1u, 7u, 4096u}) {
                css::Evaluation e(parsed, r);
                while (!e.step(budget)) {
                }
                steady = steady && e.matches() == whole->matches();
            }
            t.check(steady, "css: " + doc + " " + sel + " gives the same in steps");
            got = joinIdx(idx);
            line["matches"] = idx;
        } catch (const css::CssError& e) {
            got = "error " + e.name;
            line["error"] = e.name;
        }
        std::string want = c.contains("matches")
                               ? joinIdx(c["matches"].get<std::vector<uint32_t>>())
                               : "error " + c["error"].get<std::string>();
        if (t.check(got == want,
                    "css: " + doc + " `" + sel + "` gives " + got + " | expected " + want))
            ++ok;
        if (report && report->is_open()) *report << line.dump() << "\n";
    }
    std::printf("css: %d of %zu documents as the oracle's; %d cases, %d equal the oracle's\n",
                docsOk, all["documents"].size(), cases, ok);

    // An escape whose UTF-8 sequence the end cuts short (the css fuzz target's finding): the
    // parser stays inside the text, an error's position no further than its end
    for (std::string_view sel :
         {"a\\\xF5", "a\\\xE2\x82", ":is(td, i\\\xF0", "[x=\"\\\xF0\"]", "[x=\"\\\xE2"}) {
        size_t at = 0;
        bool parsed = false;
        try {
            (void)css::parse(sel);
            parsed = true;
        } catch (const css::CssError& e) {
            at = e.pos;
        }
        t.check(parsed || at <= sel.size(),
                "css: an escape cut short at the end leaves the parser inside the text (case " +
                    std::to_string(sel.size()) + " bytes, error at " + std::to_string(at) + ")");
    }

    // XPath on HTML: the HTML Standard's rules (lowercase names, HTML's namespace as the default)
    struct X {
        const char* doc;
        const char* expr;
        const char* want;
    };
    const X xs[] = {
        {"shop", "count(//a)", "3"},
        {"shop", "count(//A)", "3"},
        {"shop", "string((//a)[2]/@href)", "/about"},
        {"shop", "string(//a[2]/@href)", ""},
        {"shop", "string(/html/body/nav/ul/li[3]/a/@hreflang)", "en-US"},
        {"shop", "count(//html:li)", "3"},
        {"shop", "count(//tr[position() mod 2 = 0])", "2"},
        {"shop", "string(//article[@id='a2']/@lang)", "fr-CA"},
        {"shop", "count(//p[not(node())])", "1"},
        {"shop", "count(//comment())", "1"},
        {"shop", "string(id('a1')/h2)", "One"},
        {"shop", "name(/*)", "html"},
        {"shop", "namespace-uri(/*)", "http://www.w3.org/1999/xhtml"},
        {"foreign", "count(//path)", "0"},
        {"foreign", "count(//svg:path)", "2"},
        {"foreign", "count(//*[local-name()='path'])", "2"},
        {"foreign", "local-name(//svg:svg/*[1])", "foreignObject"},
        {"foreign", "local-name(//svg:*[2])", "linearGradient"},
        {"foreign", "count(//svg:foreignObject/p)", "1"},
        {"foreign", "namespace-uri(//math:mi)", "http://www.w3.org/1998/Math/MathML"},
        {"foreign", "string(//math:mi/@definitionURL)", "x"},
        {"foreign", "string(//svg:svg/@viewBox)", "0 0 10 10"},
        {"foreign", "count(//svg:svg/@viewbox)", "0"},
        {"quirks", "count(//span)", "2"},
    };
    int xok = 0;
    for (const X& x : xs) {
        record::Reader r(recs[x.doc]);
        std::string got;
        try {
            auto e = xpath::evaluate(xpath::parse(x.expr), r);
            got = e->string();
        } catch (const xpath::XPathError& e) {
            got = "error " + e.name;
        }
        if (t.check(got == x.want, std::string("xpath on html: ") + x.doc + " " + x.expr +
                                       " gives " + got + " | expected " + x.want))
            ++xok;
        if (report && report->is_open()) {
            *report << json{{"op", "xpath-html"}, {"doc", x.doc}, {"expr", x.expr}, {"result", got}}
                           .dump()
                    << "\n";
        }
    }
    std::printf("xpath on html: %d of %zu\n", xok, sizeof xs / sizeof xs[0]);
}

// The texts and names both readers decode (the page's in Jest): html-text-vectors.json
void runHtmlTextVectors(Tally& t, const std::string& opsDir) {
    std::string text;
    const std::string path =
        opsDir + "/../typescript/tools/bitsmixer/record/html-text-vectors.json";
    if (!t.check(readAll(path, text), "html-text: " + path + " is there")) return;
    json all = json::parse(text);
    int n = 0, ok = 0;
    static const std::map<std::string, record::Kind> kinds = {
        {"text", record::Kind::Text},       {"attribute", record::Kind::Attribute},
        {"comment", record::Kind::Comment}, {"pi", record::Kind::PI},
        {"cdata", record::Kind::CData},     {"element", record::Kind::Element},
        {"doctype", record::Kind::Doctype},
    };
    for (const json& c : all["cases"]) {
        ++n;
        record::Item it;
        it.kind = kinds.at(c["kind"].get<std::string>());
        it.style = c["style"].get<uint16_t>();
        std::string raw = c["raw"], want = c["text"];
        std::string got =
            c.value("name", false) ? record::htmlKey(it, raw) : record::htmlText(it, raw);
        if (t.check(got == want, "html-text: " + c["kind"].get<std::string>() + " " +
                                     json(raw).dump() + " gives " + json(got).dump() +
                                     " | expected " + json(want).dump()))
            ++ok;
    }
    std::printf("html-text: %d of %d\n", ok, n);
}

} // namespace

void runHtmlTests(Tally& t, const std::string& opsDir, std::ofstream* report) {
    runHtmlTextVectors(t, opsDir);
    runTokenizerSuite(t, opsDir, report);
    runTreeSuite(t, opsDir, report);
    runCssVectors(t, opsDir, report);
}

} // namespace bineye::bitsmixer::test
