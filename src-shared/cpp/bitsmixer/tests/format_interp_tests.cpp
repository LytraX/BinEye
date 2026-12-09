// The format descriptions and their interpreter (ENGINE.md, "Format descriptions"): each construct
// of the language, each limit and its words, a pointer loop, an empty item in an open array, a
// read past a window, the errors a parse goes on after, and the test descriptions (tests/formats:
// PNG and ZIP) over files made here. Each parse also goes to the report (its stop, its words, its
// steps and the record's SHA-256), so compare-reports.mjs proves the native and the WebAssembly
// interpreters stop at the same place and write the same record.
#include "check.h"
#include "engine/cache.h"
#include "engine/format_descriptions.h"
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

#include <cstring>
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
                    p.r.errors[0].message == "a division by zero" &&
                    p.r.errors[1].message == "'_' outside an array" && p.range("after", 3, 1),
                "errors: find()'s failed predicate leaves `_` as it was: " +
                    std::to_string(p.r.errors.size()) + " " + p.r.message);
    }
    {
        // A u64 of 2^63 or more in an expression: a data error in words, its own value exact
        Bytes in(8, 0xFF);
        in.push_back(5);
        Parsed p = parseWith(st, desc("struct r { u64 x; let y = x; u8 after; }"), in);
        t.check(p.r.stop == format::Stop::Data &&
                    p.r.message ==
                        "x: 0xffffffffffffffff is larger than an expression can hold (2^63 - 1)",
                "errors: a u64 past int64 in an expression: " + p.r.message);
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

// ---- the test descriptions over files made here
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
    auto d = formatDescription("png", formats::kTest, formats::kTestCount);
    t.check(d != nullptr, "png: the test description is embedded");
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
    auto d = formatDescription("zip", formats::kTest, formats::kTestCount);
    t.check(d != nullptr, "zip: the test description is embedded");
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
    t.check(p.at("central") && p.at("central")->children == 2, "zip: two central entries");
    t.check(p.at("central.0.extra") && p.at("central.0.extra")->children == 1 &&
                p.at("central.0.extra.0.id")->value == 0x5455,
            "zip: an extra field read in its size");
    const FieldNode* data = p.at("central.0.local.data");
    t.check(data && data->offset == 30 + 9 && data->length == 10,
            "zip: the local header's data through its offset");
    t.check(p.at("central.1.is_dir") && p.at("central.1.is_dir")->value == 1 &&
                p.at("central.0.is_dir")->value == 0,
            "zip: a let indexing a name's bytes");
    t.check(p.at("central.0.flags") && p.at("central.0.flags")->table != 0, "zip: the flags table");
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
}

} // namespace bineye::bitsmixer::test
