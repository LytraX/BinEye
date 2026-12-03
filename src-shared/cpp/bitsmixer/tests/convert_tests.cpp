// The conversions (record/convert.h): their quoting rules, and the round trips over the
// suites already in the repo, as data.
//
// **The round trip** (the brief's main proof): for every case X, *X → Format Y → Parse Y → Format
// JSON* equals *X → Format JSON*, compared as JSON values in order (nlohmann's ordered_json: the
// same members in the same order, numbers by value, strings by their characters); a refusal of
// Format JSON (a number JSON can't hold) must come back as the same refusal. TOML to TOML is also
// compared in toml-test's tagged form, so its dates and times keep their types. The cases:
//
// - JSONTestSuite's y_ files (src-shared/ops/parse/json-parse/vectors/jsontestsuite) through
//   Format YAML and Format TOML;
// - the YAML test suite's cases with a JSON form (src-shared/yaml/test-suite, Document: All; the
//   cases ryml reads wrong left out, ryml-fails.json) through Format YAML;
// - toml-test's valid TOML 1.0 cases through Format TOML and Format YAML;
// - json5-tests' valid cases through Format YAML and Format TOML, and XML to JSON's refusal.
//
// A writer's refusal is counted by its reason (a null for TOML, a root that isn't a map, a name
// twice, a lone surrogate); a text a writer wrote that its parser refuses is a failure. Each case
// is a `convert-suite` report line (the TOML texts whole, for convert-oracle.py --report to read
// with tomllib), compared between native and WebAssembly like every other line.
#include "check.h"
#include "vectors.h"
#include "core/chunk_sink.h"
#include "engine/errors.h"
#include "core/store.h"
#include "record/convert.h"
#include "record/format.h"
#include "record/record.h"
#include "record/scalar_pieces.h"
#include "record/scalar_text.h"
#include "record/json_index.h"
#include "record/toml_index.h"
#include "record/xml_index.h"
#include "record/yaml_index.h"

#include <nlohmann/json.hpp>

#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <tuple>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;
using ojson = nlohmann::ordered_json;

namespace {

bool readAll(const std::string& path, std::string& out) {
    std::ifstream f(path, std::ios::binary);
    if (!f.good()) return false;
    std::stringstream ss;
    ss << f.rdbuf();
    out = ss.str();
    return true;
}

std::string ropeText(const Rope& t) {
    std::string s(static_cast<size_t>(t.size()), '\0');
    t.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
    return s;
}

enum class Fmt : uint8_t { Json, Json5, Yaml, Toml, Xml };

struct Parsed {
    bool refused = false;
    std::string error;
    Rope rec;
};

Parsed parse(Store& store, const std::string& text, Fmt f, bool all = false) {
    Parsed p;
    Rope in = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(text.data()), text.size());
    ChunkSink sink(store);
    sink.appendShared(in);
    try {
        if (f == Fmt::Json || f == Fmt::Json5) {
            record::JsonOptions o;
            o.dialect = f == Fmt::Json5 ? record::kDialectJson5 : record::kDialectJson;
            record::JsonIndexer ix(in, sink, o);
            while (!ix.step(1u << 20)) {
            }
            ix.finish();
        } else if (f == Fmt::Yaml) {
            record::YamlOptions o;
            o.allDocuments = all;
            record::YamlIndexer ix(in, sink, o);
            while (!ix.step(1u << 20)) {
            }
            ix.finish();
        } else if (f == Fmt::Toml) {
            record::TomlIndexer ix(in, sink, {});
            while (!ix.step(1u << 20)) {
            }
            ix.finish();
        } else {
            record::XmlIndexer ix(in, sink, {});
            while (!ix.step(1u << 20)) {
            }
            ix.finish();
        }
    } catch (const record::ParseError& e) {
        p.refused = true;
        p.error = e.name;
        for (auto& [k, v] : e.values) p.error += " " + k + "=" + v;
        return p;
    }
    p.rec = sink.finish();
    return p;
}

// A conversion's text, or its refusal ("refused <name> at <path>"); `steps` a step's size
struct Out {
    bool refused = false;
    std::string text;
};

template <class Run>
Out drive(Run& run, Store& store, uint64_t steps) {
    ChunkSink out(store);
    while (!run.step(steps, out)) {
    }
    return Out{false, ropeText(out.finish())};
}

Out formatJson(Store& store, const Rope& rec) {
    record::Reader r(rec);
    try {
        record::FormatOptions fo;
        fo.pretty = false;
        record::FormatRun run(r, fo);
        return drive(run, store, 64);
    } catch (const record::FormatError& e) {
        return Out{true, "refused " + e.name};
    }
}

Out formatYaml(Store& store, const Rope& rec, uint32_t indent, uint64_t steps = 7) {
    record::Reader r(rec);
    try {
        record::YamlWriteOptions o;
        o.indent = indent;
        record::YamlRun run(r, o);
        return drive(run, store, steps);
    } catch (const record::ConvertError& e) {
        return Out{true, "refused " + e.name + (e.path.empty() ? "" : " at " + e.path)};
    }
}

Out formatToml(Store& store, const Rope& rec, uint64_t steps = 7) {
    record::Reader r(rec);
    try {
        record::TomlRun run(r);
        return drive(run, store, steps);
    } catch (const record::ConvertError& e) {
        return Out{true, "refused " + e.name + (e.path.empty() ? "" : " at " + e.path)};
    }
}

Out xmlJson(Store& store, const Rope& rec, record::XmlJsonOptions o, uint64_t steps = 7) {
    record::Reader r(rec);
    try {
        record::XmlJsonRun run(r, std::move(o));
        return drive(run, store, steps);
    } catch (const record::ConvertError& e) {
        return Out{true, "refused " + e.name};
    }
}

Out formatXml(Store& store, const Rope& rec, record::XmlWriteOptions o, uint64_t steps) {
    record::Reader r(rec);
    try {
        record::XmlWriteRun run(r, std::move(o));
        return drive(run, store, steps);
    } catch (const record::ConvertError& e) {
        return Out{true, "refused " + e.name + " at " + cappedErrorValue(e.path, e.pathLength)};
    }
}

// A long name's refusal as the writer makes it: its path and text only as long as an error keeps
// them, their full lengths beside
std::optional<record::ConvertError> xmlRefusal(Store& store, const Rope& rec,
                                               record::XmlWriteOptions o) {
    record::Reader r(rec);
    try {
        record::XmlWriteRun run(r, std::move(o));
        drive(run, store, 1000);
    } catch (const record::ConvertError& e) {
        return e;
    }
    return std::nullopt;
}

