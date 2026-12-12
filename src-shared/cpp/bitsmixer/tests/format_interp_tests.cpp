// The format descriptions and their interpreter (ENGINE.md, "Format descriptions"): each construct
// of the language, each limit and its words, a pointer loop, an empty item in an open array, a
// read past a window, the errors a parse goes on after, and the test descriptions (tests/formats:
// PNG and ZIP) over files made here. Each parse also goes to the report (its stop, its words, its
// steps and the record's SHA-256), so compare-reports.mjs proves the native and the WebAssembly
// interpreters stop at the same place and write the same record.
#include "check.h"
#include "engine/cache.h"
#include "engine/format_descriptions.h"
#include "engine/list.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "format/description.h"
#include "format/interp.h"
#include "record/fields.h"
#include "record/format.h"
#include "record/jsonpath.h"
#include "vectors.h"

#include "core/chunk_sink.h"
#include "core/store.h"

#include <nlohmann/json.hpp>

#include <atomic>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {
namespace {

using nlohmann::json;
using Bytes = std::vector<uint8_t>;
using record::FieldNode;
using record::kNoField;

Rope ropeOf(Store& st, const Bytes& b) {
    ChunkSink s(st);
    if (!b.empty()) s.write(b.data(), b.size());
    return s.finish();
}

void put16le(Bytes& b, unsigned v) {
    b.push_back(static_cast<uint8_t>(v));
    b.push_back(static_cast<uint8_t>(v >> 8));
}
void put32le(Bytes& b, uint32_t v) {
    for (int k = 0; k < 4; ++k) b.push_back(static_cast<uint8_t>(v >> (8 * k)));
}
void put32be(Bytes& b, uint32_t v) {
    for (int k = 3; k >= 0; --k) b.push_back(static_cast<uint8_t>(v >> (8 * k)));
}
void putText(Bytes& b, const std::string& s) {
    b.insert(b.end(), s.begin(), s.end());
}

uint32_t crc32Of(const uint8_t* p, size_t n) {
    uint32_t c = 0xFFFFFFFFu;
    for (size_t i = 0; i < n; ++i) {
        c ^= p[i];
        for (int k = 0; k < 8; ++k) c = (c >> 1) ^ (0xEDB88320u & (0u - (c & 1u)));
    }
    return ~c;
}

// A parse, its record and the record as JSON
struct Parsed {
    format::ParseResult r;
    Rope input, rec;
    std::string json; // minified, by Format JSON's writer
    bool loaded = false;
    std::string loadError;

