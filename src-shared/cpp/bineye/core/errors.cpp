#include "errors.h"

namespace bineye {

OpError::OpError(Kind kind, ErrorId id, std::vector<ErrorValue> values)
    : kind_(kind), id_(id), values_(std::move(values)) {
    for (auto& v : values_) {
        if (v.length || v.value.size() > kErrorValueChars)
            v.value = cappedErrorValue(v.value, v.length);
        v.length = 0;
    }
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

uint64_t utf8Chars(std::string_view s) {
    uint64_t n = 0;
    for (const unsigned char c : s) n += (c & 0xC0) != 0x80;
    return n;
}

size_t utf8Prefix(std::string_view s, size_t chars) {
    for (size_t i = 0; i < s.size(); ++i) {
        if ((static_cast<unsigned char>(s[i]) & 0xC0) != 0x80 && chars-- == 0) return i;
    }
    return s.size();
}

std::string cappedErrorValue(std::string_view value, uint64_t length) {
    // No more bytes than characters: a short value is whole without counting
    if (!length && value.size() <= kErrorValueChars) return std::string(value);
    const uint64_t chars = length ? length : utf8Chars(value);
    if (chars <= kErrorValueChars) return std::string(value);
    std::string out(value.substr(0, utf8Prefix(value, kErrorValueChars)));
    // The length grouped by thousands, as the texts write a count
    const std::string digits = std::to_string(chars);
    std::string grouped;
    for (size_t i = 0; i < digits.size(); ++i) {
        if (i && (digits.size() - i) % 3 == 0) grouped += ',';
        grouped += digits[i];
    }
    out += "\xE2\x80\xA6(" + grouped + " characters)";
    return out;
}

std::string byteCount(uint64_t n) {
    return std::to_string(n);
}

} // namespace bineye
