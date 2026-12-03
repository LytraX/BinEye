#pragma once
// Conversions (ENGINE.md, "Format YAML", "Format TOML", "XML to JSON"): a record written
// as YAML, as TOML, or (an XML or HTML record) as JSON by a convention the user picks.
//
// The rules all three keep:
// - **Data, not comments:** a record's comments (its table, an XML comment node) are never written.
// - **Nothing is guessed silently:** a value the target can't hold is refused with its path
//   (ConvertError), or converted only by a parameter the user sets.
// - **Order:** a map's members keep the record's order (TOML's tables are gathered after a
//   table's own values, as TOML needs).
// - **Values** are read by their written style (Reader::text, key, numberText): a number keeps its
//   written digits where the target allows them (`1.50` stays `1.50`; JSON5's `0x1F` is `31`).
//
// Each is a run in steps, a member or an item a step, through a 64 KiB buffer, so a 100 MB record
// never holds a slice for long.
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::record {

// A record that can't be converted: `name` is the op's error, `path` the value's normalized path
// ($['a'][0]), `text` the first bytes of what was refused. A long path or text may hold only its
// start, its full length in characters beside it (as ErrorValue's `length`; 0: it is whole)
struct ConvertError {
    std::string name;
    std::string path{};
    std::string text{};
    uint64_t pathLength = 0;
    uint64_t textLength = 0;
};

// ---- Format YAML ------------------------------------------------------------------------------

struct YamlWriteOptions {
    uint32_t indent = 2; // 2 or 4 spaces a level
};

// A data record (JSON and its dialects, YAML, TOML) as YAML 1.2 in block style. Refuses: XML and
// HTML (markupTree), a name that is a mapping or a sequence (complexKey), a name twice in one
// mapping (dupName: YAML's names are unique), a string with a lone surrogate (loneSurrogate),
// nesting past kMaxWalkDepth (tooDeep)
class YamlRun {
public:
    YamlRun(const Reader& r, YamlWriteOptions options);
    ~YamlRun();
    // About `steps` members or items; true once the text is written to `out` (flushed). Throws
    // ConvertError
    bool step(uint64_t steps, ChunkSink& out);

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---- Format TOML ------------------------------------------------------------------------------

// A data record whose root is a map, as TOML 1.0. Refuses: XML and HTML (markupTree), a root that
// isn't a map (rootNotTable), null (nullValue), an integer past 64 bits (intRange), complexKey,
// dupName, loneSurrogate, tooDeep
class TomlRun {
public:
    explicit TomlRun(const Reader& r);
    ~TomlRun();
    bool step(uint64_t steps, ChunkSink& out);

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---- XML to JSON ------------------------------------------------------------------------------

enum class XmlConvention : uint8_t { XmlToDict, BadgerFish, JsonML };

struct XmlJsonOptions {
    XmlConvention convention = XmlConvention::XmlToDict;
    // Element names written as arrays even when they appear once (xmltodict-style, BadgerFish)
    std::vector<std::string> alwaysArrays;
    // A text (or an attribute's value) that is exactly a JSON number, true or false, written as one
    bool guess = false;
    // Texts trimmed of XML's white space (space, tab, CR, LF)
    bool trim = false;
    bool pretty = true;
    std::string indent = "  ";
};

// "a, b ,c" as its names: split at commas, white space around each dropped, empty ones dropped
std::vector<std::string> splitNames(std::string_view list);

// An XML or HTML record as JSON text. Refuses any other record (notMarkup), and nesting past
// kMaxWalkDepth (tooDeep)
class XmlJsonRun {
public:
    XmlJsonRun(const Reader& r, XmlJsonOptions options);
    ~XmlJsonRun();
    bool step(uint64_t steps, ChunkSink& out);

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---- Format XML -------------------------------------------------------------------------------

enum class XmlLayout : uint8_t { Pretty, Minified, AsWritten };

struct XmlWriteOptions {
    XmlConvention convention = XmlConvention::XmlToDict;
    XmlLayout layout = XmlLayout::Pretty;
    std::string rootName = "root";
    std::string indent = "  ";
    bool declaration = true;
};

// A data tree under an XML convention, or an XML document with its lexical content retained.
// The reader must outlive the run. Steps consume tree items or bounded pieces of text.
class XmlWriteRun {
public:
    XmlWriteRun(const Reader& r, XmlWriteOptions options);
    ~XmlWriteRun();
    bool step(uint64_t steps, ChunkSink& out);

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// ---- The pieces, for the tests ----------------------------------------------------------------

namespace convert {

// YAML: a string written plain (true) or quoted: plain only when it reads back as that string in
// YAML 1.2's core schema and in YAML 1.1's readers (yaml11Typed), and holds no character a plain
// scalar can't
bool yamlPlain(std::string_view s);
// A string that YAML 1.1's readers take for something else: yes, no, on, off (and y, n) in their
// three cases, 1.1's numbers (`1_000`, `0b1010`, `012`, `1:30`), timestamps, `<<` and `=`
bool yaml11Typed(std::string_view s);
// A string in YAML's double quotes: `\"`, `\\`, `\n` and the other escapes for control characters,
// and `\uXXXX` for what YAML 1.2 doesn't print (C1 controls, U+2028, U+2029, U+FEFF, U+FFFE/F)
std::string yamlQuoted(std::string_view s);

// TOML: a key bare when it can be (A-Za-z0-9_-), else a basic string
std::string tomlKey(std::string_view key);
// A basic string ("..."): `\"`, `\\`, `\b \t \n \f \r`, `\uXXXX` for the other controls and DEL
std::string tomlBasic(std::string_view s);
// A multi-line basic string ("""..."""), a line break after the opening quotes
std::string tomlMultiline(std::string_view s);

// A text that is exactly a JSON number (RFC 8259 6)
bool isJsonNumber(std::string_view s);

} // namespace convert

} // namespace bineye::record
