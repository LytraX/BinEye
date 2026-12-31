#pragma once
// Parameters: what a node sends (raw values), checked against the op's spec into a ParamSet that
// has every parameter, defaults filled in. The generated header gives each op a typed struct read
// from a ParamSet (bineye::bitsmixer::ops::<op>::readParams), so op code never looks a parameter up
// by name.
#include "core/rope.h"
#include "op_spec.h"

#include <map>
#include <string>
#include <vector>

namespace bineye::bitsmixer {

// A parameter as a host sends it
struct RawParam {
    // UInt: a whole number past INT64_MAX, to 2^64 - 1 (a JSON number nlohmann reads
    // as unsigned); an int parameter also takes a String of its digits (decimal, 0x, 0b, 0o), as
    // the page writes a value past 2^53
    enum class Kind : uint8_t { Bool, Int, Number, String, Bytes, UInt } kind = Kind::Bool;
    bool b = false;
    int64_t i = 0;
    uint64_t u = 0;
    double d = 0;
    std::string s;
    std::vector<uint8_t> bytes;

    static RawParam ofBool(bool v);
    static RawParam ofInt(int64_t v);
    static RawParam ofUInt(uint64_t v); // an Int when it fits int64_t
    static RawParam ofNumber(double v);
    static RawParam ofString(std::string v);
    static RawParam ofBytes(std::vector<uint8_t> v);
};
using RawParams = std::map<std::string, RawParam>;

class ParamSet {
public:
    // Checks `raw` against the spec: unknown names, types, enum values, ranges and constraints.
    // Missing parameters take their defaults. Throws InputError (engine.errors.param*,
    // engine.errors.constraint*) on the first problem.
    static ParamSet validate(const OpSpec& spec, const RawParams& raw);

    const ParamValue& at(size_t index) const { return values_[index]; }
    const ParamValue& get(const std::string& id) const;
    size_t size() const { return values_.size(); }
    const OpSpec& spec() const { return *spec_; }
    // The index of an enum parameter's value
    size_t enumIndex(size_t paramIndex) const;
    // Whether a parameter's value came from its port (a wire won over the node's field), for an
    // op whose words say where a refused value came from
    bool wired(const std::string& id) const;
    void setWired(const std::string& id);
    // A list wired whole into a parameter whose port accepts one: the list itself (its field's
    // value stays the node's own); null when the parameter got none
    const Rope* wiredList(const std::string& id) const;
    void setWiredList(const std::string& id, Rope list);

private:
    const OpSpec* spec_ = nullptr;
    std::vector<ParamValue> values_;
    std::vector<std::string> wired_;
    std::map<std::string, Rope> wiredLists_;
};

// Whether two values of a parameter are the same, as visibleWhen compares them
bool sameParamValue(const ParamSpec& p, const ParamValue& v, const ParamValue& w);

// Checks a bytes length against a constraint; throws InputError (engine.errors.constraint*)
void checkLength(const std::string& name, const Constraint& c, uint64_t length);

} // namespace bineye::bitsmixer
