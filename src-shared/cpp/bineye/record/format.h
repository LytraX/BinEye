#pragma once
// A record back into JSON text (ENGINE.md, "Format JSON"): pretty or minified.
//
// **Each value's own source text is kept byte for byte:** a string with its escapes as written, a
// number as written (`1.0`, `1e2`), a member's name as written. Only the whitespace between tokens
// is the layout's:
//
// - **minified:** none at all: `{"a":[1,2],"b":{}}`;
// - **pretty:** each member and item on its own line, indented one level more than its container
//   (2 or 4 spaces, or a tab), `": "` after a name, a container's closing bracket on its own line
//   at its container's indent; an empty object or array stays `{}` or `[]`; no line break after
//   the last bracket.
//
// A container with no bytes of its own (kSynthetic: a query's list of matches) is written as an
// array of its children. Every member is written, a name twice too, in the source's order.
// A run in steps, a token at a time, so a 100 MB record never holds a slice for long.
//
// **A YAML or TOML tree** is written as JSON writes its values: a string's text quoted
// with JSON's escapes, a number as JSON writes it (`0x1F` 31, `1_000` 1000), true, false, null; a
// date-time as a string; an alias as its anchor's value. A number JSON can't hold (.inf, nan) and
// a name that is a mapping or a sequence are refused, with their path.
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <string>
#include <vector>

namespace bineye::record {

// A record that can't be written: nested past kMaxWalkDepth (a forged one: Parse JSON's never
// is); a number JSON can't hold (nonFinite) or a complex name (complexKey), at `path`
struct FormatError {
    std::string name;
    std::string path{};
    std::string text{};
};

// A string as JSON writes it: quoted; the quote, the backslash and the control characters escaped
// (\n, \u001f)
std::string jsonQuoted(std::string_view utf8);

struct FormatOptions {
    bool pretty = true;
    std::string indent = "  "; // pretty: "  ", "    " or "\t"
};

class FormatRun {
public:
    // The reader's record must outlive the run
    FormatRun(const Reader& r, FormatOptions options);
    // One item's value (a member's or an item's, without its name), its refusals' paths after
    // `path` (the item's own normalized path, "$" for the root)
    FormatRun(const Reader& r, FormatOptions options, const Item& start, std::string path);

    // About `steps` tokens; true once the text is written to `out` (flushed). Throws FormatError
    bool step(uint64_t steps, ChunkSink& out);

private:
    struct Frame {
        Item it;
        uint64_t k = 0; // the next child
    };
    void value(const Item& it);
    void scalar(const Item& it);
    [[noreturn]] void refuse(const char* name, const Item& it);
    void newline(size_t depth);
    void put(const std::string& s) { buf_ += s; }
    void flush(ChunkSink& out);

    const Reader& r_;
    FormatOptions opt_;
    Item start_;
    bool fromRoot_ = true;
    std::string base_ = "$";
    std::vector<Frame> stack_;
    bool started_ = false;
    bool json_ = true; // the record's own text is JSON's
    std::string buf_;
};

} // namespace bineye::record
