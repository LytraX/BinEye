#include "params.h"

#include "record/json_value.h"
#include "text/encodings.h"

#include <algorithm>
#include <cctype>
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
    int shown = -1; // the only output that the node shows
    for (size_t i = 0; i < outputs.size(); ++i) {
        if (outputs[i].internal) continue;
        if (shown >= 0) return false;
        shown = static_cast<int>(i);
    }
    if (inputs.size() != 1 || shown < 0) return false;
    if (inputs[0].type != outputs[static_cast<size_t>(shown)].type) return false;
    from = 0;
    to = shown;
    return true;
}

std::string OpSpec::enumValue(int paramIndex, const RawParams& raw) const {
    if (paramIndex < 0 || static_cast<size_t>(paramIndex) >= params.size()) return {};
    const ParamSpec& p = params[static_cast<size_t>(paramIndex)];
    if (auto it = raw.find(p.id); it != raw.end() && it->second.kind == RawParam::Kind::String)
        return it->second.s;
    return p.defaultValue.s;
}

// Whether an enum parameter's value is one of a mask's (bit k: the parameter's values[k])
static bool valueIn(const OpSpec& spec, int param, uint64_t mask, const RawParams& raw) {
    std::string v = spec.enumValue(param, raw);
    const auto& values = spec.params[static_cast<size_t>(param)].values;
    for (size_t k = 0; k < values.size() && k < 64; ++k) {
        if (values[k] == v) return (mask >> k) & 1;
    }
    return false;
}

bool OpSpec::seekableFor(const RawParams& raw) const {
    if (!seekable) return false;
    return seekParam < 0 || valueIn(*this, seekParam, seekMask, raw);
}

