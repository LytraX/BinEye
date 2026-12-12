#pragma once

#include "date/date.h"

#include <array>
#include <algorithm>
#include <span>

namespace bineye::uuid {

using Bytes = std::array<uint8_t, 16>;

inline void reverseGuidFields(Bytes& bytes) {
    std::reverse(bytes.begin(), bytes.begin() + 4);
    std::reverse(bytes.begin() + 4, bytes.begin() + 6);
    std::reverse(bytes.begin() + 6, bytes.begin() + 8);
}

inline constexpr uint64_t kGregorianDayTicks = 864000000000;
inline constexpr uint64_t kUnixDayTicks = 86400000;
inline constexpr uint64_t kGregorianMax = (uint64_t{1} << 60) - 1;
inline constexpr uint64_t kUnixMax = (uint64_t{1} << 48) - 1;

inline int64_t gregorianEpoch() {
    return date::civilDay(1582, 10, 15);
}

inline int hexDigit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

inline bool readByte(std::string_view text, uint8_t& byte) {
    const auto hi = hexDigit(text[0]);
    const auto lo = hexDigit(text[1]);
    if (hi < 0 || lo < 0) return false;
    byte = static_cast<uint8_t>((hi << 4) | lo);
    return true;
}

enum class Read { ok, length, character, brace };

inline Read read(std::string_view text, Bytes& bytes) {
    if (text.ends_with("\r\n"))
        text.remove_suffix(2);
    else if (text.ends_with('\n') || text.ends_with('\r'))
        text.remove_suffix(1);
    if (text.size() >= 9) {
        std::string prefix(text.substr(0, 9));
        for (auto& c : prefix)
            if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
        if (prefix == "urn:uuid:") text.remove_prefix(9);
    }
    if (text.starts_with('{') && text.ends_with('}')) {
        text.remove_prefix(1);
        text.remove_suffix(1);
    }
    if (text.find_first_of("{}") != text.npos) return Read::brace;
    const bool dashed = text.size() == 36;
    if (!dashed && text.size() != 32) return Read::length;
    size_t pos = 0;
    for (size_t i = 0; i < bytes.size(); ++i) {
        if (dashed && (i == 4 || i == 6 || i == 8 || i == 10) && text[pos++] != '-')
            return Read::character;
        if (!readByte(text.substr(pos, 2), bytes[i])) return Read::character;
        pos += 2;
    }
    return Read::ok;
}

inline std::string format(std::span<const uint8_t> bytes, std::string_view separator = {},
                          bool uppercase = false) {
    const auto digits = uppercase ? "0123456789ABCDEF" : "0123456789abcdef";
    std::string out;
    for (size_t i = 0; i < bytes.size(); ++i) {
        if (i != 0 && (separator != "-" || i == 4 || i == 6 || i == 8 || i == 10)) out += separator;
        out += digits[bytes[i] >> 4];
        out += digits[bytes[i] & 15];
    }
    return out;
}

inline uint64_t get(std::span<const uint8_t> field) {
    uint64_t value = 0;
    for (const auto byte : field) value = (value << 8) | byte;
    return value;
}

inline void put(std::span<uint8_t> field, uint64_t value) {
    for (auto i = field.rbegin(); i != field.rend(); ++i, value >>= 8)
        *i = static_cast<uint8_t>(value);
}

inline void layout(Bytes& bytes, uint8_t version) {
    bytes[6] = static_cast<uint8_t>((bytes[6] & 15) | (version << 4));
    bytes[8] = static_cast<uint8_t>((bytes[8] & 63) | 128);
}

inline bool incrementRandom(Bytes& bytes) {
    // Carry across the v7 random field, skipping the variant and version bits.
    for (size_t i = bytes.size(); i-- > 9;)
        if (++bytes[i] != 0) return true;
    if (++bytes[8] != 0xc0) return true;
    bytes[8] = 0x80;
    if (++bytes[7] != 0) return true;
    if (bytes[6] == 0x7f) return false;
    ++bytes[6];
    return true;
}

} // namespace bineye::uuid
