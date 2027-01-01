#pragma once
// JSON read and written as text, for what has secrets in it: json-c keeps copies of every text, in
// buffers that nobody wipes. A value is the slice of the text it stands in, so that one nobody here
// knows is written again as it was read. C++17
#include "crypto.h"

#include <algorithm>
#include <cstdint>
#include <initializer_list>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::secrets::json {

struct Member {
    std::string name;
    std::string_view value;
};

/// An object's members in their order; nothing for a text that isn't one object, or that has one
/// name twice
std::optional<std::vector<Member>> members(std::string_view object);
std::optional<std::vector<std::string_view>> items(std::string_view array);
/// A text; nothing for another value, or a lone surrogate, which no UTF-8 has
std::optional<SecretBytes> text(std::string_view value);
/// A whole number, 0 or more, as this program writes them
std::optional<uint64_t> number(std::string_view value);

/// The value of the member of that name; empty when it isn't there
std::string_view get(const std::vector<Member>& members, std::string_view name);
/// Its text, "" when it's no text
std::string getText(const std::vector<Member>& members, std::string_view name);

/// `text` in quotes, into any container of chars
template <typename To>
void putText(To& to, std::string_view text) {
    static const char* const hex = "0123456789abcdef";
    to.push_back('"');
    for (const char c : text) {
        const auto byte = static_cast<unsigned char>(c);
        if (c == '"' || c == '\\') {
            to.push_back('\\');
            to.push_back(c);
        } else if (byte < 0x20) {
            for (const char part : {'\\', 'u', '0', '0', hex[byte >> 4], hex[byte & 15]})
                to.push_back(part);
        } else {
            to.push_back(c);
        }
    }
    to.push_back('"');
}

/// The members whose names aren't in `known`, as text to write behind others: `, "name": value` for
/// each
template <typename To>
To restOf(const std::vector<Member>& members, std::initializer_list<std::string_view> known) {
    To rest;
    const auto put = [&](std::string_view text) {
        rest.insert(rest.end(), text.begin(), text.end());
    };
    for (const auto& [name, value] : members) {
        if (std::find(known.begin(), known.end(), name) != known.end()) continue;
        put(", ");
        putText(rest, name);
        put(": ");
        put(value);
    }
    return rest;
}

} // namespace bineye::secrets::json
