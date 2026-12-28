#pragma once
// An op's spec as the engine sees it: the C++ form of op.json. The table of every op is generated
// at build time from the op.json files (scripts/bitsmixer/gen-op-table.mjs), so the engine never
// parses JSON at start-up.
#include "engine/errors.h"

#include <cstdint>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {

class Op;

enum class ValueType : uint8_t { Bytes, Text, Number, Bool, Record, List, Image };
enum class ParamType : uint8_t { Enum, Bool, Int, Bytes, Text, Number, Range, Regex, Encoding };
enum class Shape : uint8_t { Streaming, Windowed, Whole, Iterative, Effect };
enum class Purity : uint8_t { Pure, Seeded, Effect };

const char* valueTypeName(ValueType t);
const char* paramTypeName(ParamType t);

// A value's type as it flows on a wire: a single value, or a `list<T>` of items of one
// type T: bytes, text, number, bool or image (bitsmixer-lists.md 1). A list has no list or record
// items.
struct VType {
    ValueType base = ValueType::Bytes; // the value's type, or a list's item type
    bool list = false;
    VType(ValueType t = ValueType::Bytes, bool isList = false) : base(t), list(isList) {}
    static VType listOf(ValueType t) { return {t, true}; }
    bool operator==(const VType& o) const { return base == o.base && list == o.list; }
    bool operator!=(const VType& o) const { return !(*this == o); }
};
// "bytes", "list<text>"
std::string typeName(VType t);
// The items that can be typed, sorted and joined: those of a list port that doesn't name its own
inline bool plainItemType(ValueType t) {
    return t == ValueType::Bytes || t == ValueType::Text || t == ValueType::Number ||
           t == ValueType::Bool;
}
// A list's item type can be one of these
inline bool listItemType(ValueType t) {
    return plainItemType(t) || t == ValueType::Image;
}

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

// Whether a port of type `port` takes a value of type `value` as it is. A bytes port takes text
// as its UTF-8 bytes: text is UTF-8 inside (bitsmixer-nodes.md 1.1), so no conversion is made and
// the UI marks the wire. Not the other way: bytes into text needs Decode text.
inline bool portTakes(ValueType port, ValueType value) {
    return value == port || (port == ValueType::Bytes && value == ValueType::Text);
}

struct PortSpec {
    std::string id;
    ValueType type = ValueType::Bytes;
    bool optional = false;
    Constraint constraint;
    // Other types the input takes as they are ("accepts"), besides the rule for every port
    // (portTakes)
    std::vector<ValueType> accepts;
    // A port of type list: the item types it takes (empty: any but images, which an op has to name)
    std::vector<ValueType> items;
    // An output's type from an input ("typeOf"): its index, -1 for none. For an output
    // of type list, a list of that input's (item) type; else that input's item type, or the
    // input's own type when it's a single value (Join gives text for a list of texts)
    int typeOf = -1;
    // An output of type list whose item type is an enum parameter's value (Query's Values:
    // "text", "number", "bool", "bytes"): the parameter's index, -1 for none
    int itemParam = -1;
    // An optional input whose source fails arrives absent, as an unwired one, instead of failing
    // the op ("absentWhenFailed": the Check monitor's summary)
    bool absentWhenFailed = false;
    // An output that the node doesn't show ("internal")
    bool internal = false;
    // An output made by a run of its own, only when something asks for it ("apart"): the op's other
    // outputs don't wait for it, nor it for them (OpContext::wants)
    bool apart = false;
    // The parameters that run doesn't read, by index: another value of one is no other run
    std::vector<int> without{};
    bool takes(ValueType t) const {
        if (portTakes(type, t)) return true;
        for (ValueType a : accepts) {
            if (a == t) return true;
        }
        return false;
    }
    // The port takes a list whole (its type is list, or it accepts one): it isn't run per item
    bool takesList() const {
        if (type == ValueType::List) return true;
        for (ValueType a : accepts) {
            if (a == ValueType::List) return true;
        }
        return false;
    }
    // A port that takes a list whole takes one of these items
    bool takesItems(ValueType t) const {
        if (items.empty()) return plainItemType(t);
        for (ValueType i : items) {
            if (portTakes(i, t)) return true;
        }
        return false;
    }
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
    // An int's range, exact (a bound past 2^53 isn't one in a double). `uintRange`: the
    // range passes 2^63 - 1 (xxHash's and Random's seeds to 2^64 - 1, Counter's start), so the
    // value is a uint64_t, held as its bits in ParamValue::i, from imin (never negative) to umax
    int64_t imin = INT64_MIN, imax = INT64_MAX;
    bool uintRange = false;
    uint64_t umax = 0;
    Constraint constraint;
    // A text parameter that holds JSON ("canonical": "json"): validation keeps its canonical text
    // (record/json_value.h), so white space and member order don't change the cache key
    bool canonicalJson = false;
    bool wirable = false; // it has a port
    ValueType portType = ValueType::Bytes;
    Constraint portConstraint;
    // Other types the port takes as they are ("accepts"), as an input's: `list` takes a list
    // whole instead of running the op per item
    std::vector<ValueType> portAccepts;
    // The port as an input's spec, so the typing and the run read both alike
    PortSpec asPort() const {
        PortSpec p;
        p.id = id;
        p.type = portType;
        p.constraint = portConstraint;
        p.accepts = portAccepts;
        return p;
    }
    // "visibleWhen": shown only while another parameter has one of these values (`equals`, or
    // `in`'s list); -1: always shown. A hidden parameter doesn't count in the cache key
    // (bitsmixer-nodes.md 3.3).
    int visibleParam = -1;
    std::vector<ParamValue> visibleIn;
};

