// The conversions (record/convert.h, task 130) under libFuzzer + AddressSanitizer: built as
// `bm-fuzz-convert`. The fuzzer's first byte picks the source and the options:
//   bits 0..2  the parser: 0 JSON, 1 JSONC, 2 JSON5, 3 YAML, 4 YAML (Document: All), 5 TOML,
//              6 XML, 7 HTML
//   bit 3      Format YAML's step (2 or 4)
//   bits 4..5  XML to JSON's convention (xmltodict-style, BadgerFish, JsonML, JsonML)
//   bit 6      Guess numbers and bools; bit 7 Trim text
// the rest is the text, parsed in steps of a size its length picks. The record then goes through
// Format YAML, Format TOML and XML to JSON, in steps. Where a text is written:
// - **its parser reads it** (Parse YAML, Parse TOML; XML to JSON's JSON by strict Parse JSON): a
//   text a writer wrote that its reader refuses is a finding;
// - **the round trip:** the record read back holds the same values as the source (YAML in order;
//   TOML each map's values, then its maps, then its arrays of maps, as Format TOML writes them;
//   numbers by their JSON text, -0 as 0; a number JSON can't hold as one);
// - **a fixpoint:** written again from what was read back, then read and written once more, the
//   text doesn't change.
// The rules otherwise: no crash, no leak, no hang, and no exception but the typed ones
// (ParseError, ConvertError, FormatError, and OpError: the alias limit, the store's and the
// sink's).
#include "core/chunk_sink.h"
#include "engine/errors.h"
#include "core/store.h"
#include "record/convert.h"
#include "record/html_index.h"
#include "record/json_index.h"
#include "record/toml_index.h"
#include "record/xml_index.h"
#include "record/yaml_index.h"

#include <cstdlib>
#include <string>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

Store* gStore = nullptr;

void closeStore() {
    if (gStore && gStore->stats().chunksLive == 0) {
        delete gStore;
        gStore = nullptr;
    }
}

