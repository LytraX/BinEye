// Parse YAML and Parse TOML against their formats' own test suites, committed as data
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
// - **XML** (src-shared/xml/xmlconf): the W3C XML Conformance Test Suite's cases that
//   scripts/bitsmixer/xml-suite.py picked (cases.json: XML 1.0 fifth edition, valid and not
//   well-formed, each skip with its reason). A valid case's record is written in the suite's
//   canonical form (James Clark's: no declaration, doctype or comment, attributes sorted, every
//   special character a reference) and compared with its out/ file; a not-well-formed case must be
//   refused. Each case is an `xml-suite` report line, which xml-suite.py --report checks again
//   from expat's events.
// - **JSON5** (src-shared/json5/json5-tests): runJson5Suite, below.
#include "check.h"
#include "vectors.h"
#include "core/chunk_sink.h"
#include "engine/errors.h"
#include "core/store.h"
#include "record/comments.h"
#include "record/format.h"
#include "record/json_index.h"
#include "record/query.h"
#include "record/select.h"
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

namespace bineye::bitsmixer::test {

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

// A record's JSON, Format JSON minified; or the format error
std::string formatted(Store& store, const Rope& rec, bool& refused) {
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
    }
}

// Parse JSON in a dialect, in steps of `step` bytes: the record and the Comments
// output, or the error (refused)
struct JsonParsed {
    bool refused = false;
    std::string error;
    Rope rec, comments;
};
JsonParsed parseJson(Store& store, const std::string& text, uint8_t dialect, uint64_t step) {
    JsonParsed p;
    Rope in = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(text.data()), text.size());
    ChunkSink sink(store), com(store);
    sink.appendShared(in);
    try {
        record::JsonOptions opt;
        opt.dialect = dialect;
        record::JsonIndexer ix(in, sink, opt);
        while (!ix.step(step)) {
        }
        ix.finish();
        record::writeCommentsRecord(in, ix.comments().all(), record::kFormatJson, dialect, 0, com);
    } catch (const record::ParseError& e) {
        p.refused = true;
        p.error = errorText(e);
        return p;
    }
    p.rec = sink.finish();
    p.comments = com.finish();
    return p;
}

json tagged(const record::Reader& r, const record::Item& it, int depth);

// A YAML (Document: All) or TOML text's record, its comments and its JSON
struct Commented {
    bool refused = false;
    Rope rec;
    std::vector<record::Comment> comments;
    std::string json;
};
Commented parseCommented(Store& store, const std::string& text, bool yaml) {
    Commented c;
    Rope in = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(text.data()), text.size());
    ChunkSink sink(store);
    sink.appendShared(in);
    try {
        if (yaml) {
            record::YamlOptions opt;
            opt.allDocuments = true;
            record::YamlIndexer ix(in, sink, opt);
            while (!ix.step(1u << 20)) {
            }
            ix.finish();
            c.comments = ix.comments().all();
        } else {
            record::TomlIndexer ix(in, sink, {});
            while (!ix.step(1u << 20)) {
            }
            ix.finish();
            c.comments = ix.comments().all();
        }
    } catch (const record::ParseError&) {
        c.refused = true;
        return c;
    } catch (const OpError&) {
        c.refused = true;
        return c;
    }
    c.rec = sink.finish();
    bool refused = false;
    c.json = yaml ? formatted(store, c.rec, refused) : "";
    if (!yaml) {
        record::Reader r(c.rec);
        c.json = r.valid() ? tagged(r, r.root(), 0).dump() : "error notRecord";
    }
    return c;
}

