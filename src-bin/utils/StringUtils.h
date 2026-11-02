#pragma once

#include <string>

#ifdef _WIN32
#include <windows.h>
#endif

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

#ifdef _WIN32
    // Windows-only conversions between the app's UTF-8 strings and the wide Win32 APIs. The
    // narrow APIs read strings in the machine's ANSI code page: characters outside it (CJK on a
    // Greek machine) come out as '?', which mangles paths and URLs (task 68, M3/M4). Keep the
    // strings UTF-8 in the app and cross to UTF-16 here, at the API boundary.
    inline std::wstring utf8ToWide(const std::string& text) {
        if (text.empty()) {
            return std::wstring();
        }
        const int size = MultiByteToWideChar(CP_UTF8, 0, text.c_str(), static_cast<int>(text.size()),
                                             nullptr, 0);
        std::wstring result(static_cast<size_t>(size), L'\0');
        MultiByteToWideChar(CP_UTF8, 0, text.c_str(), static_cast<int>(text.size()), &result[0], size);
        return result;
    }

    inline std::string wideToUtf8(const std::wstring& text) {
        if (text.empty()) {
            return std::string();
        }
        const int size = WideCharToMultiByte(CP_UTF8, 0, text.c_str(), static_cast<int>(text.size()),
                                             nullptr, 0, nullptr, nullptr);
        std::string result(static_cast<size_t>(size), '\0');
        WideCharToMultiByte(CP_UTF8, 0, text.c_str(), static_cast<int>(text.size()), &result[0], size,
                            nullptr, nullptr);
        return result;
    }
#endif
}
