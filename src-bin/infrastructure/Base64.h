#pragma once
// Bytes in a binding's JSON, either way
#include <array>
#include <string>
#include <string_view>

namespace Base64 {

// Standard base64 (padding required, no line breaks); false for invalid input
inline bool decode(std::string_view base64, std::string& out) {
    // Value of each character, -1 for characters outside the alphabet
    static const auto table = [] {
        std::array<int, 256> t{};
        t.fill(-1);
        const char* alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        for (int i = 0; i < 64; ++i) {
            t[static_cast<unsigned char>(alphabet[i])] = i;
        }
        return t;
    }();

    out.clear();
    const size_t length = base64.size();
    if (length % 4 != 0) {
        return false;
    }
    out.reserve(length / 4 * 3);

    for (size_t i = 0; i < length; i += 4) {
        const bool last = i + 4 == length;
        int values[4];
        int padding = 0;
        for (size_t j = 0; j < 4; ++j) {
            const char c = base64[i + j];
            if (c == '=') {
                // Padding only at the end of the last quad: "xx==" or "xxx="
                if (!last || j < 2) {
                    return false;
                }
                values[j] = 0;
                ++padding;
            } else {
                if (padding > 0) {
                    return false;
                }
                values[j] = table[static_cast<unsigned char>(c)];
                if (values[j] < 0) {
                    return false;
                }
            }
        }

        const unsigned int triple = (values[0] << 18) | (values[1] << 12) | (values[2] << 6) | values[3];
        out.push_back(static_cast<char>((triple >> 16) & 0xFF));
        if (padding < 2) {
            out.push_back(static_cast<char>((triple >> 8) & 0xFF));
        }
        if (padding < 1) {
            out.push_back(static_cast<char>(triple & 0xFF));
        }
    }

    return true;
}

inline std::string encode(std::string_view bytes) {
    static const char* alphabet =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    out.reserve((bytes.size() + 2) / 3 * 4);
    for (size_t i = 0; i < bytes.size(); i += 3) {
        const size_t left = bytes.size() - i;
        const auto at = [&](size_t k) {
            return k < left ? static_cast<unsigned int>(static_cast<unsigned char>(bytes[i + k]))
                            : 0u;
        };
        const unsigned int triple = (at(0) << 16) | (at(1) << 8) | at(2);
        out.push_back(alphabet[triple >> 18]);
        out.push_back(alphabet[(triple >> 12) & 63]);
        out.push_back(left > 1 ? alphabet[(triple >> 6) & 63] : '=');
        out.push_back(left > 2 ? alphabet[triple & 63] : '=');
    }
    return out;
}

} // namespace Base64