void runXmlRoundTrips(Tally& t, std::ofstream* report, Store& store) {
    using record::XmlConvention;
    using record::XmlLayout;
    const struct {
        XmlConvention convention;
        const char* name;
    } conventions[] = {
        {XmlConvention::XmlToDict, "xmltodict"},
        {XmlConvention::BadgerFish, "badgerfish"},
        {XmlConvention::JsonML, "jsonml"},
    };
    const struct {
        XmlLayout layout;
        const char* name;
        const char* indent;
    } layouts[] = {
        {XmlLayout::Minified, "minified", ""},   {XmlLayout::Pretty, "two", "  "},
        {XmlLayout::Pretty, "four", "    "},     {XmlLayout::Pretty, "tab", "\t"},
        {XmlLayout::AsWritten, "asWritten", ""},
    };

    auto options = [](XmlConvention convention, XmlLayout layout, std::string indent) {
        record::XmlWriteOptions o;
        o.convention = convention;
        o.layout = layout;
        o.indent = std::move(indent);
        return o;
    };
    auto write = [&](const Rope& rec, const record::XmlWriteOptions& o, const std::string& name) {
        Out one = formatXml(store, rec, o, UINT64_MAX);
        Out stepped = formatXml(store, rec, o, 1);
        t.check(!one.refused, name + " writes XML: " + (one.refused ? one.text : ""));
        t.check(one.refused == stepped.refused && one.text == stepped.text,
                name + " gives the same output in every step size");
        return one;
    };
    auto save = [&](const std::string& name, const std::string& direction, json fields) {
        if (!report || !*report) return;
        fields["op"] = "convert-suite";
        fields["file"] = name;
        fields["to"] = "xml-format/" + direction;
        *report << fields.dump() << '\n';
    };
    auto jsonFromXml = [&](const Rope& rec, XmlConvention convention, bool guess) {
        record::XmlJsonOptions o;
        o.convention = convention;
        o.guess = guess;
        o.pretty = false;
        return xmlJson(store, rec, o, 1);
    };

    const struct {
        const char* name;
        size_t convention;
        const char* source;
    } data[] = {
        {"dictionary scalars", 0,
         R"({"r":{"@a":true,"@b":"01","x":[3,-2.5e+4,false],"empty":null}})"},
        {"dictionary namespaces", 0, R"({"p:r":{"@xmlns:p":"urn:p","@p:attr":7,"p:z":"<&]]>"}})"},
        {"dictionary text", 0, R"({"r":{"@label":"a","\u0023text":" text "}})"},
        {"BadgerFish scalars and namespaces", 1,
         R"({"r":{"@xmlns":{"$":"urn:d","p":"urn:p"},"@p:a":7,"p:c":[{"$":false},{"$":4.5}],"e":{}}})"},
        {"BadgerFish text", 1, R"({"r":{"@id":"&","$":" spaced "}})"},
        {"JsonML mixed text", 2,
         R"(["p",{"n":7,"b":false},"before ",["b","123"]," after ",["i"]," end"])"},
        {"JsonML element-only", 2, R"(["r",{"xmlns:p":"urn:p"},["p:a",["b"]],["p:c"]])"},
    };

    for (const auto& test : data) {
        Parsed input = parse(store, test.source, Fmt::Json);
        if (!t.check(!input.refused, std::string(test.name) + " parses")) continue;
        const auto& [convention, conventionName] = conventions[test.convention];
        for (const auto& [layout, style, indent] : layouts) {
            if (layout == XmlLayout::AsWritten) continue;
            std::string name = std::string(test.name) + " / " + style;
            Out xml = write(input.rec, options(convention, layout, indent), name);
            if (xml.refused) continue;
            Parsed back = parse(store, xml.text, Fmt::Xml);
            if (!t.check(!back.refused, name + " output parses: " + back.error)) continue;
            Out converted = jsonFromXml(back.rec, convention, true);
            bool same =
                !converted.refused && ojson::parse(test.source) == ojson::parse(converted.text);
            t.check(same, name + " keeps JSON values in order: " + converted.text);
            save(name, "data",
                 {{"text", xml.text},
                  {"reference", xml.text},
                  {"json", test.source},
                  {"jsonRoundTrip", same},
                  {"minified", layout == XmlLayout::Minified},
                  {"params",
                   {{"convention", conventionName},
                    {"style", layout == XmlLayout::Minified ? "minified" : "pretty"},
                    {"indent", style}}}});
        }
    }

    const struct {
        const char* name;
        const char* source;
        const char* groupedLoss;
        const char* jsonmlLoss;
    } documents[] = {
        {"namespaces and repeats",
         R"(<r xmlns="urn:d" xmlns:p="urn:p" p:a="v"><p:e>1</p:e><p:e>2</p:e><z/></r>)", "", ""},
        {"mixed content", R"(<p>left <b>deeper</b> right</p>)",
         "Text is joined and moves relative to child elements", ""},
        {"interleaved names", "<r><a/><b/><a/></r>", "Children are grouped by their names", ""},
        {"attributes and CDATA", R"(<r a = 'v'><![CDATA[x<&]]>&amp;</r>)", "", ""},
        {"prolog and epilog",
         "<?xml version='1.0'?>\r\n<!--top--><?before go?><!DOCTYPE r [<!ELEMENT r ANY>]>\n"
         "<r><![CDATA[hi]]><x/> tail</r>\n<?after done?><!--end-->\n",
         "Comments, processing instructions, doctype and mixed text order are lost",
         "Comments, processing instructions and doctype are lost"},
        {"whitespace-only text", "<r> \t </r>", "Whitespace-only text is dropped",
         "Whitespace-only text is dropped"},
        {"significant line breaks", "<r>\n  left <![CDATA[<&]]><b/> right\r\n</r>",
         "Text is joined and moves relative to child elements", ""},
        {"element content",
         "<r>\n  <a x=\"1\">\n    <b/>\n    <c>text</c>\n  </a>\n\t<d/>   <e></e>\r\n</r>", "", ""},
        {"comments in element content",
         "<r>\n\t<!-- one -->\n\t<a>\n\t\t<?pi go?>\n\t\t<b/>\n\t</a>\n</r>",
         "Comments and processing instructions are lost",
         "Comments and processing instructions are lost"},
        {"preserved space",
         "<r>\n  <s xml:space=\"preserve\">\n    <i/>\n  </s>\n  <a>\n    <b/>\n  </a>\n</r>",
         "Whitespace-only text is dropped", "Whitespace-only text is dropped"},
        {"mixed content inside element content",
         "<r>\n  <p>left <b>\n    <i/>\n  </b> right</p>\n  <q><![CDATA[x]]>\n    <i/>\n  "
         "</q>\n</r>",
         "Text is joined and moves relative to child elements", "Whitespace-only text is dropped"},
        {"white-space-only element", "<r>\n  <a>   </a>\n  <b></b>\n</r>",
         "Whitespace-only text is dropped", "Whitespace-only text is dropped"},
    };

    int direct = 0, inverse = 0, exempt = 0, reminified = 0;
    for (const auto& doc : documents) {
        Parsed input = parse(store, doc.source, Fmt::Xml);
        if (!t.check(!input.refused, std::string(doc.name) + " parses: " + input.error)) continue;
        const std::string minified =
            write(input.rec, options(XmlConvention::JsonML, XmlLayout::Minified, ""),
                  std::string(doc.name) + " / minified source")
                .text;
        for (const auto& [layout, style, indent] : layouts) {
            std::string name = std::string(doc.name) + " / " + style;
            Out xml = write(input.rec, options(XmlConvention::JsonML, layout, indent), name);
            if (xml.refused) continue;
            const bool exact = layout == XmlLayout::AsWritten;
            if (exact) t.check(xml.text == doc.source, name + " preserves bytes");
            if (layout == XmlLayout::Pretty) {
                // Pretty changes only the layout's white space, which Minified drops
                Parsed back = parse(store, xml.text, Fmt::Xml);
                if (t.check(!back.refused, name + " output parses: " + back.error)) {
                    Out again =
                        write(back.rec, options(XmlConvention::JsonML, XmlLayout::Minified, ""),
                              name + " read back");
                    t.check(
                        again.text == minified,
                        name + " read back and minified equals the source minified: " + again.text);
                    ++reminified;
                }
            }
            ++direct;
            save(name, "xml",
                 {{"text", xml.text},
                  {"reference", doc.source},
                  {"asWritten", exact},
                  {"layout", !exact}});
        }
        for (const auto& [convention, conventionName] : conventions) {
            std::string name = std::string(doc.name) + " / " + conventionName;
            Out dataOut = jsonFromXml(input.rec, convention, false);
            if (!t.check(!dataOut.refused, name + " converts to JSON")) continue;
            Parsed p = parse(store, dataOut.text, Fmt::Json);
            if (!t.check(!p.refused, name + " converted JSON parses")) continue;
            Out xml = write(p.rec, options(convention, XmlLayout::Minified, ""), name);
            if (xml.refused) continue;
            Parsed back = parse(store, xml.text, Fmt::Xml);
            t.check(!back.refused, name + " output parses: " + back.error);
            std::string exemption =
                convention == XmlConvention::JsonML ? doc.jsonmlLoss : doc.groupedLoss;
            json fields{{"text", xml.text}, {"reference", doc.source}, {"layout", true}};
            if (exemption.empty())
                ++inverse;
            else {
                ++exempt;
                fields["exemption"] = exemption;
            }
            save(name, "inverse", std::move(fields));
        }
    }
    std::printf(
        "convert-suite: XML writer: %zu data layouts, %d XML layouts, %d pretty outputs "
        "minified again, %d convention round trips, %d convention exemptions\n",
        std::size(data) * 4, direct, reminified, inverse, exempt);
}