struct OutputSize {
    enum class Kind : uint8_t { Same, Ratio, Fixed, Unknown } kind = Kind::Unknown;
    uint64_t num = 1, den = 1; // Ratio
    uint64_t fixed = 0;        // Fixed
    bool exact = false;
    // The output's size for an input of n bytes: exact, or an upper bound; -1 when unknown
    int64_t forInput(uint64_t n) const;
};

struct RawParam; // params.h: a parameter as the graph gives it

struct OpSpec {
    std::string id;
    int version = 1;
    int paramsVersion = 1;
    std::vector<PortSpec> inputs, outputs;
    std::vector<ParamSpec> params;
    Shape shape = Shape::Whole;
    bool seekable = false;
    OutputSize outputSize;
    // "passThrough": the input and output bypass connects (bitsmixer-nodes.md 2.10); -1: none named
    int passFrom = -1, passTo = -1;
    int64_t maxInput = -1;             // -1: any size
    double outputBudgetRatio = 0;      // 0: none
    int64_t outputBudgetAbsolute = -1; // -1: none
    bool native = true, wasm = true;
    Purity purity = Purity::Pure;
    // Some inputs give an error: repeat's `until: fails` is refused without it
    bool failsOnInput = false;
    // Run per item ("skipItems"): an item whose run gives one of the op's own errors is
    // left out of the list, counted, while this parameter has this value (Text to number's Items
    // that don't fit: Skip); -1: an item's error stops the node
    int skipParam = -1;
    std::string skipEquals;
    // "seekableWhen": a seekable op seeks only while this enum parameter has one of
    // these values (AES: ECB, CTR, and CBC's decrypt, not CBC's encrypt, CFB or OFB); -1: always.
    // The values as a mask of their indexes in the parameter's `values` (bit k: values[k]): plain
    // integers, so the generated table, which builds every op's spec, has no code more per op
    int seekParam = -1;
    uint64_t seekMask = 0;
    // "holdOutput": a streaming op's outputs are held back until its run ends, so no
    // byte is seen (by a window, a reader, a fused stage) before the op has checked all of its
    // input: an AEAD's tag. Held while this enum parameter has one of these values (a mask, as
    // seekMask); holdParam -1 with `holds` set: always. A held run at a limit fails instead of
    // being cut
    bool holds = false;
    int holdParam = -1;
    uint64_t holdMask = 0;
    // The format descriptions it runs, with their versions ("ml-kem-ek@1,..."): part of its
    // cache key ("" when it runs none, so every other op's key is as it was)
    std::string formats;
    std::vector<std::string> errors; // the op's own error names (texts.en.json)
    std::unique_ptr<Op> (*make)() = nullptr;

    const ParamSpec* param(const std::string& id) const;
    int inputIndex(const std::string& id) const;
    int outputIndex(const std::string& id) const;
    // Bypass's pair: the spec's passThrough, or, without one, the only input and the only output
    // when they have the same type (an internal output isn't counted). False: the op can't be
    // bypassed.
    bool bypassPair(int& from, int& to) const;
    // Repeat's pair: bypass's pair, on a pure op; the pair's output feeds the pair's
    // input on the next pass. False: the op can't repeat.
    bool repeatPair(int& from, int& to) const {
        return purity == Purity::Pure && bypassPair(from, to);
    }
    // An enum parameter's value in these parameters (its default when it isn't given)
    std::string enumValue(int paramIndex, const std::map<std::string, RawParam>& raw) const;
    // Seekable for these parameters: `seekable`, and `seekableWhen`'s value when it has one
    bool seekableFor(const std::map<std::string, RawParam>& raw) const;
    // Its outputs are held until the run ends, for these parameters ("holdOutput")
    bool holdsFor(const std::map<std::string, RawParam>& raw) const;
};

// Full enumeration initializes every spec. Lookup initializes only the matching spec.
const std::vector<OpSpec>& opTable();
const OpSpec* findOp(const std::string& id);

} // namespace bineye::bitsmixer