// Comments kept in YAML and TOML, on their suites' files that have a `#`:
// - none found inside a scalar: each comment found blanked (spaces), the file gives the same tree,
//   and no comment;
// - none lost (YAML, whose comments are found in the gaps after ryml's parse): every `#` at a
// line's
//   start or after white space is in a comment found, or inside a scalar's or a name's range;
// - each comment is a `#` at a line's start or after white space, to the line's end.
void runCommentChecks(Tally& t, const std::string& opsDir, Store& store) {
    struct File {
        std::string rel, text;
    };
    for (bool yaml : {true, false}) {
        std::vector<File> files;
        if (yaml) {
            const std::string dir = opsDir + "/../yaml/test-suite";
            std::string manifest;
            if (!readFile(dir + "/cases.json", manifest)) continue;
            json doc = json::parse(manifest);
            for (const json& c : doc["cases"]) {
                if (c.value("error", false)) continue;
                File f{c["id"].get<std::string>(), ""};
                readFile(dir + "/" + f.rel + "/in.yaml", f.text);
                files.push_back(f);
            }
        } else {
            const std::string dir = opsDir + "/../toml/toml-test";
            std::string list;
            if (!readFile(dir + "/files-toml-1.0.0", list)) continue;
            std::istringstream ls(list);
            std::string rel;
            while (ls >> rel) {
                if (rel.rfind("valid/", 0) != 0 || rel.size() < 5 ||
                    rel.substr(rel.size() - 5) != ".toml")
                    continue;
                File f{rel, ""};
                readFile(dir + "/" + rel, f.text);
                files.push_back(f);
            }
        }
        const char* name = yaml ? "yaml-comments" : "toml-comments";
        int withHash = 0, ok = 0, found = 0, inScalars = 0;
        for (const File& f : files) {
            if (f.text.find('#') == std::string::npos) continue;
            Commented a = parseCommented(store, f.text, yaml);
            if (a.refused) continue;
            ++withHash;
            found += static_cast<int>(a.comments.size());
            bool good = true;
            std::string why;
            // Each a `#` after white space or at a line's start, to the line's end
            std::vector<bool> inComment(f.text.size(), false);
            for (const record::Comment& c : a.comments) {
                size_t o = static_cast<size_t>(c.offset), e = o + static_cast<size_t>(c.length);
                char before = o ? f.text[o - 1] : '\n';
                // TOML's may follow a value at once (`a = 'x'#c`); YAML's need white space
                bool shape = e <= f.text.size() && f.text[o] == '#' &&
                             (!yaml || before == ' ' || before == '\t' || before == '\n' ||
                              before == '\r') &&
                             (e == f.text.size() || f.text[e] == '\n' || f.text[e] == '\r') &&
                             f.text.find_first_of("\r\n", o) >= e;
                if (!shape) {
                    good = false;
                    why = "a comment at byte " + std::to_string(o) + " isn't one";
                }
                for (size_t k = o; k < e && k < f.text.size(); ++k) inComment[k] = true;
            }
            // Taken out, the same tree and no comment: each comment's bytes, and a line it leaves
            // blank (spaces left after a block scalar would be its trailing lines)
            std::string blank;
            for (size_t k = 0; k < f.text.size();) {
                size_t e = f.text.find('\n', k);
                e = e == std::string::npos ? f.text.size() : e + 1;
                std::string line;
                bool had = false;
                for (size_t q = k; q < e; ++q) {
                    if (inComment[q])
                        had = true;
                    else
                        line += f.text[q];
                }
                if (!(had && line.find_first_not_of(" \t\r\n") == std::string::npos)) blank += line;
                k = e;
            }
            Commented b = parseCommented(store, blank, yaml);
            if (b.refused || b.json != a.json || !b.comments.empty()) {
                good = false;
                why = "blanked: " + (b.refused ? std::string("refused") : cut(b.json));
            }
            if (yaml) {
                // Every scalar's and name's range
                record::Reader r(a.rec);
                std::vector<std::pair<uint64_t, uint64_t>> ranges;
                for (uint64_t i = 0; i < r.itemCount(); ++i) {
                    record::Item it = r.rawItem(i);
                    if (!it.container()) ranges.emplace_back(it.offset, it.offset + it.length);
                    if (it.hasKey()) {
                        ranges.emplace_back(it.keyOffset(), it.keyOffset() + it.keyLength);
                    }
                }
                std::sort(ranges.begin(), ranges.end());
                for (size_t p = 0; p < f.text.size(); ++p) {
                    if (f.text[p] != '#' || inComment[p]) continue;
                    char before = p ? f.text[p - 1] : '\n';
                    if (!(before == ' ' || before == '\t' || before == '\n' || before == '\r'))
                        continue; // part of a token (a tag, an anchor), never a comment
                    auto at = std::upper_bound(ranges.begin(), ranges.end(),
                                               std::make_pair(uint64_t{p}, UINT64_MAX));
                    bool inside = false;
                    for (auto k = ranges.begin(); k != at; ++k) {
                        if (k->first <= p && p < k->second) {
                            inside = true;
                            break;
                        }
                    }
                    if (inside) {
                        ++inScalars;
                    } else {
                        good = false;
                        why = "a # at byte " + std::to_string(p) + " is lost";
                    }
                }
            }
            if (t.check(good, std::string(name) + ": " + f.rel + ": " + why)) ++ok;
        }
        std::printf("%s: %d files with a #, %d as they should be: %d comments found%s\n", name,
                    withHash, ok, found,
                    yaml ? (", " + std::to_string(inScalars) +
                            " # after white space inside a scalar or a name, none lost")
                               .c_str()
                         : "");
    }
}

