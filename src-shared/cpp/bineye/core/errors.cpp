#include "errors.h"

namespace bineye {

OpError::OpError(Kind kind, ErrorId id, std::vector<ErrorValue> values)
    : kind_(kind), id_(id), values_(cappedErrorValues(std::move(values))) {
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

namespace {

// The length of the character at `s[i]`: a well-formed UTF-8 sequence's bytes (Unicode's table
// 3-7: no overlong form, no surrogate, nothing past U+10FFFF), or 1 for a byte that starts none
size_t utf8CharBytes(std::string_view s, size_t i) {
    const auto b = [&](size_t k) { return static_cast<unsigned char>(s[i + k]); };
    const unsigned char c = b(0);
    if (c < 0x80) return 1;
    size_t n;
    unsigned char lo = 0x80, hi = 0xBF;
    if (c >= 0xC2 && c <= 0xDF) {
        n = 2;
    } else if (c >= 0xE0 && c <= 0xEF) {
        n = 3;
        if (c == 0xE0) lo = 0xA0;
        if (c == 0xED) hi = 0x9F;
    } else if (c >= 0xF0 && c <= 0xF4) {
        n = 4;
        if (c == 0xF0) lo = 0x90;
        if (c == 0xF4) hi = 0x8F;
    } else {
        return 1;
    }
    if (s.size() - i < n || b(1) < lo || b(1) > hi) return 1;
    for (size_t k = 2; k < n; ++k) {
        if ((b(k) & 0xC0) != 0x80) return 1;
    }
    return n;
}

} // namespace

uint64_t utf8Chars(std::string_view s) {
    uint64_t n = 0;
    for (size_t i = 0; i < s.size(); i += utf8CharBytes(s, i)) ++n;
    return n;
}

size_t utf8Prefix(std::string_view s, size_t chars) {
    size_t i = 0;
    for (; i < s.size() && chars; --chars) i += utf8CharBytes(s, i);
    return i;
}

namespace {

// Whether `rest` is the words a capped value ends with: "…(N characters)", N grouped by thousands
bool cappedTail(std::string_view rest) {
    const std::string_view head = "\xE2\x80\xA6(", tail = " characters)";
    if (rest.size() <= head.size() + tail.size() || rest.substr(0, head.size()) != head ||
        rest.substr(rest.size() - tail.size()) != tail)
        return false;
    const std::string_view n = rest.substr(head.size(), rest.size() - head.size() - tail.size());
    if (n.front() == '0' || n.size() % 4 == 0) return false;
    for (size_t i = 0; i < n.size(); ++i) {
        const bool comma = (n.size() - i) % 4 == 0;
        if (comma ? n[i] != ',' : n[i] < '0' || n[i] > '9') return false;
    }
    return true;
}

} // namespace

std::string cappedErrorValue(std::string_view value, uint64_t length) {
    // No more bytes than characters: a short value is whole without counting
    if (!length && value.size() <= kErrorValueChars) return std::string(value);
    // Already capped: its start and its words, as they are
    if (!length) {
        const size_t start = utf8Prefix(value, kErrorValueChars);
        if (cappedTail(value.substr(start))) return std::string(value);
    }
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

std::vector<ErrorValue> cappedErrorValues(std::vector<ErrorValue> values) {
    for (auto& v : values) {
        if (v.length || v.value.size() > kErrorValueChars)
            v.value = cappedErrorValue(v.value, v.length);
        v.length = 0;
    }
    return values;
}

std::string byteCount(uint64_t n) {
    return std::to_string(n);
}

} // namespace bineye