    // The node at a dotted path of names ("a.b"), or "a.2" for an array's third item
    const FieldNode* at(const std::string& path) const {
        const auto& t = r.tree;
        if (t.root == kNoField) return nullptr;
        uint32_t cur = t.root;
        size_t i = 0;
        while (i <= path.size() && !path.empty()) {
            size_t j = path.find('.', i);
            std::string part = path.substr(i, j == std::string::npos ? std::string::npos : j - i);
            uint32_t found = kNoField;
            bool index = !part.empty() && part.find_first_not_of("0123456789") == std::string::npos;
            uint32_t k = 0;
            for (uint32_t c = t.nodes[cur].firstChild; c != kNoField; c = t.nodes[c].next) {
                if (t.nodes[c].hidden) continue;
                if (index ? k == std::stoul(part)
                          : (t.nodes[c].name != kNoField && t.names[t.nodes[c].name] == part)) {
                    found = c;
                    break;
                }
                ++k;
            }
            if (found == kNoField) return nullptr;
            cur = found;
            if (j == std::string::npos) break;
            i = j + 1;
        }
        return &t.nodes[cur];
    }
    // The k-th data error's words ("" when there are fewer)
    std::string error(size_t k = 0) const { return k < r.errors.size() ? r.errors[k].message : ""; }
    bool range(const std::string& path, uint64_t off, uint64_t len) const {
        const FieldNode* n = at(path);
        return n && n->offset == off && n->length == len;
    }
};

Parsed parseWith(Store& st, std::string_view bmf, const Bytes& in, const format::Limits& lim = {}) {
    Parsed p;
    format::LoadResult lr = format::loadDescription(bmf);
    if (!lr.desc) {
        p.loadError = lr.where();
        return p;
    }
    p.loaded = true;
    p.input = ropeOf(st, in);
    p.r = format::parse(*lr.desc, p.input, lim);
    if (p.r.tree.root == kNoField) return p;
    ChunkSink out(st);
    record::writeFieldsRecord(p.r.tree, st, p.input, UINT64_MAX, out);
    p.rec = out.finish();
    record::Reader rd(p.rec);
    if (!rd.valid()) return p;
    ChunkSink js(st);
    record::FormatOptions o;
    o.pretty = false;
    record::FormatRun run(rd, o);
    while (!run.step(UINT64_MAX, js)) {
    }
    Bytes b = readRope(js.finish());
    p.json.assign(b.begin(), b.end());
    return p;
}

// The record of a parse made outside parseWith
void writeRecord(Store& st, Parsed& p) {
    if (p.r.tree.root == kNoField) return;
    ChunkSink o(st);
    record::writeFieldsRecord(p.r.tree, st, p.input, UINT64_MAX, o);
    p.rec = o.finish();
}

// The report's line for a parse: where it stopped, its words and the record's bytes
void report(std::ofstream* out, const std::string& name, const Parsed& p) {
    if (!out || !*out) return;
    json errors = json::array();
    for (const auto& e : p.r.errors) errors.push_back({e.offset, e.length, e.message});
    json result = {{"stop", static_cast<int>(p.r.stop)},
                   {"message", p.r.message},
                   {"steps", p.r.steps},
                   {"nodes", p.r.tree.nodes.size()},
                   {"errors", errors},
                   {"record", p.rec.size() ? sha256Hex(p.rec) : ""}};
    *out << json{{"op", "format.interpreter"},
                 {"file", "format_interp_tests"},
                 {"case", name},
                 {"result", result}}
                .dump()
         << "\n";
}

constexpr const char* kHead = "format \"t\" { title \"Test\"; version 1; endian le; root r; }\n";

std::string desc(const std::string& body) {
    return std::string(kHead) + body;
}

// ---- the language's parser
// ------------------------------------------------------------------------

void loading(Tally& t) {
    auto err = [](std::string_view s) { return format::loadDescription(s).where(); };
    t.check(format::loadDescription(desc("struct r { u8 a; }")).desc != nullptr,
            "description: the smallest loads");
    t.check(err("format \"t\" { title \"T\"; root r; }\nstruct r { u8 a; }").find("version") !=
                std::string::npos,
            "description: a format with no version is refused");
    std::string e = err(desc("struct r {\n  u8 a\n  u8 b;\n}"));
    t.check(e.rfind("4:3:", 0) == 0 && e.find("expected ';'") != std::string::npos,
            "description: a missing ';' is refused at its line and column: " + e);
    t.check(
        err(desc("struct r { strz s; }")).find("strz needs the most it scans") != std::string::npos,
        "description: strz with no maximum is refused");
    t.check(err(desc("struct r { u8 a; }\nstruct r { u8 b; }")).find("r") != std::string::npos &&
                !format::loadDescription(desc("struct r { u8 a; }\nstruct r { u8 b; }")).desc,
            "description: a struct twice is refused");
    t.check(!format::loadDescription(desc("struct r { u8(3) a; }")).desc,
            "description: a number type takes no argument");
    t.check(!format::loadDescription(desc("struct r { magic m = \"\\q\"; }")).desc,
            "description: an unknown escape is refused");
    std::string deep = "struct r { let x = ";
    for (int k = 0; k < 80; ++k) deep += "(";
    deep += "1";
    for (int k = 0; k < 80; ++k) deep += ")";
    deep += "; }";
    t.check(!format::loadDescription(desc(deep)).desc,
            "description: an expression nested past the parser's depth is refused");
    t.check(!format::loadDescription(desc("struct q { u8 a; }")).desc,
            "description: a root that isn't a struct is refused");
}

// ---- each construct
// ---------------------------------------------------------------------------------

void leaves(Tally& t, Store& st, std::ofstream* out) {
    // Every leaf type, both byte orders
    Bytes in;
    in.push_back(0x01);                             // u8 a = 1
    in.push_back(0xFE);                             // i8 b = -2
    put16le(in, 0x1234);                            // u16 c (the format's little end)
    in.push_back(0x12), in.push_back(0x34);         // u16be d
    put32le(in, 0xFFFFFFFE);                        // i32 e = -2
    for (int k = 0; k < 8; ++k) in.push_back(0xFF); // u64 f = 2^64 - 1
    for (int k = 0; k < 7; ++k) in.push_back(0xFF); // i64be g = -2
    in.push_back(0xFE);
    in.insert(in.end(), {0x00, 0x00, 0xC0, 0x3F});       // f32 h = 1.5
    in.insert(in.end(), {0xBF, 0xD0, 0, 0, 0, 0, 0, 0}); // f64be i = -0.25
    in.insert(in.end(), {0x0A, 0x0B, 0x0C});             // bytes(3) j
    putText(in, "h\xC3\xA9llo");                         // str(6) k: "héllo"
    putText(in, std::string("hi\0xx", 5));               // strz(10) l: "hi", then x
    in.insert(in.end(), {'O', 0, 'K', 0});               // str16le(2) m
    in.insert(in.end(), {0xD8, 0x3D, 0xDE, 0x00});       // str16be(2) n: U+1F600
    in.insert(in.end(), {'a', 0, 'b', 0, 0, 0});         // strz16le(8) o: "ab"
    in.insert(in.end(), {0x00, 0xD8, 'z', 0});           // str16le(2) p: a lone surrogate
    Parsed p =
        parseWith(st,
                  desc("struct r {\n"
                       "  u8 a; i8 b; u16 c; u16be d; i32 e; u64 f; i64be g; f32 h; f64be i;\n"
                       "  bytes(3) j; str(6) k; strz(10) l; u8 x1; u8 x2; str16le(2) m;\n"
                       "  str16be(2) n; strz16le(8) o; str16le(2) p;\n"
                       "}"),
                  in);
    t.check(p.loaded, "leaves: loads " + p.loadError);
    t.check(p.r.stop == format::Stop::None, "leaves: read whole: " + p.r.message);
    t.check(p.json ==
                "{\"a\":1,\"b\":-2,\"c\":4660,\"d\":4660,\"e\":-2,\"f\":18446744073709551615,"
                "\"g\":-2,\"h\":1.5,\"i\":-0.25,\"j\":\"0a0b0c\",\"k\":\"h\xC3\xA9llo\","
                "\"l\":\"hi\",\"x1\":120,\"x2\":120,\"m\":\"OK\",\"n\":\"\xF0\x9F\x98\x80\","
                "\"o\":\"ab\",\"p\":\"\xEF\xBF\xBDz\"}",
            "leaves: each type's value, both ends, 2^64 - 1 whole: " + p.json);
    t.check(p.range("a", 0, 1) && p.range("c", 2, 2) && p.range("f", 10, 8) &&
                p.range("i", 30, 8) && p.range("j", 38, 3) && p.range("k", 41, 6),
            "leaves: each range");
    t.check(p.range("l", 47, 2) && p.at("l")->marks & record::style::kFieldZeroEnded,
            "leaves: a zero-ended string's range is its text, without the zero");
    t.check(p.range("o", 60, 4), "leaves: a zero-ended UTF-16 string's range");
    t.check(p.at("d")->type == record::field::kU16be && p.at("c")->type == record::field::kU16le &&
                p.at("n")->type == record::field::kUtf16be &&
                p.at("g")->type == record::field::kI64be,
            "leaves: each type's byte order kept");
    report(out, "leaves", p);
    // A leading U+FEFF is the field's own character, in UTF-8 and UTF-16 alike (the page keeps it)
    Parsed bom = parseWith(st, desc("struct r { str(4) a; str16le(2) b; str16be(2) c; }"),
                           Bytes{0xEF, 0xBB, 0xBF, 'A', 0xFF, 0xFE, 'B', 0, 0xFE, 0xFF, 0, 'C'});
    t.check(bom.json ==
                "{\"a\":\"\xEF\xBB\xBF"
                "A\",\"b\":\"\xEF\xBB\xBF"
                "B\",\"c\":\"\xEF\xBB\xBF"
                "C\"}",
            "leaves: a leading U+FEFF kept: " + bom.json);
}

// NaN and the infinities in a float field, f32 and f64 in both byte orders: each reader decodes
// them from the field's value, never from its bytes as text (they hold no "nan" or "-")
void nonFinite(Tally& t, Store& st, std::ofstream* out) {
    Bytes in;
    in.insert(in.end(), {0x00, 0x00, 0x80, 0xFF});                         // f32 a = -inf
    in.insert(in.end(), {0x7F, 0x80, 0x00, 0x00});                         // f32be b = inf
    in.insert(in.end(), {0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xF8, 0x7F}); // f64 c = nan
    in.insert(in.end(), {0xFF, 0xF0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00}); // f64be d = -inf
    in.insert(in.end(), {0x00, 0x00, 0xC0, 0xFF});                         // f32 e = -nan
    in.insert(in.end(), {0x7F, 0xF0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00}); // f64be f = inf
    in.insert(in.end(), {0x00, 0x00, 0xC0, 0x3F});                         // f32 g = 1.5
    const std::string d =
        desc("struct r { f32 a; f32be b; f64 c; f64be d; f32 e; f64be f; f32 g; }");
    // Format JSON refuses the first, in words
    std::string refused;
    Parsed p;
    try {
        p = parseWith(st, d, in);
    } catch (const record::FormatError& e) {
        refused = e.name + " " + e.path + " " + e.text;
    }
    t.check(refused == "nonFinite $['a'] -.inf",
            "non-finite: Format JSON refuses -inf in words: " + refused);
    if (p.rec.size() == 0) {
        p = Parsed{};
        format::LoadResult lr = format::loadDescription(d);
        p.input = ropeOf(st, in);
        p.r = format::parse(*lr.desc, p.input, {});
        writeRecord(st, p);
    }
    record::Reader r(p.rec);
    t.check(r.valid(), "non-finite: the record reads");
    if (!r.valid()) return;
    record::Item root = r.root();
    std::string words;
    for (uint32_t k = 0; k < root.count; ++k) {
        record::Item it = r.child(root, k);
        words += r.numberText(it).empty() ? r.nonFiniteText(it) : r.numberText(it);
        words += ' ';
    }
    t.check(words == "-.inf .inf .nan -.inf .nan .inf 1.5 ",
            "non-finite: each value's words, both widths and ends: " + words);

    auto run = [&](const char* op, RawParams params, std::string& error) {
        RunInputs ri;
        ri["in"] = p.rec;
        try {
            Bytes b = readRope(runOp(st, *findOp(op), params, ri).outputs.at(0));
            return std::string(b.begin(), b.end());
        } catch (const OpError& e) {
            error = e.id().name;
            for (auto& v : e.values()) error += " " + v.name + "=" + v.value;
        }
        return std::string();
    };
    std::string err;
    std::string yaml = run("format.yaml.format", {}, err);
    t.check(err.empty() && yaml.find("a: -.inf\n") != std::string::npos &&
                yaml.find("b: .inf\n") != std::string::npos &&
                yaml.find("c: .nan\n") != std::string::npos &&
                yaml.find("d: -.inf\n") != std::string::npos &&
                yaml.find("e: .nan\n") != std::string::npos &&
                yaml.find("f: .inf\n") != std::string::npos,
            "non-finite: Format YAML: " + yaml + err);
    std::string toml = run("format.toml.format", {}, err);
    t.check(err.empty() && toml.find("a = -inf\n") != std::string::npos &&
                toml.find("b = inf\n") != std::string::npos &&
                toml.find("c = nan\n") != std::string::npos &&
                toml.find("d = -inf\n") != std::string::npos &&
                toml.find("e = -nan\n") != std::string::npos &&
                toml.find("f = inf\n") != std::string::npos,
            "non-finite: Format TOML, NaN's sign kept: " + toml + err);
    // JSONPath compares the values: the infinities by their sign, NaN with nothing
    auto names = [&](const char* q) {
        std::string got;
        for (const auto& m : bineye::jsonpath::evaluate(*bineye::jsonpath::parse(q), r, true))
            got += m.path + " ";
        return got;
    };
    std::string below = names("$[?@ < 0]"), above = names("$[?@ > 1]");
    t.check(below == "$['a'] $['d'] " && above == "$['b'] $['f'] $['g'] ",
            "non-finite: JSONPath's comparisons: " + below + "| " + above);
    // A list of texts gives the words; a number pin refuses NaN, as past binary64's range
    {
        Bytes two(in.begin(), in.begin() + 4);
        two.insert(two.end(), {0x00, 0x00, 0xC0, 0x7F}); // nan
        Parsed l;
        format::LoadResult lr = format::loadDescription(desc("struct r { f32 xs[2]; }"));
        l.input = ropeOf(st, two);
        l.r = format::parse(*lr.desc, l.input, {});
        writeRecord(st, l);
        RunInputs li;
        li["in"] = l.rec;
        std::string texts;
        try {
            Bytes b = readRope(
                runOp(st, *findOp("record.path.list"), {{"path", RawParam::ofString("$.xs")}}, li)
                    .outputs.at(0));
            texts.assign(b.begin(), b.end());
        } catch (const OpError& e) {
            texts = e.id().name;
        }
        t.check(texts.find("-.inf") != std::string::npos && texts.find(".nan") != std::string::npos,
                "non-finite: a list of texts: " + texts);
    }
    run("record.path.number", {{"path", RawParam::ofString("$.c")}}, err);
    t.check(err == "floatOverflow", "non-finite: a number pin refuses NaN: " + err);
    report(out, "non-finite", p);
}

void structure(Tally& t, Store& st, std::ofstream* out) {
    // Structs, arrays (counted, `until`, `eos` in a size), `if`, `match`, `at`, `let`, enum and
    // flags tables, expressions and the peek functions
    std::string bmf = desc(
        "enum kind { 1 = one, 2 = two }\n"
        "flags bits { 0x1 = low, 0x80 = high }\n"
        "struct pair { u8 x; u8 y; }\n"
        "struct rec { u8 tag; match (tag) body { 1 => u16; 2 => pair; _ => bytes(1); } }\n"
        "struct r {\n"
        "  u8 count;\n"
        "  pair pairs[count];\n"
        "  u8 k enum kind;\n"
        "  u8 f flags bits;\n"
        "  u8 opt if k == 2;\n"
        "  u8 never if k == 1;\n"
        "  rec recs[] until _.tag == 0;\n"
        "  u8 rest[] eos size 3;\n"
        "  let total = count * 2 + len(pairs) - min(1, 5) + max(0, 1);\n"
        "  let peek = u16le(0) + u8(-1) + u32be(1);\n"
        "  let found = find(pairs, _.x == 3);\n"
        "  let fx = found.y;\n"
        "  let at_end = _pos == 21 && _end == 30 && _start == 0 && _size == 30;\n"
        "  let has = exists(opt) + exists(never) * 10;\n"
        "  let s = search(\"ZZ\", 0, -1);\n"
        "  let back = search(\"ZZ\", -1, 0);\n"
        "  pair far at 2;\n"
        "  let cond = count > 1 ? 7 : 8;\n"
        "  let bitsx = (0xF0 >> 4 | 1 << 8) ^ 3 & ~0;\n"
        "  let neg = -count % 3;\n"
        "  let tagged = recs[1].tag;\n"
        "  require total == 6 \"total\";\n"
        "}");
    Bytes in = {2,    1,    2,    3, 4, // count 2, pairs (1,2) (3,4)
                2,                      // k = two
                0x81,                   // f = low | high
                9,                      // opt
                1,    0x34, 0x12,       // rec: tag 1, u16
                2,    5,    6,          // rec: tag 2, pair
                7,    0xAA,             // rec: tag 7, bytes(1)
                0,    0xBB,             // rec: tag 0 ends the array
                'Z',  'Z',  0xFF,       // rest: three bytes
                0,    0,    0,    0, 0, 0, 0, 0, 0x2A};
    Parsed p = parseWith(st, bmf, in);
    t.check(p.loaded, "structure: loads " + p.loadError);
    t.check(p.r.stop == format::Stop::None, "structure: read whole: " + p.r.message);
    t.check(p.range("pairs", 1, 4) && p.range("pairs.1", 3, 2) && p.range("pairs.1.y", 4, 1),
            "structure: an array of structs, its items' ranges");
    t.check(p.at("opt") && !p.at("never"), "structure: if");
    t.check(p.range("recs", 8, 10) && p.at("recs.0.body")->type == record::field::kU16le &&
                p.at("recs.1.body")->kind == record::Kind::Object &&
                p.at("recs.2.body")->type == record::field::kBytes && p.range("recs.3", 16, 2),
            "structure: match's cases and until's last item kept");
    t.check(p.range("rest", 18, 3) && p.at("rest")->children == 3, "structure: eos in a size");
    t.check(p.at("k")->table != 0 && p.at("f")->table != 0 && p.r.tree.tables.size() == 2 &&
                p.r.tree.tables[1].flags,
            "structure: enum and flags tables");
    auto val = [&](const char* n) { return p.at(n) ? p.at(n)->value : INT64_MIN; };
    t.check(val("total") == 6 && p.at("total")->marks & record::style::kFieldComputed &&
                p.at("total")->length == 8,
            "structure: let, computed, 8 bytes");
    // u16le(0) = 0x0102, u8(-1) = 0x2A, u32be(1) = 0x01020304
    t.check(val("peek") == 0x0102 + 0x2A + 0x01020304, "structure: the peek functions");
    t.check(val("fx") == 4, "structure: find() and a member of what it found");
    t.check(!p.at("found"), "structure: a let naming a struct is no row");
    t.check(val("at_end") == 1, "structure: _pos, _end, _start, _size");
    t.check(val("has") == 1, "structure: exists()");
    t.check(val("s") == 18 && val("back") == 18, "structure: search() forwards and backwards");
    t.check(p.range("far", 2, 2) && p.at("far")->marks & record::style::kFieldAt,
            "structure: at, marked");
    t.check(val("cond") == 7 && val("bitsx") == ((0xF0 >> 4 | 1 << 8) ^ (3 & ~0)) &&
                val("neg") == -2 && val("tagged") == 2,
            "structure: the operators");
    t.check(p.json.find("\"k\":2,\"f\":129") != std::string::npos,
            "structure: an enum's and a flags field's numbers in JSON: " + p.json);
    report(out, "structure", p);
}

// ---- the limits
// -------------------------------------------------------------------------------------

void limits(Tally& t, Store& st, std::ofstream* out) {
    Bytes hundred(100, 1);
    {
        format::Limits l;
        l.stepsBase = 50;
        l.stepsPerByte = 0;
        Parsed p = parseWith(st, desc("struct r { u8 xs[100]; }"), hundred, l);
        t.check(p.r.stop == format::Stop::Limit && p.r.message == "Stopped at 50 steps.",
                "limits: steps: " + p.r.message);
        t.check(p.at("xs") && p.at("xs")->children > 0 &&
                    p.at("xs")->marks & record::style::kFieldPartial,
                "limits: what parsed before the steps' limit is kept, marked partial");
        report(out, "steps", p);
    }
    {
        format::Limits l;
        t.check(format::parse(*format::loadDescription(desc("struct r { u8 a; }")).desc, Rope(), l)
                        .maxSteps == 1'000'000,
                "limits: the steps of an empty input");
        format::Limits f;
        f.fieldsBase = 10;
        Parsed p = parseWith(st, desc("struct r { u8 xs[100]; }"), hundred, f);
        // 10 + 100 / 2
        t.check(p.r.stop == format::Stop::Limit && p.r.message == "Stopped at 60 fields." &&
                    p.r.maxFields == 60 && p.r.tree.nodes.size() == 60,
                "limits: fields grow with the input: " + p.r.message);
        report(out, "fields", p);
    }
    {
        Parsed p = parseWith(st, desc("struct r { u8 v; r next if v != 0; }"), hundred);
        t.check(
            p.r.stop == format::Stop::Limit && p.r.message == "Stopped at a depth of 64 structs.",
            "limits: depth: " + p.r.message);
        report(out, "depth", p);
    }
    {
        format::Limits l;
        l.maxItems = 5;
        Parsed p = parseWith(st, desc("struct r { u8 xs[10]; }"), hundred, l);
        t.check(p.r.message == "Stopped at 5 items in one array (xs has 10).",
                "limits: a counted array's items: " + p.r.message);
        report(out, "items counted", p);
        Parsed q = parseWith(st, desc("struct r { u8 xs[] eos; }"), hundred, l);
        t.check(q.r.message == "Stopped at 5 items in one array (xs).",
                "limits: an open array's items: " + q.r.message);
        t.check(q.at("xs") && q.at("xs")->children == 5, "limits: the items before it kept");
        report(out, "items open", q);
        Parsed m = parseWith(st, desc("struct r { u8 xs[] eos max 3; u8 after; }"), hundred);
        t.check(m.r.message == "Stopped at 3 items in one array (xs).",
                "limits: an array's own max: " + m.r.message);
    }
    {
        Parsed p = parseWith(st, desc("struct r { strz(1000) s; }"), hundred);
        t.check(p.r.stop == format::Stop::Data && p.r.message == "s at 0x0: no zero in 100 bytes",
                "limits: a zero-ended string with no zero: " + p.r.message);
        format::Limits l;
        l.maxStrz = 16;
        Parsed q = parseWith(st, desc("struct r { strz(1000) s; }"), hundred, l);
        t.check(q.r.message == "s at 0x0: no zero in 16 bytes",
                "limits: a zero-ended string's scan: " + q.r.message);
        report(out, "strz", q);
    }
    {
        format::Limits l;
        l.maxScan = 16;
        Parsed p =
            parseWith(st, desc("struct r { let where = search(\"ZZ\", 0, -1); }"), hundred, l);
        t.check(p.r.stop == format::Stop::Limit &&
                    p.r.message == "Stopped: a search() looked at 16 bytes.",
                "limits: search()'s scan: " + p.r.message);
        report(out, "search", p);
    }
    {
        // The default limits on 4 MiB: 1,000,000 + 8 a byte steps, fields capped at 1,000,000
        Bytes big(4u << 20, 7);
        Parsed p = parseWith(st, desc("struct r { u8 xs[] eos; }"), big);
        t.check(p.r.maxSteps == 1'000'000 + 8ull * (4u << 20) && p.r.maxFields == 1'000'000 &&
                    p.r.message == "Stopped at 1,000,000 fields.",
                "limits: the defaults on 4 MiB: " + p.r.message);
        report(out, "fields cap", p);
    }
}

// ---- the errors
// -------------------------------------------------------------------------------------

void errors(Tally& t, Store& st, std::ofstream* out) {
    {
        Parsed p =
            parseWith(st, desc("struct n { u8 v; n next at 0; }\nstruct r { n head; u8 after; }"),
                      Bytes{1, 2});
        t.check(p.r.stop == format::Stop::None && p.r.errors.size() == 1 &&
                    p.r.errors[0].message == "next: a pointer loop at 0x0",
                "errors: a pointer loop, and the parse goes on: " +
                    (p.r.errors.empty() ? p.r.message : p.r.errors[0].message));
        t.check(p.range("after", 1, 1), "errors: the field after a pointer loop is read");
        report(out, "pointer loop", p);
    }
    {
        Parsed p = parseWith(st, desc("struct e { u8 x if 0; }\nstruct r { e items[] eos; }"),
                             Bytes{1, 2});
        t.check(p.r.stop == format::Stop::Data &&
                    p.r.message == "items: an item of no bytes ends an open array at 0x0",
                "errors: an empty item ends an open array: " + p.r.message);
        Parsed q = parseWith(
            st, desc("struct e { u8 x if 0; }\nstruct r { e items[] eos size 1; u8 after; }"),
            Bytes{1, 2});
        t.check(q.r.stop == format::Stop::None && q.r.errors.size() == 1 &&
                    q.range("after", 1, 1) && q.at("items")->marks & record::style::kFieldPartial,
                "errors: in a size, the parse goes on after it");
        report(out, "empty item", q);
    }
    {
        Parsed p =
            parseWith(st, desc("struct w { u32 a; u64 b; }\nstruct r { w x size 6; u8 after; }"),
                      Bytes{1, 2, 3, 4, 5, 6, 7});
        t.check(p.r.stop == format::Stop::None && p.r.errors.size() == 1 &&
                    p.r.errors[0].message == "b at 0x4 needs 8 bytes; 2 left",
                "errors: a read past its window: " +
                    (p.r.errors.empty() ? p.r.message : p.r.errors[0].message));
        t.check(p.range("x", 0, 4) && p.at("x")->marks & record::style::kFieldPartial &&
                    p.range("after", 6, 1),
                "errors: the struct keeps what it read, the next field starts after the window");
        report(out, "window", p);
    }
    {
        Parsed p = parseWith(st, desc("struct r { u32 a; u8 b; }"), Bytes{1, 2});
        t.check(p.r.stop == format::Stop::Data && p.r.message == "a at 0x0 needs 4 bytes; 2 left" &&
                    p.at("a") == nullptr && p.at("")->marks & record::style::kFieldPartial,
                "errors: an unsized error stops the parse, the root marked partial");
        Parsed q = parseWith(st, desc("struct r { magic m = \"AB\"; u8 b; }"), Bytes{'A', 'C', 1});
        t.check(q.r.message == "m at 0x0 doesn't match" && q.range("m", 0, 2),
                "errors: a magic that doesn't match keeps its range");
        Parsed rq = parseWith(st, desc("struct r { u8 a;\n  require a == 2 \"two\"; }"), Bytes{1});
        t.check(rq.r.message == "two (line 3)",
                "errors: a requirement's words and line: " + rq.r.message);
        Parsed o = parseWith(st, desc("struct r { u8 a at 9; u8 b; }"), Bytes{1});
        t.check(o.r.errors.size() == 1 &&
                    o.r.errors[0].message == "a: the offset 9 is outside the input" &&
                    o.range("b", 0, 1),
                "errors: an offset outside the input, and the parse goes on");
        report(out, "unsized", p);
    }
    {
        // After a pointer the position is known: a size that doesn't fit, a size or an offset
        // that can't be worked out, each a data error at its field, and the parse goes on
        const std::string w = "struct w { u8 a; }\n";
        Parsed p = parseWith(st, desc(w + "struct r { u8 n; w x at 1 size n; u8 after; }"),
                             Bytes{9, 1, 2});
        t.check(p.r.stop == format::Stop::None && p.r.errors.size() == 1 &&
                    p.r.errors[0].message == "x (its size) at 0x1 needs 9 bytes; 2 left" &&
                    p.range("after", 1, 1),
                "errors: at with a size past the input, and the parse goes on: " + p.r.message +
                    (p.r.errors.empty() ? "" : p.r.errors[0].message));
        Parsed q = parseWith(
            st, desc(w + "struct r { u8 m if 0; w x at 0 size m; w y at m; u8 after; }"), Bytes{7});
        t.check(q.r.stop == format::Stop::None && q.r.errors.size() == 2 &&
                    q.range("after", 0, 1) && q.at("x") == nullptr && q.at("y") == nullptr,
                "errors: a size and an offset that can't be worked out, and the parse goes on: " +
                    q.r.message);
        report(out, "at with a bad size", p);
        // In sequence, the next field's place isn't known: it stops
        Parsed s = parseWith(st, desc(w + "struct r { u8 n; w x size n; u8 after; }"), Bytes{9, 1});
        t.check(s.r.stop == format::Stop::Data &&
                    s.r.message == "x (its size) at 0x1 needs 9 bytes; 1 left",
                "errors: a size past the input in sequence stops: " + s.r.message);
    }
    {
        // find()'s predicate fails: `_` is the caller's again (none, outside an array)
        Parsed p =
            parseWith(st,
                      desc("struct p { u8 v; let q = find(xs, _ / 0 == 0); }\n"
                           "struct u { let z = _; }\n"
                           "struct r { u8 xs[2]; p probe size 1; u under size 0; u8 after; }"),
                      Bytes{1, 2, 3, 4});
        t.check(p.r.stop == format::Stop::None && p.r.errors.size() == 2 &&
                    p.r.errors[0].message == "q: a division by zero" &&
                    p.r.errors[1].message == "z: '_' outside an array" && p.range("after", 3, 1),
                "errors: find()'s failed predicate leaves `_` as it was: " +
                    std::to_string(p.r.errors.size()) + " " + p.r.message);
    }
    {
        // A u64 of 2^63 or more in an expression: a data error in words, its own value exact; the
        // let is left out and the parse goes on
        Bytes in(8, 0xFF);
        in.push_back(5);
        Parsed p = parseWith(st, desc("struct r { u64 x; let y = x; u8 after; }"), in);
        t.check(
            p.r.stop == format::Stop::None &&
                p.error() ==
                    "y: x: 0xffffffffffffffff is larger than an expression can hold (2^63 - 1)" &&
                !p.at("y") && p.range("after", 8, 1),
            "errors: a u64 past int64 in an expression: " + p.error());
        t.check(p.json.find("\"x\":18446744073709551615") != std::string::npos,
                "errors: its value stays exact: " + p.json);
        Bytes top(7, 0x00); // 2^63, little-endian
        top.insert(top.end(), {0x80, 1, 2});
        Parsed b = parseWith(st,
                             desc("struct c { bytes(x) d; }\n"
                                  "struct r { u64 x; c sized size 1; u8 after; }"),
                             top);
        t.check(b.r.errors.size() == 1 &&
                    b.r.errors[0].message ==
                        "x: 0x8000000000000000 is larger than an expression can hold (2^63 - 1)" &&
                    b.range("after", 9, 1),
                "errors: as a length too, never a negative: " +
                    (b.r.errors.empty() ? b.r.message : b.r.errors[0].message));
        report(out, "u64 in an expression", p);
    }
}

// ---- the PNG and ZIP descriptions over files made here
// ------------------------------------------------------

Bytes pngChunk(const std::string& type, const Bytes& data) {
    Bytes c;
    put32be(c, static_cast<uint32_t>(data.size()));
    Bytes td(type.begin(), type.end());
    td.insert(td.end(), data.begin(), data.end());
    c.insert(c.end(), td.begin(), td.end());
    put32be(c, crc32Of(td.data(), td.size()));
    return c;
}

void png(Tally& t, Store& st, std::ofstream* out) {
    auto d = formatDescription("png");
    t.check(d != nullptr, "png: the description is embedded");
    if (!d) return;
    Bytes f = {0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
    Bytes ihdr;
    put32be(ihdr, 3);
    put32be(ihdr, 2);
    ihdr.insert(ihdr.end(), {8, 6, 0, 0, 1});
    Bytes c = pngChunk("IHDR", ihdr);
    f.insert(f.end(), c.begin(), c.end());
    Bytes text;
    putText(text, std::string("Title\0A picture", 15));
    c = pngChunk("tEXt", text);
    f.insert(f.end(), c.begin(), c.end());
    c = pngChunk("PLTE", Bytes{1, 2, 3, 4, 5, 6});
    f.insert(f.end(), c.begin(), c.end());
    c = pngChunk("IDAT", Bytes{0x78, 0x9C, 0, 0});
    f.insert(f.end(), c.begin(), c.end());
    c = pngChunk("IEND", {});
    f.insert(f.end(), c.begin(), c.end());
    Parsed p;
    p.loaded = true;
    p.input = ropeOf(st, f);
    p.r = format::parse(*d, p.input);
    writeRecord(st, p);
    t.check(p.r.stop == format::Stop::None && p.r.errors.empty(),
            "png: read whole: " + p.r.message);
    t.check(p.at("chunks") && p.at("chunks")->children == 5, "png: five chunks, IEND the last");
    const FieldNode* w = p.at("chunks.0.data.width");
    t.check(w && w->offset == 16 && w->length == 4 && w->value == 3, "png: IHDR's width");
    const FieldNode* ct = p.at("chunks.0.data.colour_type");
    t.check(ct && ct->table != 0 && ct->value == 6, "png: the colour type and its enum");
    t.check(p.range("chunks.1.data.keyword", 41, 5) && p.range("chunks.1.data.text", 47, 9),
            "png: tEXt's keyword and text");
    t.check(p.at("chunks.2.data.entries") && p.at("chunks.2.data.entries")->children == 2,
            "png: PLTE's entries");
    t.check(p.at("chunks.3.data") && p.at("chunks.3.data")->type == record::field::kBytes,
            "png: an unknown chunk's data as bytes");
    record::Reader rd(p.rec);
    t.check(rd.valid() && rd.inputSize() == f.size(), "png: the record reads");
    report(out, "png", p);
    // Cut short: the parse stops at the cut, in words, with what it read
    Bytes cut(f.begin(), f.begin() + 40);
    Parsed q;
    q.input = ropeOf(st, cut);
    q.r = format::parse(*d, q.input);
    writeRecord(st, q);
    t.check(q.r.stop == format::Stop::Data && q.at("chunks.0.data.width"),
            "png: cut short, stops with what it read: " + q.r.message);
    report(out, "png cut", q);
}

void zip(Tally& t, Store& st, std::ofstream* out) {
    auto d = formatDescription("zip");
    t.check(d != nullptr, "zip: the description is embedded");
    if (!d) return;
    struct Entry {
        std::string name, data;
    };
    std::vector<Entry> entries = {{"hello.txt", "Hello, ZIP"}, {"dir/", ""}};
    Bytes f, cd;
    std::vector<uint32_t> offsets;
    for (const auto& e : entries) {
        offsets.push_back(static_cast<uint32_t>(f.size()));
        uint32_t crc = crc32Of(reinterpret_cast<const uint8_t*>(e.data.data()), e.data.size());
        putText(f, "PK\x03\x04");
        put16le(f, 10);
        put16le(f, 0x800);
        put16le(f, 0);
        put16le(f, 0);
        put16le(f, 0);
        put32le(f, crc);
        put32le(f, static_cast<uint32_t>(e.data.size()));
        put32le(f, static_cast<uint32_t>(e.data.size()));
        put16le(f, static_cast<unsigned>(e.name.size()));
        put16le(f, 0);
        putText(f, e.name);
        putText(f, e.data);
    }
    for (size_t k = 0; k < entries.size(); ++k) {
        const auto& e = entries[k];
        uint32_t crc = crc32Of(reinterpret_cast<const uint8_t*>(e.data.data()), e.data.size());
        putText(cd, "PK\x01\x02");
        put16le(cd, 20);
        put16le(cd, 10);
        put16le(cd, 0x800);
        put16le(cd, 0);
        put16le(cd, 0);
        put16le(cd, 0);
        put32le(cd, crc);
        put32le(cd, static_cast<uint32_t>(e.data.size()));
        put32le(cd, static_cast<uint32_t>(e.data.size()));
        put16le(cd, static_cast<unsigned>(e.name.size()));
        put16le(cd, k == 0 ? 8 : 0); // an extra field on the first: id 0x5455, 4 bytes
        put16le(cd, 0);
        put16le(cd, 0);
        put16le(cd, 0);
        put32le(cd, 0);
        put32le(cd, offsets[k]);
        putText(cd, e.name);
        if (k == 0) {
            put16le(cd, 0x5455);
            put16le(cd, 4);
            put32le(cd, 0x01020304);
        }
    }
    uint32_t cdAt = static_cast<uint32_t>(f.size());
    f.insert(f.end(), cd.begin(), cd.end());
    putText(f, "PK\x05\x06");
    put16le(f, 0);
    put16le(f, 0);
    put16le(f, 2);
    put16le(f, 2);
    put32le(f, static_cast<uint32_t>(cd.size()));
    put32le(f, cdAt);
    put16le(f, 4);
    putText(f, "note");
    Parsed p;
    p.input = ropeOf(st, f);
    p.r = format::parse(*d, p.input);
    writeRecord(st, p);
    t.check(p.r.stop == format::Stop::None && p.r.errors.empty(),
            "zip: read whole: " + p.r.message);
    const FieldNode* end = p.at("end");
    t.check(end && end->offset == cdAt + cd.size() && end->marks & record::style::kFieldAt,
            "zip: the end record found by search(), read at its offset");
    t.check(p.at("central_directory") && p.at("central_directory")->children == 2,
            "zip: two central entries");
    t.check(p.at("central_directory.0.extra") && p.at("central_directory.0.extra")->children == 1 &&
                p.at("central_directory.0.extra.0.id")->value == 0x5455,
            "zip: an extra field read in its size");
    const FieldNode* data = p.at("central_directory.0.local.data");
    t.check(data && data->offset == 30 + 9 && data->length == 10,
            "zip: the local header's data through its offset");
    t.check(p.at("central_directory.1.is_directory") &&
                p.at("central_directory.1.is_directory")->value == 1 &&
                p.at("central_directory.0.is_directory")->value == 0,
            "zip: a let indexing a name's bytes");
    t.check(p.at("central_directory.0.flags") && p.at("central_directory.0.flags")->table != 0,
            "zip: the flags table");
    report(out, "zip", p);
    // A ZIP whose central directory points at itself: a local header at the central directory's
    // offset doesn't match, and each entry's error is kept while the parse goes on
    Bytes bad = f;
    for (size_t k = 0; k < 2; ++k) {
        size_t at = cdAt + (k == 0 ? 0 : 46 + 9 + 8) + 42;
        bad[at] = static_cast<uint8_t>(cdAt);
        bad[at + 1] = static_cast<uint8_t>(cdAt >> 8);
        bad[at + 2] = 0;
        bad[at + 3] = 0;
    }
    Parsed q;
    q.input = ropeOf(st, bad);
    q.r = format::parse(*d, q.input);
    writeRecord(st, q);
    t.check(q.r.stop == format::Stop::None && q.r.errors.size() == 2 &&
                q.r.errors[0].message.find("doesn't match") != std::string::npos,
            "zip: a bad local offset is an error the parse goes on after: " +
                (q.r.errors.empty() ? q.r.message : q.r.errors[0].message));
    report(out, "zip bad offsets", q);
}

// The descriptions an op reads are in its cache key, each with its version: a description raised
// to a new version gives its ops new keys, so no result read by the old one is served
void cacheKeys(Tally& t) {
    const OpSpec* spec = findOp("pq.key.read");
    if (!t.check(spec != nullptr, "cache key: Read PQ key is an op")) return;
    t.check(spec->formats.find("ml-kem-ek@" + std::to_string(formatVersion("ml-kem-ek"))) !=
                    std::string::npos &&
                formatVersion("ml-kem-ek") > 0,
            "cache key: the op names its descriptions with their versions: " + spec->formats);
    auto key = [&](const OpSpec& s) {
        return opRunKey(s, ChunkHashAlgo::Xxh3_128Secret, {}, {}, EffectiveLimits{});
    };
    OpSpec raised = *spec;
    std::string& f = raised.formats;
    size_t at = f.find("ml-kem-ek@");
    size_t end = f.find(',', at);
    f.replace(at, (end == std::string::npos ? f.size() : end) - at,
              "ml-kem-ek@" + std::to_string(formatVersion("ml-kem-ek") + 1));
    t.check(!(key(raised) == key(*spec)), "cache key: a description's new version is a new key");
    OpSpec same = *spec;
    t.check(key(same) == key(*spec), "cache key: the same descriptions, the same key");
    OpSpec none = *spec;
    none.formats.clear();
    t.check(!(key(none) == key(*spec)), "cache key: an op with no descriptions keys as before");
}

} // namespace

// ---- what tar, PNG and the u64 peeks needed: parse_int, the texts' encodings, a zero-padded text,
// padding, computed texts, a value past an expression's int64 by any way in
// ------------------------------------------------------------------------------------

void additions(Tally& t, Store& st, std::ofstream* out) {
    {
        // A u64 peek of 2^63 or more: a data error in words, never a negative
        Bytes in(8, 0xFF);
        Parsed p = parseWith(st, desc("struct r { let x = u64le(0); }"), in);
        t.check(p.r.stop == format::Stop::None &&
                    p.error() ==
                        "x: u64le(): 0xffffffffffffffff is larger than an expression can hold "
                        "(2^63 - 1)",
                "additions: u64le() past int64: " + p.error());
        Bytes be = {0x80, 0, 0, 0, 0, 0, 0, 0};
        Parsed q = parseWith(st, desc("struct r { let x = u64be(0); }"), be);
        t.check(
            q.error() ==
                "x: u64be(): 0x8000000000000000 is larger than an expression can hold (2^63 - 1)",
            "additions: u64be() past int64: " + q.error());
        Bytes top = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x7F};
        Parsed r = parseWith(st, desc("struct r { let x = u64le(0); }"), top);
        t.check(r.r.stop == format::Stop::None && r.at("x") && r.at("x")->value == INT64_MAX,
                "additions: u64le() of 2^63 - 1 is read");
        report(out, "u64 peeks", p);
    }
    {
        // An array whose last item failed inside its window: the item is in the tree, partial, but
        // len(), find() and an index see only the complete ones, and the parse goes on after it
        Bytes in = {4, 1, 0x22, 0x11, 9, 0x77};
        Parsed p = parseWith(st,
                             desc("struct item { u8 id; u16 v; }\n"
                                  "struct r { u8 n; item xs[] eos size n;\n"
                                  "  let count = len(xs);\n"
                                  "  let found = exists(find(xs, _.id == 9));\n"
                                  "  let second = exists(xs[1]);\n"
                                  "  let first = xs[0].v;\n"
                                  "  u8 after; }"),
                             in);
        const FieldNode* xs = p.at("xs");
        t.check(xs && xs->children == 2, "additions: the failed item is in the tree");
        t.check(p.at("count") && p.at("count")->value == 1 && p.at("found") &&
                    p.at("found")->value == 0 && p.at("second") && p.at("second")->value == 0 &&
                    p.at("first") && p.at("first")->value == 0x1122,
                "additions: an array's failed item isn't one of its items in an expression");
        t.check(p.at("after") && p.at("after")->offset == 5,
                "additions: the parse goes on after the array's window");
        report(out, "an array's failed item", p);
    }
    {
        // An item sees the complete items before it in the array being read: len(), an index and
        // find(); itself, still being read, isn't one of them
        Parsed p = parseWith(st,
                             desc("struct item { u8 id;\n"
                                  "  let before = len(_parent.xs);\n"
                                  "  let prev = _parent.xs[len(_parent.xs) - 1].id\n"
                                  "      if len(_parent.xs) > 0;\n"
                                  "  let has3 = exists(find(_parent.xs, _.id == 3)); }\n"
                                  "struct r { item xs[3]; }"),
                             Bytes{3, 5, 7});
        auto v = [&](const std::string& path) {
            const FieldNode* n = p.at(path);
            return n ? n->value : -1;
        };
        t.check(p.r.stop == format::Stop::None && v("xs.0.before") == 0 && !p.at("xs.0.prev") &&
                    v("xs.0.has3") == 0 && v("xs.1.before") == 1 && v("xs.1.prev") == 3 &&
                    v("xs.1.has3") == 1 && v("xs.2.before") == 2 && v("xs.2.prev") == 5,
                "additions: an item sees the items before it: " + p.error());
        // An item that fails isn't one of them: the next array's items see only the first
        Parsed q = parseWith(st,
                             desc("struct item { u8 id; let before = len(_parent.xs); u16 v; }\n"
                                  "struct r { u8 n; item xs[] eos size n; u8 after; }"),
                             Bytes{4, 1, 0x22, 0x11, 9, 0x77});
        t.check(
            q.at("xs.0.before") && q.at("xs.0.before")->value == 0 && q.at("xs.1.before") &&
                q.at("xs.1.before")->value == 1 && q.r.errors.size() == 1 && q.range("after", 5, 1),
            "additions: an item that failed isn't one of the items before the next: " + q.error());
        // The step limit still holds: every item looking through all the items before it
        format::Limits l;
        l.stepsBase = 5'000;
        l.stepsPerByte = 0;
        Parsed s = parseWith(st,
                             desc("struct item { u8 id; let k = find(_parent.xs, _.id == 9); }\n"
                                  "struct r { item xs[1000]; }"),
                             Bytes(1000, 1), l);
        t.check(s.r.stop == format::Stop::Limit && s.r.message == "Stopped at 5,000 steps.",
                "additions: the steps limit holds over the items before: " + s.r.message);
        // And the depth limit, with an array open at every depth
        Parsed d = parseWith(st,
                             desc("struct n { u8 k; let seen = len(_parent.kids);\n"
                                  "  n kids[k]; }\n"
                                  "struct r { n kids[1]; }"),
                             Bytes(100, 1));
        t.check(
            d.r.stop == format::Stop::Limit && d.r.message == "Stopped at a depth of 64 structs.",
            "additions: the depth limit holds with arrays open: " + d.r.message);
        report(out, "the items before", p);
    }
    {
        // uint_be() and int_be(): n bytes big-endian; leading bytes that only extend the value
        // may be any number, and a value outside int64 is a data error at those bytes
        Bytes in = {0x00, 0x00, 0x00, 0x00, 0xB2, 0xD0, 0x5E, 0x00, 0x00, 0x00, 0x00, 0x00,
                    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFC, 0x18,
                    0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x7F, 0x00, 0x01};
        Parsed p = parseWith(st,
                             desc("struct r {\n"
                                  "  let a = uint_be(0, 8);\n"
                                  "  let b = int_be(12, 12);\n"
                                  "  let c = uint_be(33, 2);\n"
                                  "  let d = int_be(32, 1);\n"
                                  "  let e = int_be(22, 2);\n"
                                  "  let big = uint_be(24, 8);\n"
                                  "  let low = int_be(4, 12);\n"
                                  "  let wide = uint_be(0, 17);\n"
                                  "}\n"),
                             in);
        auto v = [&](const char* name) {
            const FieldNode* n = p.at(name);
            return n ? n->value : -1;
        };
        t.check(p.r.stop == format::Stop::None && v("a") == 0xB2D05E00 && v("b") == -1000 &&
                    v("c") == 1 && v("d") == 127 && v("e") == -1000,
                "additions: uint_be() and int_be() read: " + p.error());
        t.check(p.r.errors.size() == 3 &&
                    p.error(0) ==
                        "big: uint_be(): the 8 bytes at 0x18 are larger than an "
                        "expression can hold (2^63 - 1)" &&
                    p.r.errors[0].offset == 24 && p.r.errors[0].length == 8 &&
                    p.error(1) == "low: int_be(): the 12 bytes at 0x4 are below -2^63" &&
                    p.error(2) == "wide: uint_be(): the length 17 isn't 1 to 16",
                "additions: uint_be() and int_be() past int64: " + p.error(0) + " | " + p.error(1) +
                    " | " + p.error(2));
        report(out, "big-endian reads", p);
    }
    {
        // A float that no int64 holds, in an expression: a data error, never a saturated value
        Bytes in = {0, 0, 0, 0, 0, 0, 0xF0, 0x7F}; // +infinity
        // Format JSON refuses an infinity, so the parse is made here, not by parseWith
        Parsed p;
        format::LoadResult lr = format::loadDescription(desc("struct r { f64 x; let y = x + 1; }"));
        p.input = ropeOf(st, in);
        p.r = format::parse(*lr.desc, p.input, {});
        t.check(p.r.stop == format::Stop::None &&
                    p.error() == "y: x: inf doesn't fit an expression's integer",
                "additions: an infinity in an expression: " + p.error());
        Bytes big;
        double d = 1e30;
        uint8_t raw[8];
        std::memcpy(raw, &d, 8);
        big.assign(raw, raw + 8);
        Parsed q = parseWith(st, desc("struct r { f64 x; let y = x; }"), big);
        t.check(q.error() == "y: x: 1e+30 doesn't fit an expression's integer",
                "additions: 1e30 in an expression: " + q.error());
        double h = -2.75;
        std::memcpy(raw, &h, 8);
        Parsed s = parseWith(st, desc("struct r { f64 x; let y = x; }"), Bytes(raw, raw + 8));
        t.check(s.r.stop == format::Stop::None && s.at("y") && s.at("y")->value == -2,
                "additions: a float's fraction dropped");
        report(out, "floats in expressions", p);
    }
    {
        // parse_int: tar's padding, every base, either case; anything else a data error
        static const char fields[] =
            "0000644\0"
            "   755 "
            "00000001750 "
            "ff\0\0"
            "Zz\0\0"
            "\0\0\0\0";
        Bytes in(fields, fields + sizeof fields - 1);
        Parsed p = parseWith(st,
                             desc("struct r {\n"
                                  "  strz(8) a size 8; ascii(7) b; ascii(12) c; strz(4) d size 4;\n"
                                  "  strz(4) e size 4; strz(4) f size 4;\n"
                                  "  let va = parse_int(a, 8); let vb = parse_int(b, 8);\n"
                                  "  let vc = parse_int(c, 8); let vd = parse_int(d, 16);\n"
                                  "  let ve = parse_int(e, 36); let vf = parse_int(f, 8);\n"
                                  "  let vl = parse_int(\"101\", 2);\n"
                                  "}\n"),
                             in);
        auto value = [&](const char* name) {
            const FieldNode* n = p.at(name);
            return n ? n->value : -1;
        };
        t.check(p.r.stop == format::Stop::None && value("va") == 0644 && value("vb") == 0755 &&
                    value("vc") == 01750 && value("vd") == 0xFF && value("ve") == 35 * 36 + 35 &&
                    value("vf") == 0 && value("vl") == 5,
                "additions: parse_int's padding and bases: " + p.r.message);
        Parsed q = parseWith(st, desc("struct r { ascii(4) g; let v = parse_int(g, 10); }"),
                             Bytes{'1', '2', 'x', '4'});
        t.check(q.r.stop == format::Stop::None &&
                    q.error() == "v: parse_int(): \"12x4\" isn't a base-10 number" &&
                    q.r.errors.size() == 1 && q.r.errors[0].offset == 0 &&
                    q.r.errors[0].length == 4 && !q.at("v"),
                "additions: parse_int of a text that isn't a number, at its bytes: " + q.error());
        std::string nines(22, '7');
        Parsed h = parseWith(st, desc("struct r { ascii(22) g; let v = parse_int(g, 8); }"),
                             Bytes(nines.begin(), nines.end()));
        t.check(h.error() ==
                    "v: parse_int(): \"7777777777777777777777\" is larger than an "
                    "expression can hold (2^63 - 1)",
                "additions: parse_int past int64: " + h.error());
        Parsed b = parseWith(st, desc("struct r { let v = parse_int(\"1\", 37); }"), Bytes{});
        t.check(b.error() == "v: parse_int(): the base 37 isn't 2 to 36",
                "additions: parse_int's base: " + b.error());
        Parsed l = parseWith(st, desc("struct r { let v = parse_int(\"1\"); }"), Bytes{});
        t.check(!l.loaded && l.loadError.find("parse_int takes 2 arguments") != std::string::npos,
                "additions: parse_int's arguments: " + l.loadError);
        report(out, "parse_int", p);
    }
    {
        // A zero-ended text in a sized window: it ends at its zero, or fills the window
        std::string s = std::string("abc\0\0\0", 6) + "wxyzwx";
        Bytes in(s.begin(), s.end());
        Parsed p = parseWith(st, desc("struct r { strz(6) a size 6; strz(6) b size 6; }"), in);
        const FieldNode* a = p.at("a");
        const FieldNode* b = p.at("b");
        t.check(p.r.stop == format::Stop::None && p.range("a", 0, 3) &&
                    (a->marks & record::style::kFieldZeroEnded) && p.range("b", 6, 6) &&
                    !(b->marks & record::style::kFieldZeroEnded) &&
                    p.json == "{\"a\":\"abc\",\"b\":\"wxyzwx\"}",
                "additions: zero-ended texts in windows: " + p.json);
        Parsed q = parseWith(st, desc("struct r { strz(6) b; }"), Bytes{'w', 'x', 'y'});
        t.check(q.r.stop == format::Stop::Data && q.r.message == "b at 0x0: no zero in 3 bytes",
                "additions: out of a window, a zero is still needed: " + q.r.message);
        report(out, "strz in a window", p);
    }
    {
        // Padding: read past, no row
        Parsed p = parseWith(st, desc("struct r { u8 a; bytes(2) _; u8 b; }"), Bytes{1, 2, 3, 4});
        t.check(p.r.stop == format::Stop::None && p.range("b", 3, 1) &&
                    p.r.tree.nodes[p.r.tree.root].children == 2 && p.json == "{\"a\":1,\"b\":4}",
                "additions: padding has no row: " + p.json);
        Parsed q = parseWith(st, desc("struct r { u8 _; }"), Bytes{1});
        t.check(!q.loaded && q.loadError.find("a field named _ is padding") != std::string::npos,
                "additions: only bytes are padding: " + q.loadError);
        Parsed r = parseWith(st, desc("struct r { bytes(5) _; }"), Bytes{1});
        t.check(
            r.r.stop == format::Stop::Data && r.r.message == "padding at 0x0 needs 5 bytes; 1 left",
            "additions: padding past the input: " + r.r.message);
        report(out, "padding", p);
    }
    {
        // ASCII and Latin-1 texts, decoded by the record's readers as such
        Bytes in = {'C', 'a', 'f', 0xE9, 'A', 0};
        Parsed p = parseWith(st, desc("struct r { latin1(4) l; asciiz(2) a; }"), in);
        t.check(p.r.stop == format::Stop::None && p.at("l")->type == record::field::kLatin1 &&
                    p.at("a")->type == record::field::kAscii &&
                    p.json == "{\"l\":\"Caf\xC3\xA9\",\"a\":\"A\"}",
                "additions: Latin-1 and ASCII: " + p.json);
        report(out, "texts' encodings", p);
    }
    {
        // A computed text: its bytes are the record's, after the input; an expression reads it
        Parsed p = parseWith(st,
                             desc("struct r { u8 k; let kind = k == 1 ? \"one\" : \"other\";\n"
                                  "  let same = kind == \"one\"; }"),
                             Bytes{1});
        const FieldNode* k = p.at("kind");
        t.check(p.r.stop == format::Stop::None && k && k->text &&
                    (k->marks & record::style::kFieldComputed) && p.at("same")->value == 1 &&
                    p.json == "{\"k\":1,\"kind\":\"one\",\"same\":1}",
                "additions: a computed text: " + p.json);
        record::Reader rd(p.rec);
        record::Item kind = rd.child(rd.root(), 1);
        t.check(rd.valid() && kind.offset >= 1 && kind.length == 3 && rd.text(kind) == "one",
                "additions: a computed text's bytes are past the input");
        report(out, "computed text", p);
    }
    {
        // The containers a field read at an offset is inside are marked so, and only those
        Parsed p = parseWith(st,
                             desc("struct r { u8 a; s b; u8 c; }\n"
                                  "struct s { u8 x; t y at 0; }\n"
                                  "struct t { u8 z; }\n"),
                             Bytes{1, 2, 3, 4});
        record::Reader rd(p.rec);
        auto holds = [](const record::Item& it) {
            return (it.style & record::style::kFieldHoldsAt) != 0;
        };
        record::Item root = rd.root();
        record::Item b = rd.child(root, 1);
        record::Item y = rd.child(b, 1);
        t.check(p.r.stop == format::Stop::None && rd.valid() && holds(root) && holds(b) &&
                    !holds(y) && (y.style & record::style::kFieldAt) && !holds(rd.child(root, 0)) &&
                    !holds(rd.child(root, 2)),
                "additions: the containers holding a field read at an offset are marked");
        report(out, "holds at", p);
    }
    {
        // An expression's error has no bytes: it's placed at the statement it's in
        Parsed p = parseWith(st,
                             desc("struct w { u8 a; let b = a / 0; }\n"
                                  "struct r { u8 x; w y size 2; u8 after; }"),
                             Bytes{1, 2, 3, 4});
        t.check(p.r.errors.size() == 1 && p.r.errors[0].offset == 2 &&
                    p.r.errors[0].message == "b: a division by zero",
                "additions: an expression's error at its statement");
        report(out, "placed errors", p);
    }
    {
        // A ZIP of 400,000 entries stops at the fields' cap, in words, with what it read
        auto d = formatDescription("zip");
        Bytes f, cd;
        const uint32_t n = 400'000;
        f.reserve(n * 40);
        cd.reserve(n * 56);
        for (uint32_t k = 0; k < n; ++k) {
            uint32_t at = static_cast<uint32_t>(f.size());
            std::string name = "f" + std::to_string(k);
            putText(f, "PK\x03\x04");
            for (int z = 0; z < 11; ++z) put16le(f, 0);
            put16le(f, static_cast<unsigned>(name.size()));
            put16le(f, 0);
            putText(f, name);
            putText(cd, "PK\x01\x02");
            for (int z = 0; z < 12; ++z) put16le(cd, 0);
            put16le(cd, static_cast<unsigned>(name.size()));
            for (int z = 0; z < 6; ++z) put16le(cd, 0);
            put32le(cd, at);
            putText(cd, name);
        }
        uint32_t cdAt = static_cast<uint32_t>(f.size());
        f.insert(f.end(), cd.begin(), cd.end());
        putText(f, "PK\x05\x06");
        put16le(f, 0);
        put16le(f, 0);
        put16le(f, 0xFFFF);
        put16le(f, 0xFFFF);
        put32le(f, static_cast<uint32_t>(cd.size()));
        put32le(f, cdAt);
        put16le(f, 0);
        // The end record's count is 16 bits: 400,000 entries need ZIP64's, so this one says
        // 65,535; with a ZIP64 record before it, the count is the whole
        Bytes rec;
        putText(rec, "PK\x06\x06");
        put32le(rec, 44);
        put32le(rec, 0);
        put16le(rec, 45);
        put16le(rec, 45);
        put32le(rec, 0);
        put32le(rec, 0);
        for (uint64_t v : {uint64_t{n}, uint64_t{n}, uint64_t{cd.size()}, uint64_t{cdAt}}) {
            put32le(rec, static_cast<uint32_t>(v));
            put32le(rec, static_cast<uint32_t>(v >> 32));
        }
        uint64_t recAt = cdAt + cd.size();
        Bytes loc;
        putText(loc, "PK\x06\x07");
        put32le(loc, 0);
        put32le(loc, static_cast<uint32_t>(recAt));
        put32le(loc, 0);
        put32le(loc, 1);
        Bytes end(f.end() - 22, f.end());
        f.resize(f.size() - 22);
        f.insert(f.end(), rec.begin(), rec.end());
        f.insert(f.end(), loc.begin(), loc.end());
        f.insert(f.end(), end.begin(), end.end());
        Parsed p;
        p.input = ropeOf(st, f);
        p.r = format::parse(*d, p.input);
        writeRecord(st, p);
        const FieldNode* cdn = p.at("central_directory");
        t.check(p.r.stop == format::Stop::Limit && p.r.message == "Stopped at 1,000,000 fields." &&
                    p.r.tree.nodes.size() == 1'000'000 && cdn && cdn->children > 10'000 &&
                    (cdn->marks & record::style::kFieldPartial) &&
                    p.at("zip64_end.entries_total") && p.at("zip64_end.entries_total")->value == n,
                "additions: 400,000 entries stop at the fields' cap with the tree so far: " +
                    p.r.message);
        // The limit is placed at the field being read when it was reached, inside the central
        // directory, not at the end record read last from the file's end
        t.check(p.r.stopAt >= cdAt && p.r.stopAt < cdAt + cd.size(),
                "additions: the fields' cap is placed inside the central directory, at " +
                    std::to_string(p.r.stopAt) + " (the directory is " + std::to_string(cdAt) +
                    " to " + std::to_string(cdAt + cd.size()) + ")");
        record::Reader rd(p.rec);
        t.check(rd.valid(), "additions: the capped tree is a record");
        // Read format's errors record: its limit row (the last) is there too
        {
            RunInputs ri;
            ri["in"] = p.input;
            RawParams params{{"format", RawParam::ofString("zip")}};
            Rope errs = runOp(st, *findOp("parse.format.read"), params, ri).outputs.at(1);
            record::Reader er(errs);
            record::Item list = er.valid() ? er.root() : record::Item{};
            record::Item last = list.count ? er.child(list, list.count - 1) : record::Item{};
            t.check(list.count >= 1 && last.offset >= cdAt && last.offset < cdAt + cd.size(),
                    "additions: Read format's limit row is inside the central directory, at " +
                        std::to_string(last.offset));
        }
        report(out, "zip of 400,000 entries", p);
    }
}

