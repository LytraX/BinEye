#pragma once
// A wired value as JSON (ENGINE.md, "Trees: built and changed"): what the Tree node's rows and Set
// at path write for a value that comes from a wire (spec 4.2, 4.3).
//
// | Type | As a value | As text (a name, a text slot) |
// | --- | --- | --- |
// | text | a string | itself |
// | number | a number, its text exact (a float keeps a `.0`) | the same text |
// | bool | true or false | `true`, `false` |
// | bytes | by the bytes rule: Base64, Hex, or Text (UTF-8, refused when it isn't) | the same |
// | record | its root as a subtree (any format; XML, HTML by xmltodict) | refused |
// | list | an array of its items' values, in order | refused |
//
// - A string is escaped as JSON by the writer, never by the user (Format JSON's escapes).
// - A text value that isn't valid UTF-8, or bytes read as Text that aren't, is refused
//   (treeNotUtf8); a float that's infinite or NaN too (treeNonFinite): JSON has neither.
// - Long values are written in steps, so a 100 MB text or record never holds a slice for long.
#include "engine/op_spec.h"

#include "core/chunk_sink.h"
#include "core/rope.h"

#include <cstdint>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace bineye::bitsmixer::tree {

enum class BytesRule : uint8_t { Base64, Hex, Text, Detect };

// Why a value can't be written: one of the ops' error names (treeNotUtf8, treeNonFinite,
// treeSlotType, notRecord; nonFinite and complexKey from a record, with its path) and its values
struct Refusal {
    std::string name;
    std::vector<std::pair<std::string, std::string>> values{};
};

// A single value (text, number, bool, bytes) as JSON: a string quoted and escaped, a number's text,
// true or false. Throws Refusal
std::string scalarJson(const Rope& v, ValueType t, BytesRule rule);
// The same as text, unquoted: a name's or a text slot's value. Throws Refusal
std::string scalarText(const Rope& v, ValueType t, BytesRule rule);

// "text", "list<number>": a value's type in a refusal's words
std::string typeWord(ValueType t, const Rope& v);

// Any wired value as JSON, in steps, into a sink. A record's root as a subtree, minified
// (`minify`: the Tree node's canonical text) or its own bytes where they're JSON already (Set's
// value); a list as an array; a scalar as scalarJson. Throws Refusal (a record's refusals as
// nonFinite and complexKey with their paths)
class ValueJson {
public:
    ValueJson(Rope v, ValueType t, BytesRule rule, bool minify);
    ~ValueJson();
    ValueJson(const ValueJson&) = delete;
    ValueJson& operator=(const ValueJson&) = delete;
    // About `steps` tokens, members or 64 KiB pieces; true when it's all written (buffer flushed)
    bool step(uint64_t steps, ChunkSink& out);

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

} // namespace bineye::bitsmixer::tree
