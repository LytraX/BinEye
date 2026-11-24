// The conversions' shared pieces (task 130; convert.h): YAML's and TOML's quoting rules, JSON's
// number grammar, a value's path for a refusal.
#include "convert_internal.h"
#include "scalar_text.h"

#include <algorithm>
#include <cstring>

namespace bineye::record {

namespace convert {

uint32_t decodeAt(std::string_view s, size_t i, size_t& n) {
    auto b = static_cast<unsigned char>(s[i]);
    n = 1;
    if (b < 0x80) return b;
    size_t len = b >= 0xF0 && b < 0xF5 ? 4 : b >= 0xE0 ? 3 : b >= 0xC2 && b < 0xE0 ? 2 : 0;
    if (len == 0 || i + len > s.size()) return 0xFFFD;
    uint32_t cp = b & (len == 2 ? 0x1F : len == 3 ? 0x0F : 0x07);
    for (size_t k = 1; k < len; ++k) {
        auto c = static_cast<unsigned char>(s[i + k]);
        if ((c & 0xC0) != 0x80) return 0xFFFD;
        cp = (cp << 6) | (c & 0x3F);
    }
    // Overlong forms, surrogates, past U+10FFFF
    if ((len == 3 && cp < 0x800) || (len == 4 && (cp < 0x10000 || cp > 0x10FFFF)) ||
        (cp >= 0xD800 && cp <= 0xDFFF)) {
        return 0xFFFD;
    }
    n = len;
    return cp;
}

std::string segment(const Reader& r, const Item& parent, uint64_t k) {
    if (parent.kind == Kind::Object) {
        Item c = r.child(parent, k);
        return normalizedName(c.complexKey() ? std::string() : r.key(c));
    }
    return "[" + std::to_string(k) + "]";
}

const char* memberRefusal(const Item& m) {
    if (m.complexKey()) return "complexKey";
    if (m.flags & kDupShadowed) return "dupName";
    if (m.flags & kKeyLoneSurrogate) return "loneSurrogate";
    return nullptr;
}

const char* valueRefusal(const Item& v) {
    return v.kind == Kind::String && (v.flags & kLoneSurrogate) ? "loneSurrogate" : nullptr;
}

std::string refusedText(const Reader& r, const Item& it, bool key) {
    uint64_t length = key ? it.keyLength : it.length;
    std::string raw = r.bytes(key ? it.keyOffset() : it.offset, std::min<uint64_t>(length, 40));
    // Not a character cut at the 40th byte
    if (length > 40 && !raw.empty()) {
        size_t j = raw.size() - 1;
        while (j > 0 && (static_cast<unsigned char>(raw[j]) & 0xC0) == 0x80) --j;
        auto lead = static_cast<unsigned char>(raw[j]);
        size_t need = lead >= 0xF0 ? 4 : lead >= 0xE0 ? 3 : lead >= 0xC0 ? 2 : 1;
        if (j + need > raw.size()) raw.resize(j);
    }
    return raw;
}

int nonFiniteSign(std::string_view raw) {
    for (size_t i = 0; i + 2 < raw.size(); ++i) {
        if ((raw[i] | 0x20) == 'n' && (raw[i + 1] | 0x20) == 'a' && (raw[i + 2] | 0x20) == 'n')
            return 0;
    }
    return !raw.empty() && raw[0] == '-' ? -1 : 1;
}

namespace {

bool isDigit(char c) {
    return c >= '0' && c <= '9';
}

// What YAML 1.2 doesn't print, so a scalar holding it is double-quoted with an escape (5.1: C0
// controls but tab and line feed, DEL, C1 controls, U+FEFF, U+FFFE, U+FFFF); and U+2028, U+2029,
// which YAML 1.1 reads as line breaks
bool yamlEscaped(uint32_t cp) {
    return (cp < 0x20 && cp != '\t' && cp != '\n') || (cp >= 0x7F && cp <= 0x9F) || cp == 0xFEFF ||
           cp == 0xFFFE || cp == 0xFFFF || cp == 0x2028 || cp == 0x2029;
}

bool oneOf(std::string_view s, std::initializer_list<const char*> words) {
    for (const char* w : words) {
        if (s == w) return true;
    }
    return false;
}

void hex4(std::string& out, uint32_t cp) {
    static const char* hex = "0123456789ABCDEF";
    out += "\\u";
    for (int sh = 12; sh >= 0; sh -= 4) out += hex[(cp >> sh) & 15];
}

} // namespace

bool yaml11Typed(std::string_view s) {
    // 1.1's bools (yaml.org/type/bool.html), its merge and value keys
    if (oneOf(s, {"y", "Y", "yes", "Yes", "YES", "n", "N", "no", "No", "NO", "on", "On", "ON",
                  "off", "Off", "OFF", "<<", "="})) {
        return true;
    }
    // 1.1's numbers (int.html, float.html): binary, octal with a leading 0, underscores, base 60,
    // `1.` and `.5`; any text that starts like a number (after a sign) and holds only a number's
    // characters
    std::string_view u = s;
    if (!u.empty() && (u[0] == '-' || u[0] == '+')) u.remove_prefix(1);
    if (!u.empty() && (isDigit(u[0]) || (u[0] == '.' && u.size() > 1 && isDigit(u[1])))) {
        bool numeric = true;
        for (char c : u) {
            if (c == 0 || !std::strchr("0123456789abcdefABCDEFxXoObB_.:+-", c)) {
                numeric = false;
                break;
            }
        }
        if (numeric) return true;
    }
    // A timestamp (timestamp.html): it starts with a date, yyyy-m-d
    if (s.size() >= 8 && isDigit(s[0]) && isDigit(s[1]) && isDigit(s[2]) && isDigit(s[3]) &&
        s[4] == '-' && isDigit(s[5])) {
        size_t i = 6;
        if (isDigit(s[i])) ++i;
        if (i < s.size() && s[i] == '-' && i + 1 < s.size() && isDigit(s[i + 1])) return true;
    }
    return false;
}

bool yamlPlain(std::string_view s) {
    if (s.empty()) return false;
    for (size_t i = 0; i < s.size();) {
        size_t n;
        uint32_t cp = decodeAt(s, i, n);
        // No line break, tab or control in a plain scalar written here; and nothing that isn't
        // UTF-8
        if (cp < 0x20 || yamlEscaped(cp) || (cp == 0xFFFD && n == 1)) return false;
        i += n;
    }
    if (s.front() == ' ' || s.back() == ' ') return false;
    // An indicator first (6.1.2, 7.3.3: `-`, `?` and `:` too, though a plain scalar may start with
    // them before a character that isn't a space: quoted here, as YAML 1.1's readers differ)
    if (std::strchr("-?:,[]{}#&*!|>'\"%@`", s.front())) return false;
    // `: ` starts a value, ` #` a comment; a `:` at the end is a mapping's
    if (s.find(": ") != std::string_view::npos || s.find(" #") != std::string_view::npos ||
        s.back() == ':') {
        return false;
    }
    // A document's end marker (`---` starts with an indicator already)
    if (s.substr(0, 3) == "...") return false;
    if (yaml::resolve(s) != yaml::Plain::String) return false;
    return !yaml11Typed(s);
}

std::string yamlQuoted(std::string_view s) {
    std::string out;
    out.reserve(s.size() + 2);
    out += '"';
    for (size_t i = 0; i < s.size();) {
        size_t n;
        uint32_t cp = decodeAt(s, i, n);
        switch (cp) {
        case '"':
            out += "\\\"";
            break;
        case '\\':
            out += "\\\\";
            break;
        case '\n':
            out += "\\n";
            break;
        case '\t':
            out += "\\t";
            break;
        case '\r':
            out += "\\r";
            break;
        case '\b':
            out += "\\b";
            break;
        case '\f':
            out += "\\f";
            break;
        case 0:
            out += "\\0";
            break;
        default:
            if (yamlEscaped(cp)) {
                hex4(out, cp);
            } else if (cp == 0xFFFD && n == 1) {
                out += "\xEF\xBF\xBD"; // a byte that isn't UTF-8
            } else {
                out.append(s.substr(i, n));
            }
        }
        i += n;
    }
    out += '"';
    return out;
}

std::string tomlKey(std::string_view key) {
    bool bare = !key.empty();
    for (char c : key) {
        if (!(isDigit(c) || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_' ||
              c == '-')) {
            bare = false;
            break;
        }
    }
    return bare ? std::string(key) : tomlBasic(key);
}

namespace {

// A TOML basic string's escapes (TOML 1.0, "String"): what must be escaped is the quote, the
// backslash and the controls but tab (U+0000 to U+0008, U+000A to U+001F, U+007F). `multiline`:
// a line feed stays a line feed, and a quote is escaped where it would end the string
void tomlEscaped(std::string& out, std::string_view s, bool multiline) {
    for (size_t i = 0; i < s.size();) {
        size_t n;
        uint32_t cp = decodeAt(s, i, n);
        switch (cp) {
        case '"':
            // In """...""", a quote before another quote or at the end is escaped, so no three
            // quotes come together and the last one isn't the closing's
            if (!multiline || i + 1 == s.size() || s[i + 1] == '"')
                out += "\\\"";
            else
                out += '"';
            break;
        case '\\':
            out += "\\\\";
            break;
        case '\b':
            out += "\\b";
            break;
        case '\t':
            out += "\\t";
            break;
        case '\n':
            out += multiline ? "\n" : "\\n";
            break;
        case '\f':
            out += "\\f";
            break;
        case '\r':
            out += "\\r";
            break;
        default:
            if (cp < 0x20 || cp == 0x7F) {
                hex4(out, cp);
            } else if (cp == 0xFFFD && n == 1) {
                out += "\xEF\xBF\xBD";
            } else {
                out.append(s.substr(i, n));
            }
        }
        i += n;
    }
}

} // namespace

std::string tomlBasic(std::string_view s) {
    std::string out = "\"";
    tomlEscaped(out, s, false);
    out += '"';
    return out;
}

std::string tomlMultiline(std::string_view s) {
    // A line break right after the opening quotes is trimmed by the reader
    std::string out = "\"\"\"\n";
    tomlEscaped(out, s, true);
    out += "\"\"\"";
    return out;
}

bool isJsonNumber(std::string_view s) {
    size_t i = 0;
    if (i < s.size() && s[i] == '-') ++i;
    if (i == s.size()) return false;
    if (s[i] == '0') {
        ++i;
    } else if (s[i] >= '1' && s[i] <= '9') {
        while (i < s.size() && isDigit(s[i])) ++i;
    } else {
        return false;
    }
    if (i < s.size() && s[i] == '.') {
        ++i;
        size_t f = i;
        while (i < s.size() && isDigit(s[i])) ++i;
        if (i == f) return false;
    }
    if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
        ++i;
        if (i < s.size() && (s[i] == '+' || s[i] == '-')) ++i;
        size_t e = i;
        while (i < s.size() && isDigit(s[i])) ++i;
        if (i == e) return false;
    }
    return i == s.size();
}

} // namespace convert

std::vector<std::string> splitNames(std::string_view list) {
    std::vector<std::string> out;
    size_t i = 0;
    while (i <= list.size()) {
        size_t comma = list.find(',', i);
        if (comma == std::string_view::npos) comma = list.size();
        std::string_view n = list.substr(i, comma - i);
        while (!n.empty() && std::strchr(" \t\r\n", n.front())) n.remove_prefix(1);
        while (!n.empty() && std::strchr(" \t\r\n", n.back())) n.remove_suffix(1);
        if (!n.empty()) out.emplace_back(n);
        i = comma + 1;
    }
    return out;
}

} // namespace bineye::record