// A description that goes back and forth between two chunks of a source that counts its reads:
// the chunks stay loaded, not read again at each jump (an input chunk from a file is dropped when
// its last pin goes)
void inputChunks(Tally& t) {
    constexpr size_t chunkSize = 4096;
    struct Counting : ChunkSource {
        Bytes bytes;
        mutable std::atomic<uint64_t> reads{0};
        uint64_t size() const override { return bytes.size(); }
        bool readAt(uint64_t offset, uint8_t* dst, size_t len) const override {
            ++reads;
            std::memcpy(dst, bytes.data() + offset, len);
            return true;
        }
    };
    auto src = std::make_shared<Counting>();
    src->bytes.assign(3 * chunkSize, 7);
    StoreConfig c;
    c.spill = false;
    c.chunkSize = chunkSize;
    Store st(c);
    Rope input = ropeOverSource(st, src);
    // Each item reads a byte in the first chunk, then one in the last: 200 jumps each way
    auto lr = format::loadDescription(desc("struct pair { u8 x at _index; u8 y at " +
                                           std::to_string(2 * chunkSize) +
                                           " + _index; }\n"
                                           "struct r { pair items[200]; }"));
    t.check(lr.desc != nullptr, "input chunks: the description loads: " + lr.where());
    if (!lr.desc) return;
    format::ParseResult r = format::parse(*lr.desc, input);
    const uint64_t reads = src->reads.load();
    t.check(r.stop == format::Stop::None && r.errors.empty() && reads <= 4,
            "input chunks: 200 jumps between two chunks take " + std::to_string(reads) +
                " reads of the source");
}

