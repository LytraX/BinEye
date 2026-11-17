#pragma once
// An op's spec as the engine sees it: the C++ form of op.json. The table of every op is generated
// at build time from the op.json files (scripts/bitsmixer/gen-op-table.mjs), so the engine never
// parses JSON at start-up.
#include "errors.h"

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace bm {

class Op;

enum class ValueType : uint8_t { Bytes, Text, Number, Bool, Record, List, Image };
enum class ParamType : uint8_t { Enum, Bool, Int, Bytes, Text, Number, Range, Regex, Encoding };
enum class Shape : uint8_t { Streaming, Windowed, Whole, Iterative, Effect };
enum class Purity : uint8_t { Pure, Seeded, Effect };

const char* valueTypeName(ValueType t);
const char* paramTypeName(ParamType t);

// A port or parameter constraint (bitsmixer-nodes.md 1.4)
struct Constraint {
    std::vector<uint64_t> lenSet; // the allowed lengths; empty: any
    int64_t lenMin = -1, lenMax = -1;
    uint64_t multipleOf = 0; // 0: none
    bool any() const { return !lenSet.empty() || lenMin >= 0 || lenMax >= 0 || multipleOf; }
    // "16, 24 or 32", "at least 4", ... for the error's values
    std::string describeLen() const;
    bool lenOk(uint64_t n) const;
};

struct PortSpec {
    std::string id;
    ValueType type = ValueType::Bytes;
    bool optional = false;
    Constraint constraint;
};

// A parameter's value: one of the fields, by the parameter's type
struct ParamValue {
    bool b = false;
    int64_t i = 0;
    double d = 0;
    std::string s;              // an enum's value id, text, a regex, an encoding
    std::vector<uint8_t> bytes; // bytes
};

struct ParamSpec {
    std::string id;
    ParamType type = ParamType::Bool;
    std::vector<std::string> values; // an enum's value ids
    ParamValue defaultValue;
    bool hasMin = false, hasMax = false;
    double min = 0, max = 0;
    Constraint constraint;
    bool wirable = false; // it has a port
    ValueType portType = ValueType::Bytes;
    Constraint portConstraint;
};

struct OutputSize {
    enum class Kind : uint8_t { Same, Ratio, Fixed, Unknown } kind = Kind::Unknown;
    uint64_t num = 1, den = 1; // Ratio
    uint64_t fixed = 0;        // Fixed
    bool exact = false;
    // The output's size for an input of n bytes: exact, or an upper bound; -1 when unknown
    int64_t forInput(uint64_t n) const;
};

struct OpSpec {
    std::string id;
    int version = 1;
    int paramsVersion = 1;
    std::vector<PortSpec> inputs, outputs;
    std::vector<ParamSpec> params;
    Shape shape = Shape::Whole;
    bool seekable = false;
    OutputSize outputSize;
    int64_t maxInput = -1;             // -1: any size
    double outputBudgetRatio = 0;      // 0: none
    int64_t outputBudgetAbsolute = -1; // -1: none
    bool native = true, wasm = true;
    Purity purity = Purity::Pure;
    std::vector<std::string> errors; // the op's own error names (texts.en.json)
    std::unique_ptr<Op> (*make)() = nullptr;

    const ParamSpec* param(const std::string& id) const;
    int inputIndex(const std::string& id) const;
    int outputIndex(const std::string& id) const;
};

// Every op, from the generated table
const std::vector<OpSpec>& opTable();
const OpSpec* findOp(const std::string& id);

} // namespace bm
