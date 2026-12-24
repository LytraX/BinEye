#pragma once
// A character in a message: quoted when it can be seen, else by its name or its code point.
#include "text/unicode.h"

#include <cstdint>
#include <cstdio>
#include <string>

namespace bineye::text {

inline std::string charName(uint32_t cp) {
    if (cp == ' ') return "a space";
    if (cp == '\t') return "a tab";
    if (cp == '\n' || cp == '\r') return "a line break";
    if (cp == 0xA0) return "a no-break space";
    // The controls, the spaces and the marks that only direct or join what is beside them
    const bool unseen = cp < 0x20 || (cp >= 0x7F && cp < 0xA0) || cp == 0xAD ||
                        unicode::whiteSpace(cp) || (cp >= 0x200B && cp <= 0x200F) ||
                        (cp >= 0x202A && cp <= 0x202E) || (cp >= 0x2060 && cp <= 0x206F) ||
                        cp == 0xFEFF;
    if (unseen) {
        char s[16];
        std::snprintf(s, sizeof s, "U+%04X", static_cast<unsigned>(cp));
        return s;
    }
    std::string s = "\"";
    unicode::append(s, cp);
    return s + '"';
}

// A byte where a character of UTF-8 should be
inline std::string byteName(uint8_t b) {
    char s[24];
    std::snprintf(s, sizeof s, "the byte 0x%02X", static_cast<unsigned>(b));
    return s;
}

} // namespace bineye::text