// The additions the executables need: find_last(), functions, the interval lookup, bit fields,
// LEB128 and a byte order chosen from the data
// A node's value, type and table by path; -1 (or 0) when there's no such node
int64_t valueAt(const Parsed& p, const std::string& path) {
    const FieldNode* n = p.at(path);
    return n ? n->value : -1;
}
uint8_t typeAt(const Parsed& p, const std::string& path) {
    const FieldNode* n = p.at(path);
    return n ? n->type : 0;
}
uint32_t tableAt(const Parsed& p, const std::string& path) {
    const FieldNode* n = p.at(path);
    return n ? n->table : 0;
}

void executables(Tally& t, Store& st, std::ofstream* out) {
    {
        // find_last(): the last item for which the predicate is true; find() the first
        Parsed p = parseWith(st,
                             desc("struct kv { u8 k; u8 v; }\n"
                                  "struct r { kv items[4];\n"
                                  "  let first = find(items, _.k == 1).v;\n"
                                  "  let last = find_last(items, _.k == 1).v;\n"
                                  "  let none = exists(find_last(items, _.k == 9)); }"),
                             Bytes{1, 10, 2, 20, 1, 30, 3, 40});
        t.check(p.r.stop == format::Stop::None && p.at("first") && valueAt(p, "first") == 10 &&
                    p.at("last") && valueAt(p, "last") == 30 && valueAt(p, "none") == 0,
                "executables: find_last() finds the last match: " + p.json);
        report(out, "find_last", p);
    }
    {
        // Functions: arguments, a function calling another, _root, and the parse going on after
        // a call's error
        Parsed p = parseWith(st,
                             desc("fn twice(x) = x * 2;\n"
                                  "fn add(a, b) = a + b;\n"
                                  "fn both(a, b) = add(twice(a), b);\n"
                                  "fn from_base(x) = _root.base + x;\n"
                                  "fn down(n) = n == 0 ? 0 : down(n - 1);\n"
                                  "struct r { u8 base; u8 a;\n"
                                  "  let b = twice(a);\n"
                                  "  let c = both(a, 1);\n"
                                  "  let d = from_base(a);\n"
                                  "  let e = down(10);\n"
                                  "  let f = add(a, 1) / (a - 3);\n"
                                  "  u8 after; }"),
                             Bytes{100, 3, 9});
        t.check(p.r.stop == format::Stop::None && p.at("b") && valueAt(p, "b") == 6 && p.at("c") &&
                    valueAt(p, "c") == 7 && p.at("d") && valueAt(p, "d") == 103 && p.at("e") &&
                    valueAt(p, "e") == 0 && !p.at("f") && p.at("after") &&
                    valueAt(p, "after") == 9 && p.error() == "f: a division by zero",
                "executables: functions: " + p.json + " / " + p.error());
        report(out, "functions", p);
        // Recursion stops at the depth limit, in words
        Parsed q = parseWith(st,
                             desc("fn down(n) = n == 0 ? 0 : down(n - 1);\n"
                                  "struct r { let e = down(100); }"),
                             Bytes{1});
        t.check(q.r.stop == format::Stop::Limit &&
                    q.r.message == "Stopped at a depth of 64 function calls.",
                "executables: a function's recursion stops at the depth limit: " + q.r.message);
        report(out, "functions' depth", q);
        auto err = [](const std::string& s) { return format::loadDescription(desc(s)).where(); };
        std::string e1 = err("struct r { let a = nope(1); }");
        std::string e2 = err("fn f(x) = x;\nstruct r { let a = f(1, 2); }");
        std::string e3 = err("fn f(x) = x + y;\nstruct r { u8 y; let a = f(1); }");
        std::string e4 = err("fn len(x) = x;\nstruct r { u8 a; }");
        std::string e5 =
            err("struct s { u8 a; }\nstruct r { s xs[1]; let a = 1 + map(xs, 0, 1, 0); }");
        std::string e6 = err("fn f(x, x) = x;\nstruct r { u8 a; }");
        t.check(e1.find("an unknown function nope") != std::string::npos &&
                    e2.find("f takes 1 argument") != std::string::npos &&
                    e3.find("f: y isn't one of its arguments") != std::string::npos &&
                    e4.find("a function can't take a built-in's name") != std::string::npos &&
                    e5.find("map() is a let's whole expression") != std::string::npos &&
                    e6.find("a second argument named x") != std::string::npos,
                "executables: functions' load errors: " + e1 + " | " + e2 + " | " + e3 + " | " +
                    e4 + " | " + e5 + " | " + e6);
    }
    {
        // map(): a section table's intervals; an address on an interval's edges, in a gap, past
        // the last, and inside an interval that overlaps another (the one that starts last holds
        // it); two that start together (the first in the array holds it)
        Bytes in = {5};
        auto sec = [&](uint32_t va, uint32_t len, uint32_t raw) {
            put32le(in, va);
            put32le(in, len);
            put32le(in, raw);
        };
        sec(0x1000, 0x100, 0x400);
        sec(0x2000, 0x200, 0x600);
        sec(0x2080, 0x40, 0x900);
        sec(0x3000, 0x10, 0xA00);
        sec(0x3000, 0x20, 0xB00);
        Parsed p = parseWith(st,
                             desc("fn to_file(x) = x + _root.m[x];\n"
                                  "struct sec { u32 va; u32 len; u32 raw; }\n"
                                  "struct r { u8 n; sec secs[n];\n"
                                  "  let m = map(secs, _.va, _.len, _.raw - _.va);\n"
                                  "  let first = to_file(0x1000);\n"
                                  "  let last = to_file(0x10ff);\n"
                                  "  let past = to_file(0x1100);\n"
                                  "  let gap = to_file(0x1800);\n"
                                  "  let outer = to_file(0x2010);\n"
                                  "  let inner = to_file(0x2090);\n"
                                  "  let outer_again = to_file(0x20c0);\n"
                                  "  let tie = to_file(0x3008);\n"
                                  "  let tie_longer = to_file(0x3018);\n"
                                  "  let below = to_file(5);\n"
                                  "  u8 after if _pos < _size; }"),
                             in);
        auto v = [&](const char* name) {
            const FieldNode* n = p.at(name);
            return n ? n->value : -1;
        };
        t.check(p.r.stop == format::Stop::None && v("first") == 0x400 && v("last") == 0x4ff &&
                    !p.at("past") && !p.at("gap") && v("outer") == 0x610 && v("inner") == 0x910 &&
                    v("outer_again") == 0x6c0 && v("tie") == 0xA08 && v("tie_longer") == 0xB18 &&
                    !p.at("below") && !p.at("m"),
                "executables: map(): edges, gaps and overlaps: " + p.json);
        t.check(p.r.errors.size() == 3 &&
                    p.error(0) == "past: 0x1100 is in none of m's intervals" &&
                    p.error(1) == "gap: 0x1800 is in none of m's intervals" &&
                    p.error(2) == "below: 0x5 is in none of m's intervals" &&
                    p.r.errors[0].offset == 61,
                "executables: map(): an address in no interval is an error at the field that "
                "asked: " +
                    p.error(0) + " / " + p.error(1) + " / " + p.error(2));
        report(out, "map", p);
    }
    {
        // Bit fields: each a field whose range is the bytes that hold its bits, little- and
        // big-endian, across bytes, with an enum; the integer stays one in expressions
        Bytes in = {0x5D, 0xAB, 0x34, 0x12, 0x78, 0x56, 0xF1, 0x23, 0x45, 0x67};
        Parsed p = parseWith(st,
                             desc("enum kind { 0xab = big_one }\n"
                                  "struct r {\n"
                                  "  u16le flags { 1 a; 3 b; 4 _; 8 c enum kind; }\n"
                                  "  u32le x { 4 lo; 12 mid; 16 hi; }\n"
                                  "  u16be y { 4 low; 12 high; }\n"
                                  "  u16le z { 4 _; 9 odd; }\n"
                                  "  let whole = flags;\n"
                                  "  let part = flags.b + x.hi; }"),
                             in);
        auto bits = [&](const char* path, uint64_t off, uint64_t len, int64_t value, int shift,
                        int count, uint8_t type) {
            const FieldNode* n = p.at(path);
            return n && n->offset == off && n->length == len && n->value == value &&
                   n->bitShift == shift && n->bitWidth == count && n->type == type &&
                   (n->marks & record::style::kFieldBits);
        };
        using namespace record::field;
        t.check(p.r.stop == format::Stop::None && p.range("flags", 0, 2) &&
                    bits("flags.a", 0, 1, 1, 0, 1, kU8) && bits("flags.b", 0, 1, 6, 1, 3, kU8) &&
                    bits("flags.c", 1, 1, 0xAB, 0, 8, kU8) && tableAt(p, "flags.c") == 1 &&
                    bits("x.lo", 2, 1, 4, 0, 4, kU8) && bits("x.mid", 2, 2, 0x123, 4, 12, kU16le) &&
                    bits("x.hi", 4, 2, 0x5678, 0, 16, kU16le) &&
                    bits("y.low", 7, 1, 3, 0, 4, kU8) &&
                    bits("y.high", 6, 2, 0xF12, 4, 12, kU16be) &&
                    bits("z.odd", 8, 2, 0x74, 4, 9, kU16le) && valueAt(p, "whole") == 0xAB5D &&
                    valueAt(p, "part") == 6 + 0x5678,
                "executables: bit fields: " + p.json);
        // The record's readers read each bit field's bits: Format JSON's numbers are theirs
        t.check(p.json ==
                    "{\"flags\":{\"a\":1,\"b\":6,\"c\":171},\"x\":{\"lo\":4,\"mid\":291,"
                    "\"hi\":22136},\"y\":{\"low\":3,\"high\":3858},\"z\":{\"odd\":116},"
                    "\"whole\":43869,\"part\":22142}",
                "executables: bit fields as the record reads them: " + p.json);
        record::Reader rd(p.rec);
        record::Item fl = rd.child(rd.root(), 0);
        record::Item c = rd.child(fl, 2);
        t.check(rd.valid() && c.kind == record::Kind::Number && c.bitShift == 0 &&
                    c.bitWidth == 8 && c.table == 1 && rd.numberText(c) == "171" &&
                    (c.style & record::style::kFieldBits),
                "executables: a bit field's item keeps its bits and table");
        auto err = [](const std::string& s) { return format::loadDescription(desc(s)).where(); };
        std::string e1 = err("struct r { i16 x { 1 a; } }");
        std::string e2 = err("struct r { u8 x { 4 a; 5 b; } }");
        std::string e3 = err("struct r { u8 x { 4 _; } }");
        t.check(e1.find("only an unsigned integer") != std::string::npos &&
                    e2.find("bit fields of 9 bits in a 8-bit integer") != std::string::npos &&
                    e3.find("bit fields need one that isn't _") != std::string::npos,
                "executables: bit fields' load errors: " + e1 + " | " + e2 + " | " + e3);
        report(out, "bit fields", p);
    }
    {
        // An integer read as bit fields is its integer wherever a value is used: compared, as a
        // condition, a match's selector, an array's end and a find()'s predicate
        Bytes in = {5, 0, 0, 0, 0x11, 0x22, 0x21, 0x00};
        Parsed p = parseWith(st,
                             desc("struct sel { u8 v { 4 lo; 4 hi; } }\n"
                                  "struct r {\n"
                                  "  u16le c { 1 a; 15 b; }\n"
                                  "  u16le z { 1 a; 15 b; }\n"
                                  "  require c != 0 \"c\";\n"
                                  "  let eq = c == 5;\n"
                                  "  let ne = z != 0;\n"
                                  "  let t = c ? 1 : 2;\n"
                                  "  let tz = z ? 1 : 2;\n"
                                  "  let nz = !z;\n"
                                  "  let both = c && z;\n"
                                  "  u8 never if z;\n"
                                  "  u8 once if c;\n"
                                  "  match (c) m { 5 => u8; _ => u16le; }\n"
                                  "  sel items[] until _.v == 0;\n"
                                  "  let found = find(items, _.v == 0x21);\n"
                                  "  let fh = found.v.hi; }"),
                             in);
        t.check(
            p.r.stop == format::Stop::None && p.r.errors.empty() && valueAt(p, "eq") == 1 &&
                valueAt(p, "ne") == 0 && valueAt(p, "t") == 1 && valueAt(p, "tz") == 2 &&
                valueAt(p, "nz") == 1 && valueAt(p, "both") == 0 && !p.at("never") &&
                p.range("once", 4, 1) && p.at("m") && p.at("m")->type == record::field::kU8 &&
                p.range("items", 6, 2) && p.at("items")->children == 2 && valueAt(p, "fh") == 2,
            "executables: a bit fields' integer in every expression: " + p.error() + " " + p.json);
        Bytes top(8, 0);
        top[7] = 0x80;
        Parsed q = parseWith(st,
                             desc("struct r { u64le big { 63 lo; 1 hi; }\n"
                                  "  let b = big ? 1 : 0; }"),
                             top);
        t.check(q.error().find("larger than an expression can hold") != std::string::npos,
                "executables: a bit fields' u64 past int64 as a condition: " + q.error());
        report(out, "bit fields' integer", p);
    }
    {
        // LEB128: unsigned and signed, ten bytes at most, the tenth inside 64 bits
        Bytes in = {0xE5, 0x8E, 0x26,                                           // 624485
                    0xC0, 0xBB, 0x78,                                           // -123456
                    0x7F,                                                       // -1
                    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x01, // 2^64 - 1
                    0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x7F, // -2^63
                    0x80, 0x00};                                                // 0, padded
        Parsed p = parseWith(st,
                             desc("struct r { uleb128 a; sleb128 b; sleb128 c; uleb128 d;\n"
                                  "  sleb128 e; uleb128 f; let g = a + b; }"),
                             in);
        t.check(p.r.stop == format::Stop::None && p.range("a", 0, 3) && p.range("b", 3, 3) &&
                    p.range("d", 7, 10) && p.range("e", 17, 10) && p.range("f", 27, 2) &&
                    valueAt(p, "g") == 624485 - 123456 &&
                    p.json ==
                        "{\"a\":624485,\"b\":-123456,\"c\":-1,\"d\":18446744073709551615,"
                        "\"e\":-9223372036854775808,\"f\":0,\"g\":501029}",
                "executables: LEB128: " + p.json);
        auto one = [&](const Bytes& b, const char* type) {
            return parseWith(st, desc(std::string("struct r { ") + type + " v; }"), b);
        };
        Parsed longer = one(Bytes(11, 0x80), "uleb128");
        Parsed past =
            one(Bytes{0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x02}, "uleb128");
        Parsed spast =
            one(Bytes{0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01}, "sleb128");
        Parsed cut = one(Bytes{0x80, 0x80}, "uleb128");
        Parsed big = parseWith(st, desc("struct r { uleb128 v; let w = v + 1; }"),
                               Bytes{0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x01});
        t.check(longer.r.message == "v at 0x0: a ULEB128 of more than 10 bytes" &&
                    past.r.message == "v at 0x0: a ULEB128 past 64 bits" &&
                    spast.r.message == "v at 0x0: an SLEB128 past 64 bits" &&
                    cut.r.message == "v at 0x0: a ULEB128 not ended in the 2 bytes left" &&
                    big.error() ==
                        "w: v: 0xffffffffffffffff is larger than an expression can hold (2^63 - 1)",
                "executables: LEB128's errors: " + longer.r.message + " | " + past.r.message +
                    " | " + spast.r.message + " | " + cut.r.message + " | " + big.error());
        report(out, "leb128", p);
    }
    {
        // The byte order chosen from the data: for the struct and the structs it holds, not one
        // that says its own; a number field's own; anything but 0 or 1 an error in words
        const std::string d = desc(
            "struct inner { u32 y; }\n"
            "struct own le { u16 z; }\n"
            "struct body { u16 x; inner i; own o; }\n"
            "struct r { u8 order; body b endian order;\n"
            "  u16 w endian 1 - order; }");
        Parsed big = parseWith(st, d, Bytes{1, 0x12, 0x34, 0, 0, 0, 5, 0x01, 0x02, 0xAA, 0xBB});
        Parsed little = parseWith(st, d, Bytes{0, 0x34, 0x12, 5, 0, 0, 0, 0x01, 0x02, 0xBB, 0xAA});
        Parsed bad = parseWith(st, d, Bytes{2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0});
        t.check(big.r.stop == format::Stop::None && valueAt(big, "b.x") == 0x1234 &&
                    typeAt(big, "b.x") == record::field::kU16be && valueAt(big, "b.i.y") == 5 &&
                    valueAt(big, "b.o.z") == 0x0201 && valueAt(big, "w") == 0xBBAA,
                "executables: a byte order from the data, big: " + big.json);
        t.check(little.r.stop == format::Stop::None && valueAt(little, "b.x") == 0x1234 &&
                    valueAt(little, "b.i.y") == 5 && valueAt(little, "b.o.z") == 0x0201 &&
                    valueAt(little, "w") == 0xBBAA,
                "executables: a byte order from the data, little: " + little.json);
        t.check(
            bad.r.stop == format::Stop::Data &&
                bad.r.message == "b: the byte order 2 isn't 0 (little-endian) or 1 (big-endian)",
            "executables: a byte order that isn't one: " + bad.r.message);
        report(out, "endian", big);
    }
}

