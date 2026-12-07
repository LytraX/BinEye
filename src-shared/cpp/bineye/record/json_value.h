#pragma once
// A small JSON value in memory (RFC 8259), for a parameter that holds JSON (the Tree node's
// template), never for a document: a record (record.h) is what an op makes of data.
//
// - parseJsonValue reads UTF-8 JSON whole: strings decoded, numbers kept as written, every member
//   kept in order (a name twice too). A lone surrogate's escape is JSON, as the records read it:
//   its code stays in the string (as WTF-8), and quotedKept writes the escape again. Bounded: the
//   nesting (maxDepth) and the text's size are the caller's limits.
// - canonicalJson writes it again canonically: no white space, each object's members ordered by
//   their names' UTF-8 bytes (a name twice in the order given), strings escaped as Format JSON
//   escapes them (jsonQuoted), numbers as written. Two texts of one value that differ only in
//   white space, member order or escapes give one canonical text: the template's cache key.
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::record {

struct JsonMember;

struct JsonValue {
    enum class Type : uint8_t { Null, False, True, Number, String, Array, Object };
    Type type = Type::Null;
    std::string text; // a number's text as written; a string's characters (UTF-8)
    std::vector<JsonValue> items;
    std::vector<JsonMember> members;

    bool isObject() const { return type == Type::Object; }
    bool isArray() const { return type == Type::Array; }
    bool isString() const { return type == Type::String; }
    bool isNumber() const { return type == Type::Number; }
    bool isBool() const { return type == Type::True || type == Type::False; }
    // An object's last member of the name, or null
    const JsonValue* find(std::string_view name) const;
};

// An object's member. A type of its own, declared before the value that holds a vector of them: a
// vector may hold a type not yet complete, a std::pair of one may not be made
struct JsonMember {
    std::string first; // the name
    JsonValue second;
};

// Why a text isn't JSON: what was wrong, at its byte offset
struct JsonValueError {
    std::string reason;
    size_t offset = 0;
};

// Bounds checked as the text is read, so a forged text never allocates past them
struct JsonValueLimits {
    uint32_t maxDepth = 512;
    // Every value read counts (a container, a member's value, an item, a scalar)
    uint64_t maxValues = UINT64_MAX;
    // Called as each object that is an array's item starts (the Tree node's rows): it may throw
    void (*onArrayObject)(void* arg) = nullptr;
    void* arg = nullptr;
};

// Throws JsonValueError (past maxValues: "more than N values"), or what onArrayObject throws
JsonValue parseJsonValue(std::string_view text, const JsonValueLimits& limits);
JsonValue parseJsonValue(std::string_view text, uint32_t maxDepth = 512);

std::string canonicalJson(const JsonValue& v);

// A string parseJsonValue read, as JSON writes it: jsonQuoted (format.h), with a lone surrogate's
// code written as its escape, so the text is UTF-8
std::string quotedKept(std::string_view s);

} // namespace bineye::record
