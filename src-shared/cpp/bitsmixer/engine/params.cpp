#include "params.h"

#include "text/encodings.h"

#include <algorithm>
#include <cmath>
#include <sstream>
#include <stdexcept>

namespace bineye::bitsmixer {

// ---- op_spec.h ----------------------------------------------------------------------------------

const char* valueTypeName(ValueType t) {
    switch (t) {
    case ValueType::Bytes:
        return "bytes";
    case ValueType::Text:
        return "text";
    case ValueType::Number:
        return "number";
    case ValueType::Bool:
        return "bool";
    case ValueType::Record:
        return "record";
    case ValueType::List:
        return "list";
    case ValueType::Image:
        return "image";
    }
    return "?";
}

std::string typeName(VType t) {
    if (!t.list) return valueTypeName(t.base);
    return std::string("list<") + valueTypeName(t.base) + ">";
}

const char* paramTypeName(ParamType t) {
    switch (t) {
    case ParamType::Enum:
        return "enum";
    case ParamType::Bool:
        return "bool";
    case ParamType::Int:
        return "int";
    case ParamType::Bytes:
        return "bytes";
    case ParamType::Text:
        return "text";
    case ParamType::Number:
        return "number";
    case ParamType::Range:
        return "range";
    case ParamType::Regex:
        return "regex";
    case ParamType::Encoding:
        return "encoding";
    }
    return "?";
}

std::string Constraint::describeLen() const {
    std::ostringstream o;
    if (!lenSet.empty()) {
        for (size_t i = 0; i < lenSet.size(); ++i) {
            if (i) o << (i + 1 == lenSet.size() ? " or " : ", ");
            o << lenSet[i];
        }
    } else if (lenMin >= 0 && lenMax >= 0) {
        o << lenMin << " to " << lenMax;
    } else if (lenMin >= 0) {
        o << "at least " << lenMin;
    } else if (lenMax >= 0) {
        o << "at most " << lenMax;
    }
    return o.str();
}

bool Constraint::lenOk(uint64_t n) const {
    if (!lenSet.empty()) {
        bool found = false;
        for (uint64_t v : lenSet) found = found || v == n;
        if (!found) return false;
    }
    if (lenMin >= 0 && n < static_cast<uint64_t>(lenMin)) return false;
    if (lenMax >= 0 && n > static_cast<uint64_t>(lenMax)) return false;
    return true;
}

int64_t OutputSize::forInput(uint64_t n) const {
    switch (kind) {
    case Kind::Same:
        return static_cast<int64_t>(n);
    case Kind::Ratio:
        return static_cast<int64_t>((n * num + den - 1) / den);
    case Kind::Fixed:
        return static_cast<int64_t>(fixed);
    case Kind::Unknown:
        return -1;
    }
    return -1;
}

const ParamSpec* OpSpec::param(const std::string& pid) const {
    for (auto& p : params) {
        if (p.id == pid) return &p;
    }
    return nullptr;
}

int OpSpec::inputIndex(const std::string& pid) const {
    for (size_t i = 0; i < inputs.size(); ++i) {
        if (inputs[i].id == pid) return static_cast<int>(i);
    }
    return -1;
}

int OpSpec::outputIndex(const std::string& pid) const {
    for (size_t i = 0; i < outputs.size(); ++i) {
        if (outputs[i].id == pid) return static_cast<int>(i);
    }
    return -1;
}

bool OpSpec::bypassPair(int& from, int& to) const {
    if (passFrom >= 0 && passTo >= 0) {
        from = passFrom;
        to = passTo;
        return inputs[static_cast<size_t>(from)].type == outputs[static_cast<size_t>(to)].type;
    }
    if (inputs.size() == 1 && outputs.size() == 1 && inputs[0].type == outputs[0].type) {
        from = to = 0;
        return true;
    }
    return false;
}

// ---- params.h -----------------------------------------------------------------------------------

RawParam RawParam::ofBool(bool v) {
    RawParam r;
    r.kind = Kind::Bool;
    r.b = v;
    return r;
}

RawParam RawParam::ofInt(int64_t v) {
    RawParam r;
    r.kind = Kind::Int;
    r.i = v;
    return r;
}

RawParam RawParam::ofNumber(double v) {
    RawParam r;
    r.kind = Kind::Number;
    r.d = v;
    return r;
}

RawParam RawParam::ofString(std::string v) {
    RawParam r;
    r.kind = Kind::String;
    r.s = std::move(v);
    return r;
}

RawParam RawParam::ofBytes(std::vector<uint8_t> v) {
    RawParam r;
    r.kind = Kind::Bytes;
    r.bytes = std::move(v);
    return r;
}

static std::string num(double v) {
    // A whole number in full (an offset's 9007199254740991, not 9.0072e+15)
    if (std::floor(v) == v && std::fabs(v) < 9.2e18) return std::to_string(static_cast<int64_t>(v));
    std::ostringstream o;
    o << v;
    return o.str();
}

void checkLength(const std::string& name, const Constraint& c, uint64_t length) {
    if ((!c.lenSet.empty() || c.lenMin >= 0 || c.lenMax >= 0) && !c.lenOk(length)) {
        throw InputError(
            engine_errors::constraintLen,
            {{"name", name}, {"actual", std::to_string(length)}, {"expected", c.describeLen()}});
    }
    if (c.multipleOf && length % c.multipleOf) {
        throw InputError(engine_errors::constraintMultipleOf,
                         {{"name", name},
                          {"actual", std::to_string(length)},
                          {"multiple", std::to_string(c.multipleOf)}});
    }
}

static ParamValue checkOne(const ParamSpec& p, const RawParam& r) {
    auto typeError = [&] {
        return InputError(engine_errors::paramType,
                          {{"name", p.id}, {"type", paramTypeName(p.type)}});
    };
    ParamValue v;
    switch (p.type) {
    case ParamType::Bool:
        if (r.kind != RawParam::Kind::Bool) throw typeError();
        v.b = r.b;
        break;
    case ParamType::Int:
    case ParamType::Number: {
        double d;
        if (r.kind == RawParam::Kind::Int)
            d = static_cast<double>(r.i);
        else if (r.kind == RawParam::Kind::Number)
            d = r.d;
        else
            throw typeError();
        if (p.type == ParamType::Int) {
            if (r.kind == RawParam::Kind::Number && (std::floor(d) != d || !std::isfinite(d))) {
                throw typeError();
            }
            v.i = r.kind == RawParam::Kind::Int ? r.i : static_cast<int64_t>(d);
        }
        v.d = d;
        if ((p.hasMin && d < p.min) || (p.hasMax && d > p.max)) {
            throw InputError(engine_errors::paramRange,
                             {{"name", p.id}, {"min", num(p.min)}, {"max", num(p.max)}});
        }
        break;
    }
    case ParamType::Enum: {
        if (r.kind != RawParam::Kind::String) throw typeError();
        bool known = false;
        for (auto& e : p.values) known = known || e == r.s;
        if (!known) throw InputError(engine_errors::paramValue, {{"name", p.id}, {"value", r.s}});
        v.s = r.s;
        break;
    }
    case ParamType::Bytes:
        if (r.kind != RawParam::Kind::Bytes) throw typeError();
        v.bytes = r.bytes;
        break;
    case ParamType::Text:
    case ParamType::Regex:
    case ParamType::Range:
        if (r.kind != RawParam::Kind::String) throw typeError();
        v.s = r.s;
        break;
    case ParamType::Encoding:
        // One of the table's (text/encodings.h): an id this build doesn't have (a newer
        // document's) is refused in words, never read as another encoding
        if (r.kind != RawParam::Kind::String) throw typeError();
        // Or one of its own choices besides the table's (task 135: Auto, Detect)
        if (!text::findEncoding(r.s) &&
            std::find(p.values.begin(), p.values.end(), r.s) == p.values.end()) {
            throw InputError(engine_errors::paramValue, {{"name", p.id}, {"value", r.s}});
        }
        v.s = r.s;
        break;
    }
    return v;
}

ParamSet ParamSet::validate(const OpSpec& spec, const RawParams& raw) {
    for (auto& [name, value] : raw) {
        (void)value;
        if (!spec.param(name)) throw InputError(engine_errors::paramUnknown, {{"name", name}});
    }
    ParamSet set;
    set.spec_ = &spec;
    set.values_.reserve(spec.params.size());
    for (auto& p : spec.params) {
        auto it = raw.find(p.id);
        ParamValue v = it == raw.end() ? p.defaultValue : checkOne(p, it->second);
        if (p.type == ParamType::Bytes) checkLength(p.id, p.constraint, v.bytes.size());
        set.values_.push_back(std::move(v));
    }
    return set;
}

const ParamValue& ParamSet::get(const std::string& id) const {
    for (size_t i = 0; i < spec_->params.size(); ++i) {
        if (spec_->params[i].id == id) return values_[i];
    }
    throw std::logic_error("no parameter " + id + " in " + spec_->id);
}

size_t ParamSet::enumIndex(size_t paramIndex) const {
    const ParamSpec& p = spec_->params[paramIndex];
    for (size_t i = 0; i < p.values.size(); ++i) {
        if (p.values[i] == values_[paramIndex].s) return i;
    }
    throw std::logic_error("an enum value outside the spec: " + p.id);
}

} // namespace bineye::bitsmixer