// ---- The comments, in every format
// -----------------------------------------------------

// A text parsed in its format (and JSON's dialect): its record and its Comments output
struct AnyParsed {
    bool refused = false;
    std::string error;
    Rope rec, comments;
    std::vector<record::Comment> list;
};
AnyParsed parseAny(Store& store, const std::string& text, uint16_t format, uint8_t dialect,
                   uint64_t step) {
    AnyParsed p;
    Rope in = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(text.data()), text.size());
    ChunkSink sink(store), com(store);
    sink.appendShared(in);
    uint32_t flags = 0;
    try {
        if (format == record::kFormatJson) {
            record::JsonOptions o;
            o.dialect = dialect;
            record::JsonIndexer ix(in, sink, o);
            while (!ix.step(step)) {
            }
            ix.finish();
            p.list = ix.comments().all();
        } else if (format == record::kFormatYaml) {
            record::YamlIndexer ix(in, sink, {});
            while (!ix.step(step)) {
            }
            ix.finish();
            p.list = ix.comments().all();
        } else if (format == record::kFormatToml) {
            record::TomlIndexer ix(in, sink, {});
            while (!ix.step(step)) {
            }
            ix.finish();
            p.list = ix.comments().all();
        } else {
            record::XmlIndexer ix(in, sink, {});
            while (!ix.step(step)) {
            }
            ix.finish();
            p.list = ix.comments().all();
            flags = ix.trailerFlags();
        }
        record::writeCommentsRecord(in, p.list, format, dialect, flags, com);
    } catch (const record::ParseError& e) {
        p.refused = true;
        p.error = errorText(e);
        return p;
    }
    p.rec = sink.finish();
    p.comments = com.finish();
    return p;
}

// A query's matches, as Format JSON writes them (JSONPath), or an XPath's texts
std::string queried(Store& store, const Rope& rec, const std::string& path) {
    record::Reader r(rec);
    ChunkSink out(store);
    try {
        if (r.format() == record::kFormatXml) {
            record::XPathQueryRun q(r, record::checkXPath(path), {}, UINT64_MAX);
            while (!q.step(64, out)) {
            }
        } else {
            record::QueryRun q(r, record::checkPath(path), {});
            while (!q.step(64, out)) {
            }
        }
    } catch (const jsonpath::PathError& e) {
        return "error " + e.name;
    } catch (const xpath::XPathError& e) {
        return "error " + e.name;
    }
    Rope res = out.finish();
    record::Reader m(res);
    if (m.format() == record::kFormatXml) {
        std::string s;
        record::Item root = m.root();
        for (uint64_t k = 0; k < root.count; ++k) s += "[" + m.text(m.child(root, k)) + "]";
        return s;
    }
    bool refused = false;
    return formatted(store, res, refused);
}

// A pin's value: the first match's text (a number as JSON writes it)
std::string pinned(const Rope& rec, const std::string& path) {
    record::Reader r(rec);
    uint64_t index = 0;
    try {
        record::Item it = record::selectOne(r, path, true, index, {});
        // A container is pinned as a record (its own bytes hold its comments): its kind and size
        if (it.container())
            return std::string(record::kindName(it.kind)) + std::to_string(it.count);
        return it.kind == record::Kind::Number ? r.numberText(it) : r.text(it);
    } catch (const record::SelectError& e) {
        return "error " + e.name;
    } catch (const jsonpath::PathError& e) {
        return "error " + e.name;
    } catch (const OpError& e) {
        return std::string("error ") + e.id().name;
    }
}

