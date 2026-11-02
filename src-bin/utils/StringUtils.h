#pragma once

#include <string>
#include <regex>
#include <vector>
#include <sstream>

namespace StringUtils {
    /**
     * Escapes a string for injection into a single-quoted JavaScript string literal.
     * Beyond the backslash and the quote, this escapes every C0 control character:
     * a raw newline in the value (a multi-line CLI error, a file path with an odd
     * character) would break the literal and the whole statement around it, so the
     * caller's data - e.g. an error to show - would never arrive. U+2028 / U+2029
     * (UTF-8 E2 80 A8 / E2 80 A9) are line terminators for the JS parser too and
     * get the same treatment.
     */
    inline std::string escapeForJs(const std::string& str) {
        static const char* const hexDigits = "0123456789abcdef";

        std::string result;
        result.reserve(str.size());

        for (size_t i = 0; i < str.size(); ++i) {
            unsigned char c = static_cast<unsigned char>(str[i]);

            // U+2028 / U+2029: line terminators in JS source, so they end a string
            // literal like \n does. Valid UTF-8 elsewhere is copied through untouched.
            if (c == 0xE2 && i + 2 < str.size() &&
                static_cast<unsigned char>(str[i + 1]) == 0x80) {
                unsigned char third = static_cast<unsigned char>(str[i + 2]);
                if (third == 0xA8) {
                    result += "\\u2028";
                    i += 2;
                    continue;
                }
                if (third == 0xA9) {
                    result += "\\u2029";
                    i += 2;
                    continue;
                }
            }

            if (c == '\\') {
                result += "\\\\";
            } else if (c == '\'') {
                result += "\\'";
            } else if (c == '\b') {
                result += "\\b";
            } else if (c == '\f') {
                result += "\\f";
            } else if (c == '\n') {
                result += "\\n";
            } else if (c == '\r') {
                result += "\\r";
            } else if (c == '\t') {
                result += "\\t";
            } else if (c < 0x20) {
                result += "\\x";
                result += hexDigits[c >> 4];
                result += hexDigits[c & 0xF];
            } else {
                result += static_cast<char>(c);
            }
        }

        return result;
    }

    inline std::string join(const std::vector<std::string>& strings, const std::string& delimiter) {
        if (strings.empty()) return "";

        std::ostringstream oss;
        oss << strings[0];
        for (size_t i = 1; i < strings.size(); ++i) {
            oss << delimiter << strings[i];
        }
        return oss.str();
    }
}
