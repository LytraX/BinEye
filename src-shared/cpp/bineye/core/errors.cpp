#include "errors.h"

namespace bineye {

OpError::OpError(Kind kind, ErrorId id, std::vector<ErrorValue> values)
    : kind_(kind), id_(id), values_(std::move(values)) {
    what_ = std::string(id_.engine ? "engine." : "op.") + id_.name;
    for (auto& v : values_) what_ += " " + v.name + "=" + v.value;
}

std::string OpError::key(const std::string& opId) const {
    return (id_.engine ? std::string("engine") : opId) + ".errors." + id_.name;
}

std::string OpError::value(const std::string& name) const {
    for (auto& v : values_) {
        if (v.name == name) return v.value;
    }
    return {};
}

std::string byteCount(uint64_t n) {
    return std::to_string(n);
}

} // namespace bineye