// The XML writer's work that grows with a name or an element: names read over several steps (with
// escapes and characters across its pieces), many attributes, duplicates past the first few, the
// path of a refusal under a long name, xml:space after many attributes. Each in any step size
void runXmlLongWork(Tally& t, Store& store) {
    using record::XmlConvention;
    using record::XmlLayout;
    auto options = [](XmlConvention convention) {
        record::XmlWriteOptions o;
        o.convention = convention;
        o.layout = XmlLayout::Minified;
        o.declaration = false;
        return o;
    };
    auto write = [&](const std::string& source, Fmt fmt, XmlConvention convention,
                     const std::string& name) {
        Parsed input = parse(store, source, fmt);
        if (!t.check(!input.refused, name + " parses: " + input.error)) return Out{true, ""};
        Out one = formatXml(store, input.rec, options(convention), UINT64_MAX);
        for (uint64_t steps : {uint64_t{1}, uint64_t{7}, uint64_t{100}}) {
            Out other = formatXml(store, input.rec, options(convention), steps);
            t.check(other.refused == one.refused && other.text == one.text,
                    name + " gives the same output in steps of " + std::to_string(steps));
        }
        return one;
    };
    // A refusal's path as its error keeps it
    auto path = [](std::initializer_list<std::string> names) {
        std::string p = "$";
        for (const std::string& n : names) record::appendNormalizedName(p, n);
        return cappedErrorValue(p);
    };
    auto expect = [&](const Out& out, const std::string& text, const std::string& name) {
        t.check(out.text == text, name + ": " + out.text.substr(0, 200));
    };

    // Names longer than a piece: escapes (one a surrogate pair) and UTF-8 across the pieces' ends
    std::string elementJson = "e", element = "e";
    for (int i = 0; element.size() < (70u << 10); ++i) {
        if (i % 4 == 0) {
            elementJson += "\\u00e9";
            element += "\xC3\xA9";
        } else if (i % 4 == 1) {
            elementJson += "\\ud800\\udc00";
            element += "\xF0\x90\x80\x80";
        } else {
            elementJson += "nnnnnnn";
            element += "nnnnnnn";
        }
    }
    std::string attribute = "a";
    while (attribute.size() < (70u << 10)) attribute += "\xC3\xA9";
    expect(write("{\"" + elementJson + "\":{\"@" + attribute + "\":\"v\",\"c\":1}}", Fmt::Json,
                 XmlConvention::XmlToDict, "long names"),
           "<" + element + " " + attribute + "=\"v\"><c>1</c></" + element + ">", "long names");

    // Many attributes: compared one by one at first, then through the table
    std::string members, attributes, jsonml;
    for (int i = 0; i < 300; ++i) {
        const std::string n = "a" + std::to_string(i);
        members += "\"@" + n + "\":\"" + std::to_string(i) + "\",";
        jsonml += (i ? ",\"" : "\"") + n + "\":" + std::to_string(i);
        attributes += " " + n + "=\"" + std::to_string(i) + "\"";
    }
    expect(write("{\"r\":{" + members + "\"c\":1}}", Fmt::Json, XmlConvention::XmlToDict,
                 "many attributes"),
           "<r" + attributes + "><c>1</c></r>", "many attributes");
    expect(write("[\"r\",{" + jsonml + "},[\"c\"]]", Fmt::Json, XmlConvention::JsonML,
                 "many JsonML attributes"),
           "<r" + attributes + "><c/></r>", "many JsonML attributes");

    // A duplicate from a namespace and an attribute: among a few, past many, and a long name
    const std::string longPrefix = "p" + std::string(20u << 10, 'q');
    for (const auto& [before, prefix, name] :
         {std::tuple{std::string(), std::string("p"), "a duplicate among a few"},
          std::tuple{members, std::string("p"), "a duplicate past many"},
          std::tuple{members, longPrefix, "a duplicate with a long name"}}) {
        Out out = write("{\"r\":{" + before + "\"@xmlns\":{\"" + prefix +
                            "\":\"urn:a\"},\"@xmlns:" + prefix + "\":\"urn:b\"}}",
                        Fmt::Json, XmlConvention::BadgerFish, name);
        expect(out, "refused xmlDuplicateAttribute at " + path({"r", "@xmlns:" + prefix}), name);
    }

    // A refusal's path spells out the long names on it
    const std::string longName = "n" + std::string(20u << 10, 'm');
    expect(write("{\"" + longName + "\":{\"x\":[[1]]}}", Fmt::Json, XmlConvention::XmlToDict,
                 "a refusal under a long name"),
           "refused xmlArray at " +
               cappedErrorValue("$" + record::normalizedName(longName) + "['x'][0]"),
           "a refusal under a long name");
    expect(write("{\"r\":{\"" + longName + "!\":1}}", Fmt::Json, XmlConvention::XmlToDict,
                 "a long name that isn't XML's"),
           "refused xmlName at " + path({"r", longName + "!"}), "a long name that isn't XML's");
    {
        // The writer never builds a long name's path or text: their starts and full lengths make
        // the same capped values as the whole would
        for (const auto& [source, convention, text, full] :
             {std::tuple{"{\"r\":{\"" + longName + "!\":1}}", XmlConvention::XmlToDict,
                         longName + "!", path({"r", longName + "!"})},
              std::tuple{"{\"r\":{\"@" + longName + "!\":\"v\"}}", XmlConvention::XmlToDict,
                         longName + "!", path({"r", "@" + longName + "!"})},
              std::tuple{"[\"" + longName + "!\"]", XmlConvention::JsonML, longName + "!",
                         std::string("$[0]")}}) {
            Parsed input = parse(store, source, Fmt::Json);
            const auto e = xmlRefusal(store, input.rec, options(convention));
            if (!t.check(e.has_value(), "a long name's refusal")) continue;
            t.check(e->path.size() < 4096 && e->text.size() < 4096,
                    "a long name's refusal holds only the start of its path and text");
            t.check(cappedErrorValue(e->path, e->pathLength) == full &&
                        cappedErrorValue(e->text, e->textLength) == cappedErrorValue(text),
                    "a long name's refusal caps as the whole would: " +
                        cappedErrorValue(e->text, e->textLength).substr(250));
        }
    }

    // xml:space after many attributes keeps the element as parsed; without it, laid out
    std::string xmlAttributes;
    for (int i = 0; i < 600; ++i) xmlAttributes += " a" + std::to_string(i) + "=\"1\"";
    const std::string preserved = "<r" + xmlAttributes + " xml:space=\"preserve\">\n  <i/>\n</r>";
    expect(write(preserved, Fmt::Xml, XmlConvention::JsonML, "xml:space past many attributes"),
           preserved, "xml:space past many attributes");
    expect(write("<r" + xmlAttributes + ">\n  <i/>\n</r>", Fmt::Xml, XmlConvention::JsonML,
                 "many attributes without xml:space"),
           "<r" + xmlAttributes + "><i/></r>", "many attributes without xml:space");

    // Long names in each format's styles, their escapes and characters across the pieces' ends:
    // tokens (as written, as read) repeated past 70 KiB after `shift` bytes, so that over the
    // shifts each kind of token lands on a piece's end
    using Tokens = std::vector<std::pair<std::string, std::string>>;
    auto spell = [](const Tokens& tokens, size_t shift = 0) {
        std::pair<std::string, std::string> out{"e" + std::string(shift, 'n'),
                                                "e" + std::string(shift, 'n')};
        for (size_t i = 0; out.second.size() < (70u << 10); ++i) {
            out.first += tokens[i % tokens.size()].first;
            out.second += tokens[i % tokens.size()].second;
        }
        return out;
    };
    const std::string e9 = "\xC3\xA9", u10000 = "\xF0\x90\x80\x80", u1f600 = "\xF0\x9F\x98\x80";
    const Tokens plain{{"nnnnnnn", "nnnnnnn"}, {e9, e9}, {"nn", "nn"}, {u10000, u10000}};
    const Tokens yamlDouble{{"nnnnnnn", "nnnnnnn"},     {"\\u00e9", e9}, {"nnn", "nnn"},
                            {"\\ud800\\udc00", u10000}, {"\\x41", "A"},  {"\\U0001F600", u1f600}};
    const Tokens tomlBasic{
        {"nnnnnnn", "nnnnnnn"}, {"\\u00e9", e9}, {"nnn", "nnn"}, {"\\U00010000", u10000}};
    const Tokens json5Quoted{{"nnnnnnn", "nnnnnnn"},     {"\\u00e9", e9}, {"\\x41", "A"},
                             {"\\ud800\\udc00", u10000}, {"\\\n", ""},    {"n", "n"}};
    const Tokens json5Ident{{"nnnnnnn", "nnnnnnn"}, {"\\u00e9", e9}, {"nn", "nn"}};
    const Tokens bare{{"nnnnnnn", "nnnnnnn"}, {"-", "-"}, {"_", "_"}, {"9", "9"}};
    struct Case {
        const char* name;
        Fmt fmt;
        std::string head, tail;
        const Tokens* tokens;
    };
    for (const Case& c :
         {Case{"a YAML plain name", Fmt::Yaml, "", ": 1\n", &plain},
          Case{"a YAML single-quoted name", Fmt::Yaml, "'", "': 1\n", &plain},
          Case{"a YAML double-quoted name", Fmt::Yaml, "\"", "\": 1\n", &yamlDouble},
          Case{"a TOML bare name", Fmt::Toml, "", " = 1\n", &bare},
          Case{"a TOML literal name", Fmt::Toml, "'", "' = 1\n", &plain},
          Case{"a TOML basic name", Fmt::Toml, "\"", "\" = 1\n", &tomlBasic},
          Case{"a JSON5 identifier", Fmt::Json5, "{", ": 1}", &json5Ident},
          Case{"a JSON5 quoted name", Fmt::Json5, "{'", "': 1}", &json5Quoted}}) {
        bool same = true;
        for (size_t shift = 0; shift < 12; ++shift) {
            const auto [source, text] = spell(*c.tokens, shift);
            const Out out = write(c.head + source + c.tail, c.fmt, XmlConvention::XmlToDict,
                                  c.name + (" shifted " + std::to_string(shift)));
            same = same && out.text == "<" + text + ">1</" + text + ">";
        }
        t.check(same, std::string(c.name) + " at every shift");
    }
    {
        // A long attribute name from YAML, its value escaped after it; a long namespace prefix
        const auto [source, text] = spell(yamlDouble);
        expect(write("r:\n  \"@a" + source + "\": \"x&y\"\n  c: 1\n", Fmt::Yaml,
                     XmlConvention::XmlToDict, "a long YAML attribute name"),
               "<r a" + text + "=\"x&amp;y\"><c>1</c></r>", "a long YAML attribute name");
        const auto [prefix, prefixText] = spell(plain);
        expect(write("{\"r\":{\"@xmlns\":{\"" + prefix + "\":\"urn:a\"}}}", Fmt::Json,
                     XmlConvention::BadgerFish, "a long namespace prefix"),
               "<r xmlns:" + prefixText + "=\"urn:a\"/>", "a long namespace prefix");
    }
    {
        // JsonML's tag: JSON with escapes, YAML double-quoted; a long tag that isn't a name
        const auto [json, text] = spell(
            {{"nnnnnnn", "nnnnnnn"}, {"\\u00e9", e9}, {"\\ud800\\udc00", u10000}, {"n", "n"}});
        expect(write("[\"" + json + "\",{\"a\":\"1\"},\"t\"]", Fmt::Json, XmlConvention::JsonML,
                     "a long JsonML tag"),
               "<" + text + " a=\"1\">t</" + text + ">", "a long JsonML tag");
        const auto [yaml, yamlText] = spell(yamlDouble);
        expect(write("[\"" + yaml + "\", [\"c\"]]\n", Fmt::Yaml, XmlConvention::JsonML,
                     "a long YAML JsonML tag"),
               "<" + yamlText + "><c/></" + yamlText + ">", "a long YAML JsonML tag");
        expect(write("[\"" + json + "!\"]", Fmt::Json, XmlConvention::JsonML,
                     "a long JsonML tag that isn't a name"),
               "refused xmlName at $[0]", "a long JsonML tag that isn't a name");
    }
    // Names that aren't XML names (a quote, spaces): the refusal's path spells the whole name out,
    // its quote pairs, white space and line breaks read as YAML reads them across the pieces
    const Tokens quotes{{"nnnnnnn", "nnnnnnn"}, {"''", "'"}, {"n", "n"}, {" ", " "}};
    const Tokens folded{{"nnnnnnn", "nnnnnnn"}, {"   \n  ", " "}, {"n", "n"},
                        {"\\\n   ", ""},        {"\\t", "\t"},    {" ", " "}};
    const Tokens plainFolded{{"nnnnnnn", "nnnnnnn"}, {"  \n  ", " "}, {"n", "n"}, {" ", " "}};
    for (const Case& c :
         {Case{"a long YAML name with quotes", Fmt::Yaml, "'", "': 1\n", &quotes},
          Case{"a long YAML name over lines", Fmt::Yaml, "? \"", "\"\n: 1\n", &folded},
          // A plain scalar ends on other than white space
          Case{"a long YAML plain name over lines", Fmt::Yaml, "? ", "n\n: 1\n", &plainFolded}}) {
        bool same = true;
        for (size_t shift = 0; shift < 12; ++shift) {
            auto [source, text] = spell(*c.tokens, shift);
            if (c.tail[0] == 'n') text += 'n';
            const Out out = write(c.head + source + c.tail, c.fmt, XmlConvention::XmlToDict,
                                  c.name + (" shifted " + std::to_string(shift)));
            same = same && out.text == "refused xmlName at " + path({text});
        }
        t.check(same, std::string(c.name) + " at every shift");
    }

    // A duplicate found while the table moves to a larger one: the first names hashed, 34 in all,
    // then each of them again as a namespace's attribute
    std::string prefixes;
    for (int i = 0; i < 34; ++i) prefixes += "\"@xmlns:p" + std::to_string(i) + "\":\"u\",";
    for (int i = 0; i < 34; ++i) {
        const std::string p = "p" + std::to_string(i);
        expect(write("{\"r\":{" + prefixes + "\"@xmlns\":{\"" + p + "\":\"urn:a\"}}}", Fmt::Json,
                     XmlConvention::BadgerFish, "a duplicate as the table grows (" + p + ")"),
               "refused xmlDuplicateAttribute at " + path({"r", "@xmlns", p}),
               "a duplicate as the table grows (" + p + ")");
    }

    // A long xml:space value, read a piece a step: references cut across pieces, and a type the
    // DTD declares (its spaces collapsed); without that type, the spaces stay and it isn't
    // "preserve"
    std::string refs;
    for (char ch : std::string("preserve"))
        refs += "&#x" + std::string(600, '0') +
                (ch == 'p'   ? "70"
                 : ch == 'r' ? "72"
                 : ch == 'e' ? "65"
                 : ch == 's' ? "73"
                             : "76") +
                ";";
    const std::string byRefs = "<r xml:space=\"" + refs + "\">\n  <i/>\n</r>";
    expect(write(byRefs, Fmt::Xml, XmlConvention::JsonML, "a long xml:space of references"), byRefs,
           "a long xml:space of references");
    const std::string padded = " xml:space=\"" + std::string(5000, ' ') + "preserve\r\n  \">";
    const std::string declared =
        "<!DOCTYPE r [<!ATTLIST r xml:space (default|preserve) #IMPLIED>]><r" + padded +
        "\n  <i/>\n</r>";
    expect(write(declared, Fmt::Xml, XmlConvention::JsonML, "a long declared xml:space"), declared,
           "a long declared xml:space");
    expect(write("<r" + padded + "\n  <i/>\n</r>", Fmt::Xml, XmlConvention::JsonML,
                 "a long xml:space with spaces"),
           "<r" + padded + "<i/></r>", "a long xml:space with spaces");

    // One reference with a long run of leading zeros; an entity name longer than any known; a
    // reference never closed; a value that decodes to more than "preserve"
    const std::string zeros(300u << 10, '0');
    const std::string oneRef = "<r xml:space=\"&#x" + zeros + "70;reserve\">\n  <i/>\n</r>";
    expect(write(oneRef, Fmt::Xml, XmlConvention::JsonML, "one long xml:space reference"), oneRef,
           "one long xml:space reference");
    const std::string decimalRef = "<r xml:space=\"&#" + zeros + "112;reserve\">\n  <i/>\n</r>";
    expect(write(decimalRef, Fmt::Xml, XmlConvention::JsonML, "one long decimal reference"),
           decimalRef, "one long decimal reference");
    for (const std::string& value :
         {"&#x" + zeros + "70;reserve!", "&#x" + zeros + "70;reservE", "&amp" + zeros + ";",
          std::string("x&#x70;reserve"), "&#x" + zeros + "700;reserve"}) {
        const std::string source = "<r xml:space=\"" + value + "\">\n  <i/>\n</r>";
        Parsed input = parse(store, source, Fmt::Xml);
        if (input.refused) continue; // a reference XML itself refuses
        expect(
            write(source, Fmt::Xml, XmlConvention::JsonML, "a long xml:space that isn't preserve"),
            "<r xml:space=\"" + value + "\"><i/></r>", "a long xml:space that isn't preserve");
    }

    // Escaped line breaks back to back: nothing to cut between them but the escapes themselves
    std::string breaks;
    while (breaks.size() < (200u << 10)) breaks += "\\\n";
    expect(write("{'a" + breaks + "b': 1}", Fmt::Json5, XmlConvention::XmlToDict,
                 "a JSON5 name of escaped line breaks"),
           "<ab>1</ab>", "a JSON5 name of escaped line breaks");
    // YAML's continuation lines indented past the key's
    std::string indented;
    while (indented.size() < (200u << 10)) indented += "\\\n ";
    expect(write("? \"a" + indented + "b\"\n: 1\n", Fmt::Yaml, XmlConvention::XmlToDict,
                 "a YAML name of escaped line breaks"),
           "<ab>1</ab>", "a YAML name of escaped line breaks");
    expect(write("[\"a" + breaks + "b\", [\"c\"]]\n", Fmt::Yaml, XmlConvention::JsonML,
                 "a YAML JsonML tag of escaped line breaks"),
           "<ab><c/></ab>", "a YAML JsonML tag of escaped line breaks");

    // Runs of spaces and of line breaks in a quoted name: refused, the path spelling them as read
    const std::string spaces(200u << 10, ' '), lines(200u << 10, '\n');
    expect(write("? \"a" + spaces + "b\"\n: 1\n", Fmt::Yaml, XmlConvention::XmlToDict,
                 "a YAML name with a run of spaces"),
           "refused xmlName at " + path({"a" + spaces + "b"}), "a YAML name with a run of spaces");
    expect(write("? \"a" + lines + " b\"\n: 1\n", Fmt::Yaml, XmlConvention::XmlToDict,
                 "a YAML name with a run of line breaks"),
           "refused xmlName at " + path({"a" + lines.substr(1) + "b"}),
           "a YAML name with a run of line breaks");

    // Block scalars as names and tags: literal and folded, a line's text across the pieces
    {
        const auto [name, text] = spell(plain);
        expect(write("? |-\n  " + name + "\n: 1\n", Fmt::Yaml, XmlConvention::XmlToDict,
                     "a long literal block name"),
               "<" + text + ">1</" + text + ">", "a long literal block name");
        expect(write("? >-\n  " + name + "\n: 1\n", Fmt::Yaml, XmlConvention::XmlToDict,
                     "a long folded block name"),
               "<" + text + ">1</" + text + ">", "a long folded block name");
        expect(write("- |-\n    " + name + "\n- - c\n", Fmt::Yaml, XmlConvention::JsonML,
                     "a long literal block JsonML tag"),
               "<" + text + "><c/></" + text + ">", "a long literal block JsonML tag");
        expect(write("- >-\n  " + name + "\n- - c\n", Fmt::Yaml, XmlConvention::JsonML,
                     "a long folded block JsonML tag"),
               "<" + text + "><c/></" + text + ">", "a long folded block JsonML tag");
        // Many lines: folded to spaces, kept as line breaks, a line more indented kept as written
        std::string blockLines, foldedText, literalText;
        for (int i = 0; i < 9000; ++i) {
            const std::string line = (i % 7 == 3 ? "   x" : "nnnnnnn") + std::to_string(i);
            blockLines += "  " + line + "\n";
            literalText += (i ? "\n" : "") + line;
        }
        Out literal = write("? |\n" + blockLines + ": 1\n", Fmt::Yaml, XmlConvention::XmlToDict,
                            "a long literal block name over lines");
        expect(literal, "refused xmlName at " + path({literalText + "\n"}),
               "a long literal block name over lines");
        Out foldedOut = write("? >\n" + blockLines + "\n\n: 1\n", Fmt::Yaml,
                              XmlConvention::XmlToDict, "a long folded block name over lines");
        t.check(foldedOut.refused && foldedOut.text.rfind("refused xmlName at ", 0) == 0,
                "a long folded block name over lines is refused");
    }

    // A long key with a lone surrogate: read in pieces, then refused as XML's characters
    {
        std::string json = "{\"", text;
        while (text.size() < (70u << 10)) {
            json += "nnnnnnn";
            text += "nnnnnnn";
        }
        // The path as its error keeps it: $['…'] around the name and its one lone surrogate
        const std::string at =
            "refused xmlChar at " + cappedErrorValue("$['" + text, text.size() + 6);
        const Out fromJson = write(json + "\\ud800\": 1}", Fmt::Json, XmlConvention::XmlToDict,
                                   "a long name with a lone surrogate");
        t.check(fromJson.text == at,
                "a long name with a lone surrogate: " + fromJson.text.substr(0, 40));
        const Out fromJson5 =
            write("{'" + text + "\\ud800': 1}", Fmt::Json5, XmlConvention::XmlToDict,
                  "a long JSON5 name with a lone surrogate");
        t.check(fromJson5.text == fromJson.text,
                "a long JSON5 name with a lone surrogate: " + fromJson5.text.substr(0, 40));
    }
}