struct CommentCase {
    const char* name;
    uint16_t format;
    uint8_t dialect;
    std::string text;               // with its comments
    std::string bare;               // the same data without them (empty: no walk check)
    std::vector<std::string> texts; // the comments' texts, in order
    std::vector<std::string> paths; // queried and pinned in both
};

void runCommentVectors(Tally& t, Store& store) {
    using record::kFormatJson, record::kFormatYaml, record::kFormatToml, record::kFormatXml;
    const std::vector<CommentCase> cases = {
        {"JSONC: a tsconfig.json",
         kFormatJson,
         record::kDialectJsonc,
         R"(// top
{
  /* block */ "compilerOptions": { // after {
    "target": /* before */ "es2022" /* after */, // end
    "paths": { "@/*": ["./src/*", /* in */], },
  },
  "url": "http://x//y", "glob": "/*.ts*/", // last
}
/* tail */)",
         R"({"compilerOptions": {"target": "es2022", "paths": {"@/*": ["./src/*"]}},
"url": "http://x//y", "glob": "/*.ts*/"})",
         {" top", " block ", " after {", " before ", " after ", " end", " in ", " last", " tail "},
         {"$.compilerOptions.target", "$..paths['@/*'][0]", "$.url", "$.glob", "$..*"}},
        {"JSON5: comments, and // in a string isn't one",
         kFormatJson,
         record::kDialectJson5,
         "{ // a\n  b: 'c // d', /* e */ f: [0x10, .5,], 'g': \"/* h */\", // i }",
         "{b: 'c // d', f: [0x10, .5], 'g': \"/* h */\"}",
         {" a", " e ", " i"},
         {"$.b", "$.f[0]", "$.f[1]", "$.g", "$..*"}},
        {"YAML: comments in every place, and none in scalars",
         kFormatYaml,
         0,
         R"(%YAML 1.2 # directive
--- # document
# top
a: 1 # after a value
b: "x # y" # after a quoted one
c: 'z #w'
d: e#f
g: | # after a block scalar's header
  # not a comment: the content
  line
# between
h: [1, # in a flow sequence
  2]
i: {j: k} # after a flow mapping
l:
  - m # in a sequence
  - n
? o # a key
: p
q: !tag r # after a tag
s: &anchor t # after an anchor
u: *anchor # after an alias
... # the end
)",
         R"(%YAML 1.2
---
a: 1
b: "x # y"
c: 'z #w'
d: e#f
g: |
  # not a comment: the content
  line
h: [1,
  2]
i: {j: k}
l:
  - m
  - n
? o
: p
q: !tag r
s: &anchor t
u: *anchor
...
)",
         {" directive", " document", " top", " after a value", " after a quoted one",
          " after a block scalar's header", " between", " in a flow sequence",
          " after a flow mapping", " in a sequence", " a key", " after a tag", " after an anchor",
          " after an alias", " the end"},
         {"$.b", "$.c", "$.d", "$.g", "$.h", "$.u", "$..*"}},
        {"YAML: a block scalar's comment once, when the scalar is a name with an anchor",
         kFormatYaml,
         0,
         "? &a | # note\n  text\n: 1\nb: *a\n",
         "? &a |\n  text\n: 1\nb: *a\n",
         {" note"},
         {"$.b", "$..*"}},
        {"TOML: comments in every place, and none in strings",
         kFormatToml,
         0,
         "# top\ntitle = \"a # b\" # after a string\nlit = 'c # d'\nml = \"\"\"\n# not "
         "one\n\"\"\"\n"
         "[server] # after a header\nports = [ # in an array\n  80, # one\n  443,\n] # after it\n"
         "#last",
         "title = \"a # b\"\nlit = 'c # d'\nml = \"\"\"\n# not one\n\"\"\"\n[server]\nports = [\n  "
         "80,\n"
         "  443,\n]\n",
         {" top", " after a string", " after a header", " in an array", " one", " after it",
          "last"},
         {"$.title", "$.lit", "$.ml", "$.server.ports[1]", "$..*"}},
        {"XML: comments as nodes, and -- in an attribute isn't one",
         kFormatXml,
         0,
         "<?xml version=\"1.0\"?>\n<!-- prolog -->\n<a x=\"1 -- 2\"><!--in a--><![CDATA[<!-- no "
         "-->]]><b>t<!---->u</b></a>\n<!-- after -->",
         "",
         {" prolog ", "in a", "", " after "},
         {}},
        {"JSONC: no comment",
         kFormatJson,
         record::kDialectJsonc,
         "[1, 2,]",
         "[1, 2]",
         {},
         {"$[1]"}},
    };
    int ok = 0;
    for (const CommentCase& c : cases) {
        bool good = true;
        std::string why;
        for (uint64_t step : {uint64_t{1}, uint64_t{5}, uint64_t{1} << 20}) {
            // YAML parses whole whatever the step; JSON, TOML and XML in steps
            AnyParsed p = parseAny(store, c.text, c.format, c.dialect, step);
            if (p.refused) {
                good = false;
                why = p.error;
                break;
            }
            // The Comments output: its strings' texts, each with its range
            record::Reader cr(p.comments);
            record::Item root = cr.root();
            std::vector<std::string> got;
            for (uint64_t k = 0; k < root.count; ++k) {
                record::Item it = cr.child(root, k);
                got.push_back(cr.text(it));
                if (it.offset != p.list[k].offset || it.length != p.list[k].length) {
                    good = false;
                    why = "a comment's range";
                }
            }
            if (got != c.texts) {
                good = false;
                why = "comments: ";
                for (auto& g : got) why += "[" + g + "]";
            }
            // The table beside the data (none in XML: its comments are nodes)
            record::Reader r(p.rec);
            uint64_t want = c.format == kFormatXml ? 0 : c.texts.size();
            if (!r.valid() || r.commentCount() != want) {
                good = false;
                why = "the table's count";
            } else {
                for (uint64_t k = 0; k < want; ++k) {
                    record::Comment e = r.comment(k);
                    if (e.offset != p.list[k].offset || e.length != p.list[k].length ||
                        r.sourceBytes(e.textOffset(), e.textLength()) != c.texts[k]) {
                        good = false;
                        why = "the table's entry " + std::to_string(k);
                    }
                }
            }
            if (c.bare.empty() || step != 1) continue;
            // The walk check: Format JSON, Query and the pins are the same without the comments
            AnyParsed b = parseAny(store, c.bare, c.format, c.dialect, 1u << 20);
            bool r1 = false, r2 = false;
            std::string fa = formatted(store, p.rec, r1), fb = formatted(store, b.rec, r2);
            if (b.refused || fa != fb) {
                good = false;
                why = "Format JSON: " + cut(fa) + " | " + cut(fb);
            }
            for (const std::string& path : c.paths) {
                std::string qa = queried(store, p.rec, path), qb = queried(store, b.rec, path);
                std::string pa = pinned(p.rec, path), pb = pinned(b.rec, path);
                if (qa != qb || pa != pb) {
                    good = false;
                    why = path + ": " + cut(qa) + " | " + cut(qb) + "; pin " + pa + " | " + pb;
                }
            }
        }
        if (t.check(good, std::string("comments: ") + c.name + ": " + why)) ++ok;
    }
    std::printf(
        "comments: %d cases, %d as they should be (the walk check: Format JSON, Query and "
        "the pins the same without the comments)\n",
        static_cast<int>(cases.size()), ok);
}

