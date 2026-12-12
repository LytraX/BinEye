// Fields records (record.h, format 8) against a model: trees built at random, with every leaf type
// in both byte orders, computed values, arrays, structs read `at` an offset elsewhere in the input
// and nested structs, each leaf's value worked out here from the bytes the model put in, by the
// encodings' own rules and not by record/fields.cpp. Each record is written by writeFieldsRecord,
// then read back by the record's accessors, written by Format JSON and queried by JSONPath, and
// all three must agree with the model. With BM_FIELDS_DUMP set, each record and its model's rows
// are written there, and scripts/bitsmixer/fields-agree.mjs reads them with the TypeScript reader.
#include "check.h"
#include "record/fields.h"
#include "record/format.h"
#include "record/jsonpath.h"
#include "vectors.h"

#include "core/chunk_sink.h"
#include "core/store.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <random>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {
namespace {

using nlohmann::json;
using Bytes = std::vector<uint8_t>;
namespace field = record::field;
using record::FieldNode;
using record::kNoField;

void utf8(std::string& s, uint32_t cp) {
    if (cp < 0x80) {
        s += static_cast<char>(cp);
    } else if (cp < 0x800) {
        s += static_cast<char>(0xC0 | (cp >> 6));
        s += static_cast<char>(0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
        s += static_cast<char>(0xE0 | (cp >> 12));
        s += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        s += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
        s += static_cast<char>(0xF0 | (cp >> 18));
        s += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
        s += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        s += static_cast<char>(0x80 | (cp & 0x3F));
    }
}

// A row of the model: what the record's item at `path` must hold
struct Row {
    std::string path; // the normalized JSONPath
    std::string kind; // object, array, number, string
    uint64_t offset = 0, length = 0;
    bool computed = false, at = false;
    std::string text; // a leaf's: its number's JSON text, or its string's text
};

// Exactly representable floats and their shortest text, binary32 ones first
struct FloatCase {
    double v;
    const char* text;
    bool f32;
};
const FloatCase kFloats[] = {
    {0.0, "0", true},       {1.5, "1.5", true},           {-0.25, "-0.25", true},
    {1024.0, "1024", true}, {3.140625, "3.140625", true}, {65504.0, "65504", true},
    {0.1, "0.1", false},    {1e300, "1e+300", false},     {-123456.789, "-123456.789", false}};

class Model {
public:
    explicit Model(uint64_t seed) : rng_(seed) {}

    Bytes input;
    record::FieldsTree tree;
    std::vector<Row> rows;
    json expected;

    void build() {
        FieldNode root;
        root.kind = record::Kind::Object;
        uint32_t r = tree.add(root, kNoField);
        expected = json::object();
        fillStruct(r, "$", expected, 0);
        tree.nodes[r].offset = 0;
        tree.nodes[r].length = input.size();
        rows.insert(rows.begin(), Row{"$", "object", 0, input.size(), false, false, ""});
    }

private:
    std::mt19937_64 rng_;
    uint32_t pick(uint32_t n) { return static_cast<uint32_t>(rng_() % n); }

    uint32_t nameIndex(const std::string& n) {
        for (uint32_t k = 0; k < tree.names.size(); ++k)
            if (tree.names[k] == n) return k;
        tree.names.push_back(n);
        return static_cast<uint32_t>(tree.names.size() - 1);
    }

    static std::string quoted(const std::string& n) { return "['" + n + "']"; }

    void fillStruct(uint32_t node, const std::string& path, json& obj, int depth) {
        static const char* const pool[] = {"a",  "b",    "rho", "t_hat", "len",  "name",
                                           "x1", "data", "K",   "sig",   "flag", "count"};
        uint32_t n = 1 + pick(6);
        std::vector<std::string> used;
        for (uint32_t k = 0; k < n; ++k) {
            std::string name;
            do name = pool[pick(12)];
            while (std::find(used.begin(), used.end(), name) != used.end());
            used.push_back(name);
            std::string p = path + quoted(name);
            uint32_t choice = pick(depth >= 3 ? 7 : 10);
            if (choice < 6) {
                obj[name] = leaf(node, nameIndex(name), p);
            } else if (choice == 6) {
                obj[name] = computed(node, nameIndex(name), p);
            } else if (choice == 7) {
                obj[name] = array(node, nameIndex(name), p, depth);
            } else {
                obj[name] = structure(node, nameIndex(name), p, depth, choice == 9);
            }
        }
    }

    json structure(uint32_t parent, uint32_t name, const std::string& path, int depth, bool at) {
        FieldNode s;
        s.kind = record::Kind::Object;
        s.name = name;
        if (at) {
            s.marks = record::style::kFieldAt;
            // Read `at` an offset: a gap first, so its range isn't where the parent's next is
            for (uint32_t k = 1 + pick(5); k > 0; --k)
                input.push_back(static_cast<uint8_t>(rng_()));
        }
        uint32_t id = tree.add(s, parent);
        size_t rowAt = rows.size();
        rows.push_back({path, "object", 0, 0, false, at, ""});
        uint64_t begin = input.size();
        json obj = json::object();
        fillStruct(id, path, obj, depth + 1);
        tree.nodes[id].offset = begin;
        tree.nodes[id].length = input.size() - begin;
        rows[rowAt].offset = begin;
        rows[rowAt].length = input.size() - begin;
        return obj;
    }

    json array(uint32_t parent, uint32_t name, const std::string& path, int depth) {
        FieldNode a;
        a.kind = record::Kind::Array;
        a.name = name;
        uint32_t id = tree.add(a, parent);
        size_t rowAt = rows.size();
        rows.push_back({path, "array", 0, 0, false, false, ""});
        uint64_t begin = input.size();
        json arr = json::array();
        uint32_t n = pick(5);
        bool ofStructs = depth < 3 && pick(3) == 0;
        uint8_t type = static_cast<uint8_t>(1 + pick(field::kBytes));
        for (uint32_t k = 0; k < n; ++k) {
            std::string p = path + "[" + std::to_string(k) + "]";
            arr.push_back(ofStructs ? structure(id, kNoField, p, depth, false)
                                    : leaf(id, kNoField, p, type));
        }
        tree.nodes[id].offset = begin;
        tree.nodes[id].length = input.size() - begin;
        rows[rowAt].offset = begin;
        rows[rowAt].length = input.size() - begin;
        return arr;
    }

    json computed(uint32_t parent, uint32_t name, const std::string& path) {
        FieldNode c;
        c.kind = record::Kind::Number;
        c.type = field::kI64le;
        c.marks = record::style::kFieldComputed;
        c.length = 8;
        c.name = name;
        int64_t v = static_cast<int64_t>(rng_());
        if (pick(2)) v %= 5000;
        c.value = v;
        tree.add(c, parent);
        rows.push_back({path, "number", 0, 8, true, false, std::to_string(v)});
        return v;
    }

    // An integer read from its bytes, as the encodings say (two's complement for a signed one)
    static json integer(const Bytes& b, bool big, bool sign, std::string& text) {
        uint64_t u = 0;
        for (size_t k = 0; k < b.size(); ++k) {
            size_t i = big ? k : b.size() - 1 - k;
            u = (u << 8) | b[i];
        }
        unsigned bits = static_cast<unsigned>(8 * b.size());
        if (sign && (u >> (bits - 1)) & 1) {
            // -(2^bits - u), whole in an int64 for every width
            uint64_t mag = bits == 64 ? (~u + 1) : ((uint64_t{1} << bits) - u);
            int64_t v = mag == (uint64_t{1} << 63) ? INT64_MIN : -static_cast<int64_t>(mag);
            text = std::to_string(v);
            return v;
        }
        text = std::to_string(u);
        return u;
    }

    json leaf(uint32_t parent, uint32_t name, const std::string& path, uint8_t type = 0) {
        if (!type) type = static_cast<uint8_t>(1 + pick(field::kBytes));
        FieldNode n;
        n.type = type;
        n.name = name;
        n.offset = input.size();
        Row row{path, "", n.offset, 0, false, false, ""};
        json value;
        bool big = field::isBig(type);
        if (field::isInteger(type)) {
            n.kind = record::Kind::Number;
            Bytes b(field::width(type));
            for (auto& x : b) x = static_cast<uint8_t>(rng_());
            // Now and then the extremes
            if (pick(4) == 0) std::fill(b.begin(), b.end(), pick(2) ? 0xFF : 0x00);
            input.insert(input.end(), b.begin(), b.end());
            value = integer(b, big, field::isSigned(type), row.text);
            n.value = static_cast<int64_t>(value.is_number_unsigned() ? value.get<uint64_t>()
                                                                      : value.get<int64_t>());
            if (pick(5) == 0) {
                // An enum's table on it: what it is named isn't the value's
                record::FieldTable t;
                t.entries.push_back({1, nameIndex("one")});
                tree.tables.push_back(t);
                n.table = static_cast<uint32_t>(tree.tables.size());
            }
            row.kind = "number";
        } else if (field::isFloat(type)) {
            n.kind = record::Kind::Number;
            bool f32 = field::width(type) == 4;
            const FloatCase* c;
            do c = &kFloats[pick(sizeof kFloats / sizeof kFloats[0])];
            while (f32 && !c->f32);
            Bytes b(field::width(type));
            if (f32) {
                float x = static_cast<float>(c->v);
                uint32_t w;
                std::memcpy(&w, &x, 4);
                for (int k = 0; k < 4; ++k) b[big ? 3 - k : k] = static_cast<uint8_t>(w >> (8 * k));
            } else {
                uint64_t w;
                std::memcpy(&w, &c->v, 8);
                for (int k = 0; k < 8; ++k) b[big ? 7 - k : k] = static_cast<uint8_t>(w >> (8 * k));
            }
            input.insert(input.end(), b.begin(), b.end());
            value = c->v;
            row.text = c->text;
            row.kind = "number";
        } else {
            n.kind = record::Kind::String;
            row.kind = "string";
            std::string text;
            uint32_t len = pick(12);
            for (uint32_t k = 0; k < len; ++k) text += unit(type);
            input.insert(input.end(), text.begin(), text.end());
            value = expectedText(type, text);
            row.text = value.get<std::string>();
        }
        n.length = input.size() - n.offset;
        row.length = n.length;
        tree.add(n, parent);
        rows.push_back(row);
        return value;
    }

    // One character's bytes in the type's encoding, now and then a malformed one
    std::string unit(uint8_t type) {
        std::string s;
        switch (type) {
        case field::kAscii:
            s += static_cast<char>(pick(0x80));
            break;
        case field::kLatin1:
        case field::kBytes:
            s += static_cast<char>(pick(0x100));
            break;
        case field::kUtf8: {
            if (pick(12) == 0) {
                s += '\xFF'; // never in UTF-8
                break;
            }
            static const uint32_t cps[] = {'a',   '"',    '\\',   0x1F,   0xE9,
                                           0x3B1, 0x20AC, 0xFFFD, 0x1F600};
            utf8(s, cps[pick(9)]);
            break;
        }
        default: { // UTF-16
            bool be = type == field::kUtf16be;
            auto put = [&](uint32_t u) {
                char hi = static_cast<char>(u >> 8), lo = static_cast<char>(u & 0xFF);
                s += be ? hi : lo;
                s += be ? lo : hi;
            };
            uint32_t r = pick(10);
            if (r == 0) {
                put(0xD83D), put(0xDE00); // U+1F600, a pair
            } else if (r == 1) {
                put(0xDC00); // a lone low surrogate
            } else {
                static const uint32_t cps[] = {'O', '"', 0x0A, 0xE9, 0x3A9, 0x4E2D, 0xFFFD};
                put(cps[pick(7)]);
            }
        }
        }
        return s;
    }

    // A string's value from its bytes, by its encoding's rules
    static std::string expectedText(uint8_t type, const std::string& b) {
        std::string out;
        if (type == field::kBytes) {
            static const char* hex = "0123456789abcdef";
            for (unsigned char c : b) {
                out += hex[c >> 4];
                out += hex[c & 15];
            }
            return out;
        }
        if (type == field::kAscii || type == field::kLatin1) {
            for (unsigned char c : b) utf8(out, type == field::kAscii && c >= 0x80 ? 0xFFFD : c);
            return out;
        }
        if (type == field::kUtf8) {
            // The model writes only whole characters and lone 0xFF bytes
            for (unsigned char c : b) {
                if (c == 0xFF)
                    utf8(out, 0xFFFD);
                else
                    out += static_cast<char>(c);
            }
            return out;
        }
        bool be = type == field::kUtf16be;
        std::vector<uint32_t> units;
        for (size_t k = 0; k + 1 < b.size(); k += 2) {
            auto x = static_cast<unsigned char>(b[k]), y = static_cast<unsigned char>(b[k + 1]);
            units.push_back(be ? (x << 8 | y) : (y << 8 | x));
        }
        for (size_t k = 0; k < units.size(); ++k) {
            uint32_t u = units[k];
            if (u >= 0xD800 && u < 0xDC00 && k + 1 < units.size() && units[k + 1] >= 0xDC00 &&
                units[k + 1] < 0xE000) {
                utf8(out, 0x10000 + ((u - 0xD800) << 10) + (units[k + 1] - 0xDC00));
                ++k;
            } else {
                utf8(out, u >= 0xD800 && u < 0xE000 ? 0xFFFD : u);
            }
        }
        return out;
    }
};

const char* kindWord(record::Kind k) {
    switch (k) {
    case record::Kind::Object:
        return "object";
    case record::Kind::Array:
        return "array";
    case record::Kind::Number:
        return "number";
    case record::Kind::String:
        return "string";
    default:
        return "other";
    }
}

// The record's items in the model's order (depth first, a container before its children), with
// each one's index
void walk(const record::Reader& r, const record::Item& it, uint64_t index,
          std::vector<std::pair<uint64_t, record::Item>>& out) {
    out.push_back({index, it});
    if (!it.container()) return;
    for (uint32_t k = 0; k < it.count; ++k) walk(r, r.child(it, k), uint64_t{it.first} + k, out);
}

const char* dumpDir() {
#ifdef _MSC_VER
#pragma warning(push)
#pragma warning(disable : 4996) // getenv: only read here, on the runner's thread
#endif
    return std::getenv("BM_FIELDS_DUMP");
#ifdef _MSC_VER
#pragma warning(pop)
#endif
}

} // namespace

void runFieldsTests(Tally& t) {
    StoreConfig c;
    c.spill = false;
    Store st(c);
    const int kRecords = 300;
    int agree = 0;
    uint64_t rowsChecked = 0;
    const char* dump = dumpDir();
    for (int n = 0; n < kRecords; ++n) {
        Model m(0x5EED0000u + static_cast<uint64_t>(n));
        m.build();
        ChunkSink in(st);
        if (!m.input.empty()) in.write(m.input.data(), m.input.size());
        Rope input = in.finish();
        ChunkSink out(st);
        record::writeFieldsRecord(m.tree, st, input, UINT64_MAX, out);
        Rope rec = out.finish();
        record::Reader r(rec);
        std::string where = "fields model " + std::to_string(n);
        if (!t.check(r.valid() && r.format() == record::kFormatFields, where + ": a Fields record"))
            continue;
        bool ok = t.check(r.inputSize() == m.input.size(), where + ": its input's size");

        // The accessors
        std::vector<std::pair<uint64_t, record::Item>> items;
        walk(r, r.root(), r.trailer().root, items);
        ok = t.check(items.size() == m.rows.size(), where + ": " + std::to_string(items.size()) +
                                                        " items, the model has " +
                                                        std::to_string(m.rows.size())) &&
             ok;
        auto q = bineye::jsonpath::parse("$..*");
        for (size_t k = 0; ok && k < items.size(); ++k) {
            const Row& row = m.rows[k];
            const record::Item& it = items[k].second;
            std::string w = where + " " + row.path;
            bool same = std::string(kindWord(it.kind)) == row.kind;
            bool computed = (it.style & record::style::kFieldComputed) != 0;
            bool at = (it.style & record::style::kFieldAt) != 0;
            same = same && computed == row.computed && at == row.at;
            if (!row.computed) same = same && it.offset == row.offset && it.length == row.length;
            if (row.kind == "number") same = same && r.numberText(it) == row.text;
            if (row.kind == "string") same = same && r.text(it) == row.text;
            if (!same) {
                t.check(false, w + ": the accessors differ from the model (" + kindWord(it.kind) +
                                   " at " + std::to_string(it.offset) + "+" +
                                   std::to_string(it.length) + ")");
                ok = false;
                break;
            }
            // JSONPath: the row's own path selects this item
            auto pq = bineye::jsonpath::parse(row.path);
            auto found = bineye::jsonpath::evaluate(*pq, r, true);
            if (!(found.size() == 1 && found[0].item == items[k].first &&
                  found[0].path == row.path)) {
                t.check(false, w + ": JSONPath selects another item");
                ok = false;
                break;
            }
            ++rowsChecked;
        }
        // Every item once under $..*, the root aside
        auto all = bineye::jsonpath::evaluate(*q, r, false);
        ok = t.check(all.size() + 1 == items.size(), where + ": $..* selects every item") && ok;

        // Format JSON
        ChunkSink js(st);
        record::FormatOptions o;
        o.pretty = false;
        record::FormatRun run(r, o);
        while (!run.step(UINT64_MAX, js)) {
        }
        Bytes text = readRope(js.finish());
        json got = json::parse(text.begin(), text.end(), nullptr, false);
        ok = t.check(!got.is_discarded() && got == m.expected,
                     where + ": Format JSON writes the model's value") &&
             ok;
        if (ok) ++agree;

        if (dump) {
            std::string base = std::string(dump) + "/" + std::to_string(n);
            Bytes recBytes = readRope(rec);
            std::ofstream f(base + ".rec", std::ios::binary);
            f.write(reinterpret_cast<const char*>(recBytes.data()),
                    static_cast<std::streamsize>(recBytes.size()));
            json rows = json::array();
            for (const Row& row : m.rows) {
                json j = {{"path", row.path}, {"kind", row.kind},     {"computed", row.computed},
                          {"at", row.at},     {"offset", row.offset}, {"length", row.length}};
                if (row.kind == "number" || row.kind == "string") j["text"] = row.text;
                rows.push_back(j);
            }
            std::ofstream g(base + ".json", std::ios::binary);
            g << json{{"json", m.expected}, {"rows", rows}}.dump();
        }
    }
    std::printf("fields model: %d records of %d agree, %llu rows checked\n", agree, kRecords,
                static_cast<unsigned long long>(rowsChecked));
}

} // namespace bineye::bitsmixer::test
