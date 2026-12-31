#include "secrets/json_text.h"

#include <algorithm>
#include <utility>

namespace bineye::secrets::json {

namespace {

constexpr int kMostDepth = 64;

struct Reader {
    std::string_view in;
    size_t at = 0;

    void space() {
        while (at < in.size() &&
               (in[at] == ' ' || in[at] == '\n' || in[at] == '\r' || in[at] == '\t'))
            ++at;
    }
    bool take(char c) {
        space();
        if (at >= in.size() || in[at] != c) return false;
        ++at;
        return true;
    }
    bool atEnd() {
        space();
        return at == in.size();
    }

    // A text's slice with its quotes
    bool string(std::string_view& out) {
        space();
        const size_t from = at;
        if (at >= in.size() || in[at] != '"') return false;
        for (++at; at < in.size(); ++at) {
            const char c = in[at];
            if (static_cast<unsigned char>(c) < 0x20) return false;
            if (c == '\\') {
                if (++at >= in.size()) return false;
            } else if (c == '"') {
                out = in.substr(from, ++at - from);
                return true;
            }
        }
        return false;
    }

    bool scalar() {
        const size_t from = at;
        while (at < in.size() &&
               ((in[at] >= '0' && in[at] <= '9') || (in[at] >= 'a' && in[at] <= 'z') ||
                in[at] == '-' || in[at] == '+' || in[at] == '.' || in[at] == 'E'))
            ++at;
        const auto word = in.substr(from, at - from);
        if (word.empty()) return false;
        const char c = word.front();
        return (c >= '0' && c <= '9') || c == '-' || word == "true" || word == "false" ||
               word == "null";
    }

    // Goes over one value. What the outermost one holds goes into `members` or `items`
    bool value(int depth = 0,
               std::vector<std::pair<std::string_view, std::string_view>>* members = {},
               std::vector<std::string_view>* items = {}) {
        space();
        if (at >= in.size() || depth > kMostDepth) return false;
        const auto inner = [&](std::string_view& out) {
            space();
            const size_t from = at;
            if (!value(depth + 1)) return false;
            out = in.substr(from, at - from);
            return true;
        };
        std::string_view name, one;
        if (in[at] == '"') return string(one);
        if (in[at] == '{') {
            ++at;
            if (take('}')) return true;
            do {
                if (!string(name) || !take(':') || !inner(one)) return false;
                if (members) members->emplace_back(name, one);
            } while (take(','));
            return take('}');
        }
        if (in[at] == '[') {
            ++at;
            if (take(']')) return true;
            do {
                if (!inner(one)) return false;
                if (items) items->push_back(one);
            } while (take(','));
            return take(']');
        }
        return scalar();
    }

    bool startsWith(char c) {
        space();
        return at < in.size() && in[at] == c;
    }
};

int hexDigit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

// The four digits at `at`, or -1
int unit(std::string_view in, size_t at) {
    if (at + 4 > in.size()) return -1;
    int code = 0;
    for (size_t i = 0; i < 4; ++i) {
        const int digit = hexDigit(in[at + i]);
        if (digit < 0) return -1;
        code = code * 16 + digit;
    }
    return code;
}

void putUtf8(SecretBytes& out, uint32_t c) {
    const auto put = [&](uint32_t byte) { out.push_back(static_cast<char>(byte)); };
    if (c < 0x80) return put(c);
    if (c < 0x800) {
        put(0xC0 | c >> 6);
    } else {
        if (c < 0x10000) {
            put(0xE0 | c >> 12);
        } else {
            put(0xF0 | c >> 18);
            put(0x80 | (c >> 12 & 63));
        }
        put(0x80 | (c >> 6 & 63));
    }
    put(0x80 | (c & 63));
}

} // namespace

std::optional<std::vector<Member>> members(std::string_view object) {
    Reader reader{object};
    std::vector<std::pair<std::string_view, std::string_view>> read;
    if (!reader.startsWith('{') || !reader.value(0, &read) || !reader.atEnd()) return std::nullopt;
    std::vector<Member> found;
    for (const auto& [quoted, value] : read) {
        const auto name = text(quoted);
        if (!name || !get(found, view(*name)).empty()) return std::nullopt;
        found.push_back({std::string(view(*name)), value});
    }
    return found;
}

std::optional<std::vector<std::string_view>> items(std::string_view array) {
    Reader reader{array};
    std::vector<std::string_view> found;
    if (!reader.startsWith('[') || !reader.value(0, nullptr, &found) || !reader.atEnd())
        return std::nullopt;
    return found;
}

std::optional<SecretBytes> text(std::string_view value) {
    if (value.size() < 2 || value.front() != '"' || value.back() != '"') return std::nullopt;
    const auto in = value.substr(1, value.size() - 2);
    SecretBytes out;
    out.reserve(in.size());
    for (size_t i = 0; i < in.size(); ++i) {
        if (in[i] != '\\') {
            out.push_back(in[i]);
            continue;
        }
        if (++i >= in.size()) return std::nullopt;
        static constexpr std::string_view kShort = "\"\\/bfnrt", kMeant = "\"\\/\b\f\n\r\t";
        if (const auto at = kShort.find(in[i]); at != std::string_view::npos) {
            out.push_back(kMeant[at]);
            continue;
        }
        if (in[i] != 'u') return std::nullopt;
        int code = unit(in, i + 1);
        i += 4;
        if (code < 0 || (code >= 0xDC00 && code < 0xE000)) return std::nullopt;
        if (code >= 0xD800 && code < 0xDC00) {
            const int low =
                in.substr(std::min(i + 1, in.size()), 2) == "\\u" ? unit(in, i + 3) : -1;
            if (low < 0xDC00 || low >= 0xE000) return std::nullopt;
            code = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00);
            i += 6;
        }
        putUtf8(out, static_cast<uint32_t>(code));
    }
    return out;
}

std::optional<uint64_t> number(std::string_view value) {
    // As far as a double, which other readers have, counts whole numbers
    if (value.empty() || value.size() > 15) return std::nullopt;
    if (value.size() > 1 && value.front() == '0') return std::nullopt;
    uint64_t found = 0;
    for (const char c : value) {
        if (c < '0' || c > '9') return std::nullopt;
        found = found * 10 + static_cast<uint64_t>(c - '0');
    }
    return found;
}

std::string_view get(const std::vector<Member>& members, std::string_view name) {
    for (const auto& member : members)
        if (member.name == name) return member.value;
    return {};
}

std::string getText(const std::vector<Member>& members, std::string_view name) {
    const auto read = text(get(members, name));
    return read ? std::string(view(*read)) : std::string();
}

} // namespace bineye::secrets::json