// The PE description over a section table of 65,535 sections (COFF's most), made here: it reads
// them all or stops at a limit in words, never failing otherwise
void peSections(Tally& t, Store& st, std::ofstream* out) {
    auto d = formatDescription("pe");
    t.check(d != nullptr, "executables: the PE description is shipped");
    if (!d) return;
    constexpr uint32_t kSections = 65535, kOptional = 240;
    const uint32_t headers = 64 + 4 + 20 + kOptional + 40 * kSections;
    Bytes b(64, 0);
    b[0] = 'M';
    b[1] = 'Z';
    b[60] = 64;
    putText(b, std::string("PE\0\0", 4));
    put16le(b, 0x8664);
    put16le(b, kSections);
    put32le(b, 0);
    put32le(b, 0);
    put32le(b, 0);
    put16le(b, kOptional);
    put16le(b, 0x22);
    size_t opt = b.size();
    b.resize(opt + kOptional, 0);
    b[opt] = 0x0b;
    b[opt + 1] = 0x02;
    auto set32 = [&](size_t at, uint32_t v) {
        for (int k = 0; k < 4; ++k) b[at + k] = static_cast<uint8_t>(v >> (8 * k));
    };
    set32(opt + 60, headers); // SizeOfHeaders
    set32(opt + 108, 16);     // NumberOfRvaAndSizes
    for (uint32_t k = 0; k < kSections; ++k) {
        putText(b, std::string(".s\0\0\0\0\0\0", 8));
        put32le(b, 0x1000);           // VirtualSize
        put32le(b, 0x1000 * (k + 1)); // VirtualAddress
        put32le(b, 0);                // SizeOfRawData: none, so no RVA maps to the file
        put32le(b, 0);
        put32le(b, 0);
        put32le(b, 0);
        put32le(b, 0);
        put32le(b, 0x40000040);
    }
    Parsed p;
    p.input = ropeOf(st, b);
    p.r = format::parse(*d, p.input);
    writeRecord(st, p);
    const FieldNode* sections = p.at("headers.sections");
    bool whole = p.r.stop == format::Stop::None && sections && p.r.errors.empty();
    bool limited = p.r.stop == format::Stop::Limit && p.r.message.rfind("Stopped at ", 0) == 0;
    t.check(whole || limited,
            "executables: a PE of 65,535 sections reads them or stops in words: " + p.r.message);
    std::printf("format: a PE of 65,535 sections: %s\n",
                whole ? "read whole" : p.r.message.c_str());
    report(out, "pe-65535-sections", p);
}

