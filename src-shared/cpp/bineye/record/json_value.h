#pragma once
// A small JSON value in memory (RFC 8259), for a parameter that holds JSON (the Tree node's
// template), never for a document: a record (record.h) is what an op makes of data.
//
// - parseJsonValue reads UTF-8 JSON whole: strings decoded (a lone surrogate refused), numbers kept
//   as written, every member kept in order (a name twice too). Bounded: the nesting (maxDepth)
//   and the text's size are the caller's limits.
// - canonicalJson writes it again canonically: no white space, each object's members ordered by
//   their names' UTF-8 bytes (a name twice in the order given), strings escaped as Format JSON
//   escapes them (jsonQuoted), numbers as written. Two texts of one value that differ only in
//   white space, member order or escapes give one canonical text: the template's cache key.
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bineye::record {

struct JsonValue {
    enum class Type : uint8_t { Null, False, True, Number, String, Array, Object };
    Type type = Type::Null;
    std::string text; // a number's text as written; a string's characters (UTF-8)
    std::vector<JsonValue> items;
    std::vector<std::pair<std::string, JsonValue>> members;

    bool isObject() const { return type == Type::Object; }
    bool isArray() const { return type == Type::Array; }
    bool isString() const { return type == Type::String; }
    bool isNumber() const { return type == Type::Number; }
    bool isBool() const { return type == Type::True || type == Type::False; }
    // An object's last member of the name, or null
    const JsonValue* find(std::string_view name) const;
};

// Why a text isn't JSON: what was wrong, at its byte offset
struct JsonValueError {
    std::string reason;
    size_t offset = 0;
};

// Throws JsonValueError
JsonValue parseJsonValue(std::string_view text, uint32_t maxDepth = 512);

std::string canonicalJson(const JsonValue& v);

} // namespace bineye::record