Store& store() {
    static Store* s = [] {
        StoreConfig c;
        c.memoryBudget = 32u << 20;
        c.chunkSize = 4u << 10; // small: the text and the items cross chunks
        c.spill = false;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

enum class Src : uint8_t { Json, Jsonc, Json5, Yaml, YamlAll, Toml, Xml, Html };

// A text's record, parsed in steps of `budget` bytes; `depth`, `items` its limits
Rope parse(const std::string& text, Src src, uint64_t budget, uint32_t depth, uint64_t items) {
    Rope in = ropeFromBytes(store(), reinterpret_cast<const uint8_t*>(text.data()), text.size());
    ChunkSink sink(store(), 16u << 20);
    sink.appendShared(in);
    auto drive = [&](auto& ix) {
        while (!ix.step(budget)) {
        }
        ix.finish();
    };
    switch (src) {
    case Src::Json:
    case Src::Jsonc:
    case Src::Json5: {
        record::JsonOptions o;
        o.maxDepth = depth;
        o.maxItems = items;
        o.dialect = src == Src::Json    ? record::kDialectJson
                    : src == Src::Jsonc ? record::kDialectJsonc
                                        : record::kDialectJson5;
        record::JsonIndexer ix(in, sink, o);
        drive(ix);
        break;
    }
    case Src::Yaml:
    case Src::YamlAll: {
        record::YamlOptions o;
        o.maxDepth = depth;
        o.maxItems = items;
        o.allDocuments = src == Src::YamlAll;
        record::YamlIndexer ix(in, sink, o);
        drive(ix);
        break;
    }
    case Src::Toml: {
        record::TomlOptions o;
        o.maxDepth = depth;
        o.maxItems = items;
        record::TomlIndexer ix(in, sink, o);
        drive(ix);
        break;
    }
    case Src::Xml: {
        record::XmlOptions o;
        o.maxDepth = depth;
        o.maxItems = items;
        record::XmlIndexer ix(in, sink, o);
        drive(ix);
        break;
    }
    case Src::Html: {
        record::HtmlOptions o;
        o.maxDepth = depth;
        o.maxItems = items;
        record::HtmlIndexer ix(in, sink, o);
        drive(ix);
        break;
    }
    }
    return sink.finish();
}

template <class Run>
std::string drive(Run& run, uint64_t budget) {
    ChunkSink out(store(), 16u << 20);
    while (!run.step(budget, out)) {
    }
    Rope t = out.finish();
    std::string s(static_cast<size_t>(t.size()), '\0');
    t.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
    return s;
}

std::string yaml(const record::Reader& r, uint32_t indent, uint64_t budget) {
    record::YamlWriteOptions o;
    o.indent = indent;
    record::YamlRun run(r, o);
    return drive(run, budget);
}

std::string toml(const record::Reader& r, uint64_t budget) {
    record::TomlRun run(r);
    return drive(run, budget);
}

// Parse YAML's Document: All, as Format YAML tells it (convert_yaml.cpp)
bool documents(const record::Reader& r) {
    record::Item root = r.root();
    const record::Trailer& t = r.trailer();
    return r.format() == record::kFormatYaml && (root.flags & record::kSynthetic) &&
           !(t.flags & record::kTrailerComments) && t.documents == root.count &&
           (t.documents >= 1 || t.itemCount == 1);
}

// A number's JSON text, -0 as 0; "" for one JSON can't hold
std::string numberOf(const record::Reader& r, const record::Item& it) {
    std::string n = r.numberText(it);
    return n == "-0" ? "0" : n;
}

// Format TOML's groups: a value 0, a map 1, an array of maps 2
int group(const record::Reader& r, const record::Item& v) {
    if (v.kind == record::Kind::Object) return 1;
    if (v.kind != record::Kind::Array || v.count == 0) return 0;
    for (uint64_t k = 0; k < v.count; ++k) {
        if (r.child(v, k).kind != record::Kind::Object) return 0;
    }
    return 2;
}

bool same(const record::Reader& a, const record::Item& x, const record::Reader& b,
          const record::Item& y, bool grouped, int depth) {
    using record::Kind;
    if (depth > 200) return true; // the parsers' limits keep it far shallower
    if (x.kind != y.kind) return false;
    switch (x.kind) {
    case Kind::Number:
        return numberOf(a, x) == numberOf(b, y);
    case Kind::String:
        return a.text(x) == b.text(y);
    case Kind::Array:
        if (x.count != y.count) return false;
        for (uint64_t k = 0; k < x.count; ++k) {
            if (!same(a, a.child(x, k), b, b.child(y, k), grouped, depth + 1)) return false;
        }
        return true;
    case Kind::Object: {
        if (x.count != y.count) return false;
        uint64_t j = 0;
        for (int g = 0; g < (grouped ? 3 : 1); ++g) {
            for (uint64_t k = 0; k < x.count; ++k) {
                record::Item c = a.child(x, k);
                if (grouped && group(a, c) != g) continue;
                record::Item d = b.child(y, j++);
                if (a.key(c) != b.key(d) || !same(a, c, b, d, grouped, depth + 1)) return false;
            }
        }
        return true;
    }
    default:
        return true; // null, true, false
    }
}

// Written, read back: the same values, and a fixpoint one round later. `yamlStep` 0: TOML
void writeBack(const record::Reader& r, uint32_t yamlStep, uint64_t budget) {
    bool isYaml = yamlStep != 0;
    std::string t1;
    try {
        t1 = isYaml ? yaml(r, yamlStep, budget) : toml(r, budget);
    } catch (const record::ConvertError&) {
        return; // refused, with its path
    }
    Src back = isYaml ? (documents(r) ? Src::YamlAll : Src::Yaml) : Src::Toml;
    Rope r1;
    try {
        r1 = parse(t1, back, 1 + t1.size() % 53, 4096, 1u << 22);
    } catch (const record::ParseError&) {
        std::abort(); // a text Format wrote that its parser refuses
    }
    record::Reader b1(r1);
    if (!b1.valid() || !same(r, r.root(), b1, b1.root(), !isYaml, 0)) std::abort();
    std::string t2 = isYaml ? yaml(b1, yamlStep, budget) : toml(b1, budget);
    Rope r2 = parse(t2, back, 4096, 4096, 1u << 22);
    record::Reader b2(r2);
    std::string t3 = isYaml ? yaml(b2, yamlStep, budget) : toml(b2, budget);
    if (t3 != t2) std::abort();
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 1) return 0;
    uint8_t mode = data[0];
    std::string text(reinterpret_cast<const char*>(data + 1), size - 1);
    uint64_t budget = 1 + text.size() % 61;
    auto src = static_cast<Src>(mode & 7);
    try {
        Rope rec = parse(text, src, budget, 64, 100000);
        record::Reader r(rec);
        if (!r.valid()) std::abort(); // a record a parser wrote is always one
        bool markup = src == Src::Xml || src == Src::Html;
        if (!markup) {
            writeBack(r, (mode & 8) ? 4 : 2, budget);
            writeBack(r, 0, budget);
        }
        record::XmlJsonOptions o;
        unsigned c = (mode >> 4) & 3;
        o.convention = c == 0   ? record::XmlConvention::XmlToDict
                       : c == 1 ? record::XmlConvention::BadgerFish
                                : record::XmlConvention::JsonML;
        o.alwaysArrays = record::splitNames("a, b,item");
        o.guess = (mode & 64) != 0;
        o.trim = (mode & 128) != 0;
        o.pretty = (mode & 1) != 0;
        try {
            record::XmlJsonRun run(r, o);
            std::string j = drive(run, budget);
            if (!markup) std::abort(); // only XML and HTML are converted
            try {
                Rope jr = parse(j, Src::Json, 4096, 4096, 1u << 22);
                if (!record::Reader(jr).valid()) std::abort();
            } catch (const record::ParseError&) {
                std::abort(); // XML to JSON wrote text that isn't JSON
            }
        } catch (const record::ConvertError& e) {
            if (markup && e.name == "notMarkup") std::abort();
        }
    } catch (const record::ParseError&) {
    } catch (const record::ConvertError&) {
    } catch (const OpError&) {
        // The alias limit, or a limit of the store or the sink
    }
    return 0;
}