// toml-test's tagged JSON of a record's value (as suite_tests.cpp's)
json taggedOf(const record::Reader& r, const record::Item& it, int depth = 0) {
    using record::Kind;
    if (depth > 512) return nullptr;
    switch (it.kind) {
    case Kind::Object: {
        json o = json::object();
        for (uint64_t k = 0; k < it.count; ++k) {
            record::Item c = r.child(it, k);
            o[r.key(c)] = taggedOf(r, c, depth + 1);
        }
        return o;
    }
    case Kind::Array: {
        json a = json::array();
        for (uint64_t k = 0; k < it.count; ++k) a.push_back(taggedOf(r, r.child(it, k), depth + 1));
        return a;
    }
    case Kind::True:
    case Kind::False:
        return json{{"type", "bool"}, {"value", it.kind == Kind::True ? "true" : "false"}};
    case Kind::Number: {
        std::string v = r.numberText(it);
        if (v.empty()) {
            std::string raw = r.raw(it);
            v = raw[0] == '+' ? raw.substr(1) : raw;
        }
        return json{{"type", (it.flags & record::kInteger) ? "integer" : "float"}, {"value", v}};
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

// TOML's order (convert_toml.cpp): each map's values first, then its maps (sub-tables), then its
// arrays of maps (arrays of tables), each group in the record's order
ojson tomlGrouped(const ojson& v) {
    if (v.is_array()) {
        ojson a = ojson::array();
        for (const ojson& x : v) a.push_back(tomlGrouped(x));
        return a;
    }
    if (!v.is_object()) return v;
    auto group = [](const ojson& x) {
        if (x.is_object()) return 1;
        if (!x.is_array() || x.empty()) return 0;
        for (const ojson& e : x) {
            if (!e.is_object()) return 0;
        }
        return 2;
    };
    ojson o = ojson::object();
    for (int g = 0; g < 3; ++g) {
        for (auto it = v.begin(); it != v.end(); ++it) {
            if (group(it.value()) == g) o[it.key()] = tomlGrouped(it.value());
        }
    }
    return o;
}

// Two JSON texts as values, in order (TOML's: grouped as TOML writes them)
bool sameJson(const std::string& a, const std::string& b, bool toml) {
    try {
        ojson x = ojson::parse(a), y = ojson::parse(b);
        return toml ? tomlGrouped(x) == tomlGrouped(y) : x == y;
    } catch (const std::exception&) {
        return false;
    }
}

struct Counts {
    int cases = 0, equal = 0, sameText = 0, failed = 0;
    std::map<std::string, int> refused; // by reason
};

void printCounts(const char* what, const Counts& c) {
    std::printf("convert-suite: %s: %d cases, %d round trips equal (%d of them byte for byte)",
                what, c.cases, c.equal, c.sameText);
    for (auto& [why, n] : c.refused) std::printf(", %d refused (%s)", n, why.c_str());
    std::printf(", %d failed\n", c.failed);
}

// The reason of a refusal, without its path
std::string reasonOf(const std::string& refusal) {
    std::string s = refusal.substr(8); // "refused "
    size_t at = s.find(" at ");
    return at == std::string::npos ? s : s.substr(0, at);
}

// One round trip: X (its record, its Format JSON) through Format Y and back
void roundTrip(Tally& t, Store& store, std::ofstream* report, Counts& counts,
               const std::string& file, const std::string& to, const Rope& rec, const Out& expected,
               bool all, int index) {
    ++counts.cases;
    Out written = to == "yaml" ? formatYaml(store, rec, index % 2 ? 4 : 2) : formatToml(store, rec);
    std::string result;
    if (written.refused) {
        result = written.text;
        ++counts.refused[reasonOf(written.text)];
    } else {
        // Written twice more in other steps: the same text
        Out again =
            to == "yaml" ? formatYaml(store, rec, index % 2 ? 4 : 2, 1) : formatToml(store, rec, 1);
        Out big = to == "yaml" ? formatYaml(store, rec, index % 2 ? 4 : 2, UINT64_MAX)
                               : formatToml(store, rec, UINT64_MAX);
        t.check(again.text == written.text && big.text == written.text,
                "convert-suite: " + file + " to " + to + ": the same text in any steps");
        Parsed back = parse(store, written.text, to == "yaml" ? Fmt::Yaml : Fmt::Toml, all);
        if (back.refused) {
            result = "reread refused: " + back.error;
            ++counts.failed;
            t.check(false, "convert-suite: " + file + " to " + to + ": its parser refuses it (" +
                               back.error + "):\n" + written.text);
        } else {
            Out json2 = formatJson(store, back.rec);
            bool ok = expected.refused
                          ? json2.refused && json2.text == expected.text
                          : !json2.refused && sameJson(expected.text, json2.text, to == "toml");
            if (ok && to == "toml" && file.rfind("toml/", 0) == 0) {
                // TOML to TOML keeps the types: toml-test's tagged form
                record::Reader a(rec), b(back.rec);
                ok = taggedOf(a, a.root()) == taggedOf(b, b.root());
            }
            if (ok) {
                ++counts.equal;
                if (json2.text == expected.text) ++counts.sameText;
                result = "equal";
            } else {
                ++counts.failed;
                result = "differs: " + json2.text.substr(0, 200);
            }
            t.check(ok, "convert-suite: " + file + " to " + to + ": " + json2.text.substr(0, 300) +
                            " | expected " + expected.text.substr(0, 300) + "\n" +
                            written.text.substr(0, 600));
        }
    }
    // BM_CONVERT_DUMP=<dir> keeps each text written, to read them by eye
#ifdef _MSC_VER
#pragma warning(push)
#pragma warning(disable : 4996) // getenv: only read here, on the test's own thread
#endif
    const char* dump = std::getenv("BM_CONVERT_DUMP");
#ifdef _MSC_VER
#pragma warning(pop)
#endif
    if (dump && !written.refused) {
        std::string name = file + "." + to;
        for (char& c : name) {
            if (c == '/' || c == '#') c = '_';
        }
        std::ofstream(std::string(dump) + "/" + name, std::ios::binary) << written.text;
    }
    if (report && report->is_open()) {
        json line{{"op", "convert-suite"}, {"file", file}, {"to", to}, {"result", result}};
        if (!written.refused) {
            if (to == "toml")
                line["text"] = written.text;
            else
                line["sha256"] = sha256Hex(reinterpret_cast<const uint8_t*>(written.text.data()),
                                           written.text.size());
            line["json"] = expected.refused ? json(nullptr) : json(expected.text);
        }
        *report << line.dump() << "\n";
    }
}

void runRoundTrips(Tally& t, const std::string& opsDir, std::ofstream* report, Store& store) {
    // JSONTestSuite's y_ files
    {
        Counts yaml, toml, wrapped;
        const std::string dir = opsDir + "/parse/json-parse/vectors/";
        std::string list;
        if (!t.check(readAll(dir + "jsontestsuite.json", list), "convert-suite: JSONTestSuite"))
            return;
        int i = 0;
        json doc = json::parse(list);
        for (const json& c : doc["cases"]) {
            std::string name = c["name"];
            if (name.rfind("y_", 0) != 0) continue;
            std::string text;
            readAll(dir + "jsontestsuite/" + name, text);
            Parsed p = parse(store, text, Fmt::Json);
            if (!t.check(!p.refused, "convert-suite: " + name + " parses")) continue;
            Out want = formatJson(store, p.rec);
            std::string file = "json/" + name;
            roundTrip(t, store, report, yaml, file, "yaml", p.rec, want, false, i);
            roundTrip(t, store, report, toml, file, "toml", p.rec, want, false, i);
            // Under a name, so the roots that aren't maps reach TOML too ({"v": X})
            Parsed w = parse(store, "{\"v\":" + text + "}", Fmt::Json);
            if (t.check(!w.refused, "convert-suite: " + name + " wrapped parses")) {
                Out wwant = formatJson(store, w.rec);
                roundTrip(t, store, report, wrapped, file + "#v", "toml", w.rec, wwant, false, i);
            }
            ++i;
        }
        printCounts("JSONTestSuite y_ to YAML", yaml);
        printCounts("JSONTestSuite y_ to TOML", toml);
        printCounts("JSONTestSuite y_ as {\"v\": X} to TOML", wrapped);
    }
    // The YAML test suite's cases with a JSON form, Document: All
    {
        Counts yaml;
        const std::string dir = opsDir + "/../yaml/test-suite";
        std::string manifest, fails;
        if (!t.check(readAll(dir + "/cases.json", manifest), "convert-suite: the YAML suite"))
            return;
        readAll(dir + "/../ryml-fails.json", fails);
        json known = fails.empty() ? json::object() : json::parse(fails)["cases"];
        int i = 0;
        json doc = json::parse(manifest);
        for (const json& c : doc["cases"]) {
            std::string id = c["id"];
            if (c.value("error", false) || known.contains(id)) continue;
            std::string text;
            readAll(dir + "/" + id + "/in.yaml", text);
            Parsed p = parse(store, text, Fmt::Yaml, true);
            if (!t.check(!p.refused, "convert-suite: yaml " + id + " parses")) continue;
            Out want = formatJson(store, p.rec);
            roundTrip(t, store, report, yaml, "yaml/" + id, "yaml", p.rec, want, true, i++);
        }
        printCounts("the YAML suite to YAML", yaml);
    }
    // toml-test's valid cases
    {
        Counts yaml, toml;
        const std::string dir = opsDir + "/../toml/toml-test";
        std::string list;
        if (!t.check(readAll(dir + "/files-toml-1.0.0", list), "convert-suite: toml-test")) return;
        std::istringstream ls(list);
        std::string rel;
        int i = 0;
        while (ls >> rel) {
            if (rel.rfind("valid/", 0) != 0 || rel.size() < 5 ||
                rel.substr(rel.size() - 5) != ".toml") {
                continue;
            }
            std::string text;
            readAll(dir + "/" + rel, text);
            Parsed p = parse(store, text, Fmt::Toml);
            if (!t.check(!p.refused, "convert-suite: toml " + rel + " parses")) continue;
            Out want = formatJson(store, p.rec);
            roundTrip(t, store, report, toml, "toml/" + rel, "toml", p.rec, want, false, i);
            roundTrip(t, store, report, yaml, "toml/" + rel, "yaml", p.rec, want, false, i);
            ++i;
        }
        printCounts("toml-test valid to TOML", toml);
        printCounts("toml-test valid to YAML", yaml);
    }
    // json5-tests' valid cases
    {
        Counts yaml, toml;
        int notMarkup = 0, files = 0;
        const std::string dir = opsDir + "/../json5/json5-tests";
        std::string manifest;
        if (!t.check(readAll(dir + "/cases.json", manifest), "convert-suite: json5-tests")) return;
        int i = 0;
        json doc = json::parse(manifest);
        for (const json& c : doc["cases"]) {
            if (!c["valid"].get<bool>()) continue;
            std::string rel = c["file"], text;
            readAll(dir + "/" + rel, text);
            Parsed p = parse(store, text, Fmt::Json5);
            if (!t.check(!p.refused, "convert-suite: json5 " + rel + " parses")) continue;
            Out want = formatJson(store, p.rec);
            roundTrip(t, store, report, yaml, "json5/" + rel, "yaml", p.rec, want, false, i);
            roundTrip(t, store, report, toml, "json5/" + rel, "toml", p.rec, want, false, i);
            ++i;
            ++files;
            Out x = xmlJson(store, p.rec, {});
            if (t.check(x.refused && x.text == "refused notMarkup",
                        "convert-suite: json5 " + rel + ": XML to JSON refuses it")) {
                ++notMarkup;
            }
        }
        printCounts("json5-tests valid to YAML", yaml);
        printCounts("json5-tests valid to TOML", toml);
        std::printf(
            "convert-suite: json5-tests valid to XML to JSON: %d of %d refused (notMarkup)\n",
            notMarkup, files);
    }
}

// ---- The quoting rules, written by hand from YAML 1.2.2 and TOML 1.0

void runRules(Tally& t) {
    using namespace record::convert;
    struct Plain {
        const char* s;
        bool plain;
    };
    const Plain plain[] = {
        {"abc", true},
        {"hello world", true},
        {"a:b", true},
        {"http://x.org/a", true},
        {"a#b", true},
        {"it's", true},
        {"Καλημέρα", true},
        {"a, b", true},
        {"x-1", true},
        {"", false},
        {"true", false},
        {"True", false},
        {"FALSE", false},
        {"null", false},
        {"~", false},
        {"1", false},
        {"-1", false},
        {"1.0", false},
        {"1e3", false},
        {".5", false},
        {"0x1F", false},
        {"0o17", false},
        {".inf", false},
        {"-.Inf", false},
        {".nan", false},
        {"yes", false},
        {"No", false},
        {"ON", false},
        {"off", false},
        {"y", false},
        {"012", false},
        {"1_000", false},
        {"0b1010", false},
        {"1:30", false},
        {"2001-12-14", false},
        {"2001-12-14t21:59:43.10-05:00", false},
        {"<<", false},
        {"=", false},
        {" a", false},
        {"a ", false},
        {"a: b", false},
        {"a:", false},
        {"a #b", false},
        {"-a", false},
        {"- a", false},
        {"?a", false},
        {":a", false},
        {"@a", false},
        {"`a", false},
        {"'a", false},
        {"\"a", false},
        {"[a", false},
        {"{a", false},
        {"!a", false},
        {"&a", false},
        {"*a", false},
        {"|a", false},
        {">a", false},
        {"%a", false},
        {"#a", false},
        {",a", false},
        {"---", false},
        {"...", false},
        {"a\tb", false},
        {"a\nb", false},
        {"\xC2\x85", false},
        {"a\xE2\x80\xA8", false},
        {"\xEF\xBB\xBF"
         "a",
         false},
    };
    for (const Plain& c : plain) {
        t.check(yamlPlain(c.s) == c.plain, std::string("convert: YAML ") + json(c.s).dump() +
                                               (c.plain ? " plain" : " quoted"));
    }
    struct Pair {
        const char* in;
        const char* out;
    };
    const Pair quoted[] = {
        {"", "\"\""},
        {"a\"b\\c", "\"a\\\"b\\\\c\""},
        {"a\nb\tc\rd", "\"a\\nb\\tc\\rd\""},
        {"\xC2\x85\xE2\x80\xA8\xEF\xBB\xBF", "\"\\u0085\\u2028\\uFEFF\""},
        {"Καλη", "\"Καλη\""},
    };
    // A NUL and the controls (built apart: a C string stops at the NUL)
    {
        std::string nul("\x00\x01\x1b\x7f", 4);
        t.check(yamlQuoted(nul) == "\"\\0\\u0001\\u001B\\u007F\"",
                "convert: YAML quotes " + json(nul).dump() + " as " + yamlQuoted(nul));
    }
    for (const Pair& c : quoted) {
        t.check(yamlQuoted(c.in) == c.out, std::string("convert: YAML quotes ") +
                                               json(c.in).dump() + " as " + c.out + ", not " +
                                               yamlQuoted(c.in));
    }
    const Pair keys[] = {
        {"a", "a"},         {"A-z_09", "A-z_09"}, {"", "\"\""},       {"a.b", "\"a.b\""},
        {"a b", "\"a b\""}, {"é", "\"é\""},       {"\"", "\"\\\"\""},
    };
    for (const Pair& c : keys) {
        t.check(tomlKey(c.in) == c.out, std::string("convert: TOML key ") + json(c.in).dump() +
                                            " is " + c.out + ", not " + tomlKey(c.in));
    }
    const Pair basics[] = {
        {"a\"b\\c", "\"a\\\"b\\\\c\""},
        {"a\nb\tc\x7f", "\"a\\nb\\tc\\u007F\""},
        {"\x1f\b\f\r", "\"\\u001F\\b\\f\\r\""},
        {"Καλη", "\"Καλη\""},
    };
    for (const Pair& c : basics) {
        t.check(tomlBasic(c.in) == c.out, std::string("convert: TOML basic ") + json(c.in).dump() +
                                              " is " + c.out + ", not " + tomlBasic(c.in));
    }
    const Pair multis[] = {
        {"a\nb", "\"\"\"\na\nb\"\"\""},
        // A quote before a quote is escaped: no three together
        {"say \"\"\"hi\"\"\"\n", "\"\"\"\nsay \\\"\\\"\"hi\\\"\\\"\"\n\"\"\""},
        {"end\"", "\"\"\"\nend\\\"\"\"\""},
        {"a\\b\r\n", "\"\"\"\na\\\\b\\r\n\"\"\""},
    };
    for (const Pair& c : multis) {
        t.check(tomlMultiline(c.in) == c.out, std::string("convert: TOML multi-line ") +
                                                  json(c.in).dump() + " is " + c.out + ", not " +
                                                  tomlMultiline(c.in));
    }
    const Plain numbers[] = {
        {"0", true},       {"-0", true},    {"12", true},  {"1.50", true}, {"1e5", true},
        {"-1.5E-3", true}, {"01", false},   {"1.", false}, {".5", false},  {"+1", false},
        {"1e", false},     {"0x1F", false}, {"", false},   {" 1", false},  {"NaN", false},
    };
    for (const Plain& c : numbers) {
        t.check(isJsonNumber(c.s) == c.plain, std::string("convert: ") + json(c.s).dump() +
                                                  (c.plain ? " is" : " isn't") + " a JSON number");
    }
    std::vector<std::string> names = record::splitNames(" a, b ,,c ,");
    t.check(names == std::vector<std::string>{"a", "b", "c"}, "convert: splitNames");
    t.check(record::splitNames("").empty(), "convert: splitNames of nothing");
}

// ScalarPieces gives the whole decoder's text from any cut of a scalar's bytes: every cut into two
// pieces and pieces of small sizes, over hand-picked and generated scalars of every style. Each
// piece leaves no more than kHold bytes, and what it says is settled never changes
void runScalarPieces(Tally& t) {
    using record::ScalarPieces;
    using K = ScalarPieces::Kind;
    namespace st = record::style;

    const auto whole = [](K k, const std::string& c, uint32_t indent) -> std::string {
        switch (k) {
        case K::YamlPlain:
            return record::yaml::scalarText(c, st::kPlain, 0);
        case K::YamlSingle:
            return record::yaml::scalarText("'" + c + "'", st::kSingle, 0);
        case K::YamlDouble:
            return record::yaml::scalarText("\"" + c + "\"", st::kDouble, 0);
        case K::YamlLiteral:
            return record::yaml::scalarText(c, st::kLiteral, indent);
        case K::YamlFolded:
            return record::yaml::scalarText(c, st::kFolded, indent);
        case K::TomlBare:
            return record::toml::stringText(c, st::kPlain);
        case K::TomlLiteral:
            return record::toml::stringText("'" + c + "'", st::kSingle);
        case K::TomlBasic:
            return record::toml::stringText("\"" + c + "\"", st::kDouble);
        case K::TomlMultiLiteral:
            return record::toml::stringText("'''" + c + "'''", st::kLiteral);
        case K::TomlMultiBasic:
            return record::toml::stringText("\"\"\"" + c + "\"\"\"", st::kFolded);
        case K::Json5Ident:
            return record::json5::keyText(c, st::kPlain);
        case K::Json5String:
            return record::json5::stringText("\"" + c + "\"");
        }
        return {};
    };
    // The text from pieces of `w` bytes, the first `cut` bytes long when given; `sound` false when
    // a piece left more than kHold bytes or a settled text changed
    const auto pieces = [](K k, const std::string& c, uint32_t indent, size_t cut, size_t w,
                           bool& sound) {
        ScalarPieces p(k, indent);
        std::string out, settled;
        size_t pos = 0;
        sound = true;
        for (bool first = true;; first = false) {
            size_t len = first && cut ? cut : w;
            const bool last = pos + len >= c.size();
            if (last) len = c.size() - pos;
            const size_t m = p.feed(std::string_view(c).substr(pos, len), last, out);
            pos += m;
            if (p.settled() < settled.size() || out.compare(0, settled.size(), settled) != 0 ||
                p.settled() > out.size() || len - m > ScalarPieces::kHold)
                sound = false;
            settled = out.substr(0, p.settled());
            if (last) break;
            // A piece shorter than an escape: the rest at once (the writer's pieces are 64 KiB)
            if (m == 0) w = c.size();
        }
        return out;
    };

    struct Style {
        K kind;
        const char* name;
        std::vector<std::string> tokens;
        std::vector<std::string> cases;
    };
    const std::vector<std::string> common = {
        "a",    "b",  "\xC3\xA9", "\xE2\x82\xAC", "\xF0\x9F\x98\x80", " ", "\t", "\n",
        "\r\n", "\r", "  "};
    const auto with = [&](std::vector<std::string> extra) {
        extra.insert(extra.end(), common.begin(), common.end());
        return extra;
    };
    std::vector<Style> styles = {
        {K::YamlPlain, "YAML plain", with({"#", ":"}), {"a b\n  c", "a\n\n\n b", "a  \n  b  "}},
        {K::YamlSingle, "YAML single", with({"''", "''''"}), {"it''s", "a \n\n b ''"}},
        {K::YamlDouble,
         "YAML double",
         with({"\\n",
               "\\t",
               "\\\t",
               "\\ ",
               "\\L",
               "\\P",
               "\\N",
               "\\_",
               "\\x41",
               "\\u00e9",
               "\\uD83D\\uDE00",
               "\\uD83D",
               "\\uDE00",
               "\\U0001F600",
               "\\\n",
               "\\\r\n",
               "\\\"",
               "\\\\",
               "\\/",
               "\\0",
               "\\e"}),
         {"a\\\n\\\n\\\nb", "\\uD83D\\uDE00\\uD83D \\uDE00", "a \\\n  \n  b", "\\L\\P\\L"}},
        {K::TomlBare, "TOML bare", {"a", "-", "_", "1"}, {"bare-key_1"}},
        {K::TomlLiteral, "TOML literal", with({"\\"}), {"C:\\path"}},
        {K::TomlBasic,
         "TOML basic",
         with({"\\b", "\\t", "\\n", "\\f", "\\r", "\\e", "\\\"", "\\\\", "\\u00e9", "\\U0001F600",
               "\\x41"}),
         {"a\\u00e9\\U0001F600b"}},
        {K::TomlMultiLiteral, "TOML multi-line literal", with({"'", "\\"}), {"\na\r\nb", "\r\nx"}},
        {K::TomlMultiBasic,
         "TOML multi-line basic",
         with({"\\\n", "\\  \n  ", "\\ \t x", "\\\r\n", "\\n", "\\u00e9", "\\\\", "\\\""}),
         {"\nThe \\\n   quick \\\n\n  brown", "a\\  b", "\\ \t \r\n\t c"}},
        {K::Json5Ident,
         "JSON5 identifier",
         {"a", "$", "_", "\\u0061", "\\uD83D\\uDE00", "\\uD83D", "\\uDE00", "\xC3\xA9"},
         {"\\uD83D\\uD83D\\uDE00"}},
        {K::Json5String,
         "JSON5 string",
         with({"\\'",
               "\\\"",
               "\\\\",
               "\\b",
               "\\f",
               "\\n",
               "\\r",
               "\\t",
               "\\v",
               "\\0",
               "\\x41",
               "\\u00e9",
               "\\uD83D",
               "\\uDE00",
               "\\uD83D\\uDE00",
               "\\uD83D\\\n\\uDE00",
               "\\\n",
               "\\\r\n",
               "\\\r",
               "\\\xE2\x80\xA8",
               "\\\xE2\x80\xA9",
               "\\a",
               "\\\xC3\xA9"}),
         {"\\uD83D\\\n\\\r\n\\\xE2\x80\xA8\\uDE00", "a\\\n\\\n\\\nb"}},
    };
    uint64_t seed = 0x9E3779B97F4A7C15ull;
    const auto next = [&seed](size_t n) {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        return static_cast<size_t>(seed % n);
    };
    for (Style& s : styles) {
        for (int k = 0; k < 300; ++k) {
            std::string c;
            const size_t count = 1 + next(14);
            for (size_t j = 0; j < count; ++j) c += s.tokens[next(s.tokens.size())];
            s.cases.push_back(c);
        }
    }
    // Block scalars: a header, then lines at the indentation (2), more indented, empty or white
    {
        const std::vector<std::string> headers = {
            "|", "|-", "|+", "|2", "|-2", ">", ">-", ">+", "> # a comment", "|+2 #"};
        const std::vector<std::string> lines = {"  a", "  b c", "   more", "  \tx",
                                                "",    "  ",    "    ",    "  \xE2\x82\xAC"};
        for (K kind : {K::YamlLiteral, K::YamlFolded}) {
            Style s{kind, kind == K::YamlLiteral ? "YAML literal" : "YAML folded", {}, {}};
            for (int k = 0; k < 400; ++k) {
                std::string c = headers[next(headers.size())];
                const char* brk = next(4) ? "\n" : "\r\n";
                const size_t count = next(7);
                // An empty line before the first with text has no more spaces than it
                bool text = false;
                for (size_t j = 0; j < count; ++j) {
                    std::string l = lines[next(lines.size())];
                    if (!text && l.find_first_not_of(' ') == std::string::npos)
                        l = next(2) ? "" : "  ";
                    text = text || l.find_first_not_of(' ') != std::string::npos;
                    c += brk;
                    c += l;
                }
                if (next(2)) c += brk;
                s.cases.push_back(c);
            }
            styles.push_back(s);
        }
    }
    for (const Style& s : styles) {
        int good = 0, bad = 0;
        for (const std::string& c : s.cases) {
            for (uint32_t indent : {0u, 2u}) {
                const bool block = s.kind == K::YamlLiteral || s.kind == K::YamlFolded;
                if (!block && indent) continue;
                const std::string want = whole(s.kind, c, indent);
                bool ok = true, sound = true;
                for (size_t cut = 1; ok && sound && cut < c.size(); ++cut)
                    ok = pieces(s.kind, c, indent, cut, c.size(), sound) == want;
                for (size_t w : {1u, 2u, 3u, 5u, 7u, 13u, 64u}) {
                    if (!ok || !sound) break;
                    ok = pieces(s.kind, c, indent, 0, w, sound) == want;
                }
                if (ok && sound) {
                    ++good;
                } else if (++bad <= 3) {
                    t.check(false, std::string("scalar pieces: ") + s.name + " " + json(c).dump() +
                                       " indent " + std::to_string(indent) +
                                       (sound ? " decodes otherwise" : " held too much or moved"));
                }
            }
        }
        t.check(bad == 0, std::string("scalar pieces: ") + s.name + ", " + std::to_string(good) +
                              " scalars at every cut");
    }
}

} // namespace

void runConvertTests(Tally& t, const std::string& opsDir, std::ofstream* report) {
    runRules(t);
    StoreConfig cfg;
    cfg.spill = false;
    cfg.memoryBudget = 256u << 20;
    Store store(cfg);
    runRoundTrips(t, opsDir, report, store);
    runXmlRoundTrips(t, report, store);
    runXmlLongWork(t, store);
    runScalarPieces(t);
}

} // namespace bineye::bitsmixer::test