// json5-tests (src-shared/json5/json5-tests): every file read as JSON5, in steps of 1, 7
// and 4096 bytes. A valid one (.json, .json5) must give the records and the JSON cases.json has
// (json5-oracle.py's, a reader of its own); an invalid one (.js, .txt) must be refused. A .json
// file is strict JSON too. Each file is a `json5-suite` report line, which json5-oracle.py
// --report checks again
void runJson5Suite(Tally& t, const std::string& opsDir, std::ofstream* report, Store& store) {
    const std::string dir = opsDir + "/../json5/json5-tests";
    std::string manifest;
    if (!t.check(readFile(dir + "/cases.json", manifest), "json5-suite: " + dir + " is there"))
        return;
    int valid = 0, validOk = 0, invalid = 0, invalidOk = 0, strictOk = 0, strict = 0;
    json doc = json::parse(manifest);
    for (const json& c : doc["cases"]) {
        std::string rel = c["file"], text;
        readFile(dir + "/" + rel, text);
        bool expectValid = c["valid"];
        std::string outcome;
        bool same = true;
        for (uint64_t step : {uint64_t{1}, uint64_t{7}, uint64_t{4096}}) {
            JsonParsed p = parseJson(store, text, record::kDialectJson5, step);
            std::string got;
            if (p.refused) {
                got = p.error;
            } else {
                bool refused = false;
                got = formatted(store, p.rec, refused);
                if (c.contains("record")) {
                    same = same && sha256Hex(p.rec) == c["record"].get<std::string>() &&
                           sha256Hex(p.comments) == c["comments"].get<std::string>();
                }
            }
            if (step == 1) outcome = got;
            same = same && got == outcome;
        }
        if (expectValid) {
            ++valid;
            bool ok = same && !c.contains("refused") &&
                      (c["json"].is_null() ? outcome.rfind("error format nonFinite", 0) == 0
                                           : outcome == c["json"].get<std::string>());
            if (t.check(ok, "json5-suite: " + rel + " gives " + cut(outcome))) ++validOk;
            if (c.contains("strict")) {
                // A .json file read as strict JSON too, as json5-oracle.py reads it (the suite has
                // one with a comment)
                ++strict;
                JsonParsed s = parseJson(store, text, record::kDialectJson, 4096);
                if (t.check(s.refused != c["strict"].get<bool>(),
                            "json5-suite: " + rel +
                                " as strict JSON: " + (s.refused ? s.error : "read"))) {
                    ++strictOk;
                }
            }
        } else {
            ++invalid;
            if (t.check(outcome.rfind("error ", 0) == 0 && same,
                        "json5-suite: " + rel + " is refused, not " + cut(outcome))) {
                ++invalidOk;
            }
        }
        if (report && report->is_open()) {
            *report << json{{"op", "json5-suite"},
                            {"file", "json5/json5-tests/" + rel},
                            {"result", outcome}}
                           .dump()
                    << "\n";
        }
    }
    std::printf(
        "json5-suite: %d valid, %d equal json5-oracle.py's (%d of %d .json files as strict "
        "JSON as it says); %d invalid, %d refused\n",
        valid, validOk, strictOk, strict, invalid, invalidOk);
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
    const std::string file =
        opsDir + "/../typescript/tools/bitsmixer/record/scalar-text-vectors.json";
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
    // JSON5's (json5-oracle.py's texts)
    for (const json& c : all["json5"]) {
        std::string raw = c["raw"], want = c["text"];
        std::string got = c.value("key", false)
                              ? record::json5::keyText(raw, c["style"].get<uint16_t>())
                              : record::json5::stringText(raw);
        t.check(got == want, "scalar-text: JSON5 " + json(raw).dump() + " is " + json(got).dump());
        ++n;
    }
    for (const json& c : all["json5Numbers"]) {
        std::string raw = c["raw"];
        std::string want = c["json"].is_null() ? "" : c["json"].get<std::string>();
        std::string got = record::json5::jsonNumber(raw);
        t.check(got == want, "scalar-text: JSON5 number " + raw + " is " + got);
        ++n;
    }
    std::printf("scalar-text: %d cases\n", n);
}

// XML's texts both readers decode (the page's in Jest): their text from their raw bytes, as expat
// gives it (xml-oracle.py)
void runXmlTextVectors(Tally& t, const std::string& opsDir) {
    const std::string file = opsDir + "/../typescript/tools/bitsmixer/record/xml-text-vectors.json";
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
    runJson5Suite(t, opsDir, report, store);
    runCommentChecks(t, opsDir, store);
    runCommentVectors(t, store);
}

} // namespace bineye::bitsmixer::test