bool OpSpec::holdsFor(const RawParams& raw) const {
    if (!holds) return false;
    return holdParam < 0 || valueIn(*this, holdParam, holdMask, raw);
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

RawParam RawParam::ofUInt(uint64_t v) {
    if (v <= static_cast<uint64_t>(INT64_MAX)) return ofInt(static_cast<int64_t>(v));
    RawParam r;
    r.kind = Kind::UInt;
    r.u = v;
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

// A whole number as a sign and a magnitude, exact to 2^64 - 1 either way
struct WholeNumber {
    bool negative = false;
    uint64_t magnitude = 0;
    bool pattern = false; // written 0x, 0b or 0o: a bit pattern, as Words writes integers
};

// An int parameter's text, the forms documents use for integers (Words' readInt,
// src-shared/typescript/format/common/int-value.ts): decimal with an optional minus, or 0x, 0b
// or 0o in either case. Read, NotInt (anything else) or TooBig (past 2^64 - 1)
enum class TextInt { Read, NotInt, TooBig };
static TextInt wholeOfText(const std::string& s, WholeNumber& out) {
    size_t at = 0;
    unsigned base = 10;
    out = {};
    if (s.size() > 2 && s[0] == '0' && std::isalpha(static_cast<unsigned char>(s[1]))) {
        char c = static_cast<char>(std::tolower(static_cast<unsigned char>(s[1])));
        base = c == 'x' ? 16 : c == 'b' ? 2 : c == 'o' ? 8 : 0;
        if (!base) return TextInt::NotInt;
        out.pattern = true;
        at = 2;
    } else if (!s.empty() && s[0] == '-') {
        out.negative = true;
        at = 1;
    }
    if (at == s.size()) return TextInt::NotInt;
    bool tooBig = false;
    for (; at < s.size(); ++at) {
        int d = std::isdigit(static_cast<unsigned char>(s[at])) ? s[at] - '0'
                : std::isxdigit(static_cast<unsigned char>(s[at]))
                    ? std::tolower(static_cast<unsigned char>(s[at])) - 'a' + 10
                    : 99;
        if (d >= static_cast<int>(base)) return TextInt::NotInt;
        if (out.magnitude > (UINT64_MAX - static_cast<uint64_t>(d)) / base) tooBig = true;
        out.magnitude = out.magnitude * base + static_cast<uint64_t>(d);
    }
    if (tooBig) return TextInt::TooBig;
    if (out.negative && out.magnitude == 0) out.negative = false;
    return TextInt::Read;
}

// An int parameter's range as the message gives it, exact
static std::string intMin(const ParamSpec& p) {
    return std::to_string(p.imin);
}
static std::string intMax(const ParamSpec& p) {
    return p.uintRange ? std::to_string(p.umax) : std::to_string(p.imax);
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
    case ParamType::Int: {
        // Exact at any size: an int64, a uint64 past it, a whole double, or the digits
        // of one as text; the range compared as integers, never as doubles
        WholeNumber w;
        if (r.kind == RawParam::Kind::Int) {
            w.negative = r.i < 0;
            w.magnitude = w.negative ? 0 - static_cast<uint64_t>(r.i) : static_cast<uint64_t>(r.i);
        } else if (r.kind == RawParam::Kind::UInt) {
            w.magnitude = r.u;
        } else if (r.kind == RawParam::Kind::Number) {
            if (std::floor(r.d) != r.d || !std::isfinite(r.d)) throw typeError();
            if (std::fabs(r.d) >= 18446744073709551616.0) {
                throw InputError(engine_errors::paramRange,
                                 {{"name", p.id}, {"min", intMin(p)}, {"max", intMax(p)}});
            }
            w.negative = r.d < 0;
            w.magnitude = static_cast<uint64_t>(std::fabs(r.d));
        } else if (r.kind == RawParam::Kind::String) {
            TextInt t = wholeOfText(r.s, w);
            if (t == TextInt::NotInt) throw typeError();
            if (t == TextInt::TooBig) {
                throw InputError(engine_errors::paramRange,
                                 {{"name", p.id}, {"min", intMin(p)}, {"max", intMax(p)}});
            }
        } else {
            throw typeError();
        }
        bool ok;
        if (p.uintRange) {
            ok = !w.negative && w.magnitude >= static_cast<uint64_t>(p.imin) &&
                 w.magnitude <= p.umax;
            v.i = static_cast<int64_t>(w.magnitude);
        } else if (w.pattern && w.magnitude > static_cast<uint64_t>(INT64_MAX)) {
            // Words' "0x…" of a negative int64 is its 64-bit two's complement (intToHex, as the
            // page writes a value past 2^53): 0x8000000000000000 is -2^63
            int64_t s = static_cast<int64_t>(w.magnitude);
            ok = s >= p.imin && s <= p.imax;
            v.i = s;
            w.negative = true;
            w.magnitude = 0 - w.magnitude;
        } else {
            uint64_t limit = w.negative ? uint64_t{1} << 63 : static_cast<uint64_t>(INT64_MAX);
            ok = w.magnitude <= limit;
            int64_t s = w.negative ? static_cast<int64_t>(0 - w.magnitude)
                                   : static_cast<int64_t>(w.magnitude);
            ok = ok && s >= p.imin && s <= p.imax;
            v.i = s;
        }
        if (!ok) {
            throw InputError(engine_errors::paramRange,
                             {{"name", p.id}, {"min", intMin(p)}, {"max", intMax(p)}});
        }
        v.d = w.negative ? -static_cast<double>(w.magnitude) : static_cast<double>(w.magnitude);
        break;
    }
    case ParamType::Number: {
        double d;
        if (r.kind == RawParam::Kind::Int)
            d = static_cast<double>(r.i);
        else if (r.kind == RawParam::Kind::UInt)
            d = static_cast<double>(r.u);
        else if (r.kind == RawParam::Kind::Number)
            d = r.d;
        else
            throw typeError();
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
        if (p.canonicalJson) {
            // Its canonical text, for the key and the op alike. Text that isn't JSON, or past
            // these bounds (checked before it's all read, at every validation), is kept as it is,
            // and the op refuses it in its own words
            constexpr size_t kMaxBytes = 1u << 20;
            record::JsonValueLimits lim;
            lim.maxValues = 65536;
            try {
                if (r.s.size() <= kMaxBytes)
                    v.s = record::canonicalJson(record::parseJsonValue(r.s, lim));
            } catch (const record::JsonValueError&) {
            }
        }
        break;
    case ParamType::Encoding:
        // One of the table's (text/encodings.h): an id this build doesn't have (a newer
        // document's) is refused in words, never read as another encoding
        if (r.kind != RawParam::Kind::String) throw typeError();
        // Or one of its own choices besides the table's (Auto, Detect)
        if (!text::findEncoding(r.s) &&
            std::find(p.values.begin(), p.values.end(), r.s) == p.values.end()) {
            throw InputError(engine_errors::paramValue, {{"name", p.id}, {"value", r.s}});
        }
        v.s = r.s;
        break;
    }
    return v;
}

// A parameter's value against one of visibleWhen's (as the cache key's sameValue)
static bool sameParamValue(const ParamSpec& p, const ParamValue& v, const ParamValue& w) {
    switch (p.type) {
    case ParamType::Bool:
        return v.b == w.b;
    case ParamType::Int:
        return v.i == w.i;
    case ParamType::Number:
        return v.d == w.d;
    case ParamType::Bytes:
        return v.bytes == w.bytes;
    default:
        return v.s == w.s;
    }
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
        set.values_.push_back(it == raw.end() ? p.defaultValue : checkOne(p, it->second));
    }
    // The lengths of the parameters shown: a hidden one isn't used (AES's GCM tag, empty
    // by default, in CBC mode), as it doesn't count in the cache key
    for (size_t i = 0; i < spec.params.size(); ++i) {
        const ParamSpec& p = spec.params[i];
        if (p.type != ParamType::Bytes) continue;
        if (p.visibleParam >= 0) {
            auto on = static_cast<size_t>(p.visibleParam);
            bool shown = false;
            for (const ParamValue& w : p.visibleIn)
                shown = shown || sameParamValue(spec.params[on], set.values_[on], w);
            if (!shown) continue;
        }
        checkLength(p.id, p.constraint, set.values_[i].bytes.size());
    }
    return set;
}

const ParamValue& ParamSet::get(const std::string& id) const {
    for (size_t i = 0; i < spec_->params.size(); ++i) {
        if (spec_->params[i].id == id) return values_[i];
    }
    throw std::logic_error("no parameter " + id + " in " + spec_->id);
}

bool ParamSet::wired(const std::string& id) const {
    return std::find(wired_.begin(), wired_.end(), id) != wired_.end();
}

void ParamSet::setWired(const std::string& id) {
    if (!wired(id)) wired_.push_back(id);
}

const Rope* ParamSet::wiredList(const std::string& id) const {
    auto it = wiredLists_.find(id);
    return it == wiredLists_.end() ? nullptr : &it->second;
}

void ParamSet::setWiredList(const std::string& id, Rope list) {
    wiredLists_[id] = std::move(list);
}

size_t ParamSet::enumIndex(size_t paramIndex) const {
    const ParamSpec& p = spec_->params[paramIndex];
    for (size_t i = 0; i < p.values.size(); ++i) {
        if (p.values[i] == values_[paramIndex].s) return i;
    }
    throw std::logic_error("an enum value outside the spec: " + p.id);
}

} // namespace bineye::bitsmixer