void runFormatInterpTests(Tally& t, std::ofstream* out) {
    cacheKeys(t);
    StoreConfig c;
    c.spill = false;
    Store st(c);
    loading(t);
    leaves(t, st, out);
    nonFinite(t, st, out);
    structure(t, st, out);
    limits(t, st, out);
    errors(t, st, out);
    png(t, st, out);
    zip(t, st, out);
    additions(t, st, out);
    executables(t, st, out);
    peSections(t, st, out);
    inputChunks(t);

    Parsed fields =
        parseWith(st, desc("struct r { u16le count; let calculated = count + 5; }"), {5, 0});
    RunInputs inputs{{"in", fields.rec}};
    const Bytes chosen{0, 2, 16, 0, 5, 0};
    auto pin =
        runOp(st, *findOp("record.path.number"), {{"path", RawParam::ofString("$.count")}}, inputs);
    t.check(readRope(pin.outputs.at(0)) == chosen, "a u16 pin keeps its chosen width");
    auto query = runOp(
        st, *findOp("record.path.query"),
        {{"expression", RawParam::ofString("$.*")}, {"itemType", RawParam::ofString("number")}},
        inputs);
    list::Reader values(query.outputs.at(2));
    t.check(values.count() == 2 && values.itemBytes(0) == chosen &&
                values.itemBytes(1) == Bytes{0, 0, 8, 0, 10},
            "Query Values keeps the typed width and adapts a computed number");
    auto calculated = runOp(st, *findOp("record.path.number"),
                            {{"path", RawParam::ofString("$.calculated")}}, inputs);
    t.check(readRope(calculated.outputs.at(0)) == Bytes{0, 0, 8, 0, 10},
            "a computed pin writes the narrowest representation");
    auto sum = runOp(st, *findOp("math.arithmetic.two"), {},
                     {{"a", ropeOf(st, {0, 2, 8, 0, 250})}, {"b", calculated.outputs.at(0)}});
    t.check(readRope(sum.outputs.at(0)) == Bytes{0, 2, 8, 0, 4},
            "a computed pin and chosen u8 add at the chosen width");
}

} // namespace bineye::bitsmixer::test
