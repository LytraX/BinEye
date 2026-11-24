#include "scalar_text.h"

#include "record.h"

#include <algorithm>
#include <vector>

namespace bineye::record {

void appendUtf8(std::string& out, uint32_t cp) {
    if ((cp >= 0xD800 && cp <= 0xDFFF) || cp > 0x10FFFF) cp = 0xFFFD;
    if (cp < 0x80) {
        out += static_cast<char>(cp);
    } else if (cp < 0x800) {
        out += static_cast<char>(0xC0 | (cp >> 6));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
        out += static_cast<char>(0xE0 | (cp >> 12));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
        out += static_cast<char>(0xF0 | (cp >> 18));
        out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    }
}

namespace {

int digitValue(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

// `n` hex digits at s[i]; -1 when they aren't
int64_t hexAt(std::string_view s, size_t i, size_t n) {
    if (i + n > s.size()) return -1;
    int64_t v = 0;
    for (size_t k = 0; k < n; ++k) {
        int d = digitValue(s[i + k]);
        if (d < 0 || d > 15) return -1;
        v = v * 16 + d;
    }
    return v;
}

bool isWhite(char c) {
    return c == ' ' || c == '\t';
}
bool isBreak(char c) {
    return c == '\n' || c == '\r';
}

// Past one line break at s[i] (\r\n, \n or \r)
size_t pastBreak(std::string_view s, size_t i) {
    if (s[i] == '\r' && i + 1 < s.size() && s[i + 1] == '\n') return i + 2;
    return i + 1;
}

} // namespace

std::string toDecimal(std::string_view digits, int base) {
    // 32-bit limbs, little-endian
    std::vector<uint32_t> n;
    for (char c : digits) {
        int d = digitValue(c);
        if (d < 0 || d >= base) continue;
        uint64_t carry = static_cast<uint64_t>(d);
        for (auto& l : n) {
            uint64_t v = uint64_t{l} * static_cast<uint64_t>(base) + carry;
            l = static_cast<uint32_t>(v);
            carry = v >> 32;
        }
        if (carry) n.push_back(static_cast<uint32_t>(carry));
    }
    std::string out;
    while (!n.empty()) {
        uint64_t rem = 0;
        for (size_t i = n.size(); i-- > 0;) {
            uint64_t cur = (rem << 32) | n[i];
            n[i] = static_cast<uint32_t>(cur / 10);
            rem = cur % 10;
        }
        out += static_cast<char>('0' + rem);
        while (!n.empty() && n.back() == 0) n.pop_back();
    }
    if (out.empty()) out = "0";
    std::reverse(out.begin(), out.end());
    return out;
}

// ---- YAML
// -----------------------------------------------------------------------------------------

namespace yaml {

namespace {

// A flow scalar's content (plain, or between its quotes) folded (7.3, 7.4): a line break between
// two lines is a space, each empty line a line feed; the white space around a break is dropped,
// but not white space an escape wrote. Single-quoted: '' is '. Double-quoted: the escapes
void appendEscape(std::string& out, std::string_view s, size_t& i) {
    // s[i] is the backslash, s[i + 1] the escape
    char e = s[i + 1];
    i += 2;
    switch (e) {
    case '0':
        out += '\0';
        return;
    case 'a':
        out += '\a';
        return;
    case 'b':
        out += '\b';
        return;
    case 't':
    case '\t':
        out += '\t';
        return;
    case 'n':
        out += '\n';
        return;
    case 'v':
        out += '\v';
        return;
    case 'f':
        out += '\f';
        return;
    case 'r':
        out += '\r';
        return;
    case 'e':
        out += '\x1B';
        return;
    case ' ':
        out += ' ';
        return;
    case 'N':
        appendUtf8(out, 0x85);
        return;
    case '_':
        appendUtf8(out, 0xA0);
        return;
    case 'L':
        appendUtf8(out, 0x2028);
        return;
    case 'P':
        appendUtf8(out, 0x2029);
        return;
    case 'x':
    case 'u':
    case 'U': {
        size_t n = e == 'x' ? 2 : e == 'u' ? 4 : 8;
        int64_t v = hexAt(s, i, n);
        if (v < 0) {
            // Only bytes cut short have one (the parser checked the rest): they end there
            out += "\xEF\xBF\xBD";
            i = s.size();
            return;
        }
        i += n;
        uint32_t cp = static_cast<uint32_t>(v);
        if (e == 'u' && cp >= 0xD800 && cp <= 0xDBFF && i + 6 <= s.size() && s[i] == '\\' &&
            s[i + 1] == 'u') {
            int64_t lo = hexAt(s, i + 2, 4);
            if (lo >= 0xDC00 && lo <= 0xDFFF) {
                cp = 0x10000 + ((cp - 0xD800) << 10) + (static_cast<uint32_t>(lo) - 0xDC00);
                i += 6;
            }
        }
        appendUtf8(out, cp);
        return;
    }
    default: // " / \ and anything else the parser took
        out += e;
        return;
    }
}

std::string flowText(std::string_view s, bool singleQuoted, bool doubleQuoted) {
    std::string out;
    out.reserve(s.size());
    size_t keep = 0; // the output past which only raw white space was written
    size_t i = 0;
    while (i < s.size()) {
        char c = s[i];
        if (isBreak(c)) {
            out.resize(keep);
            size_t breaks = 0;
            for (;;) {
                i = pastBreak(s, i);
                ++breaks;
                while (i < s.size() && isWhite(s[i])) ++i;
                if (i < s.size() && isBreak(s[i])) continue;
                break;
            }
            if (breaks == 1)
                out += ' ';
            else
                out.append(breaks - 1, '\n');
            keep = out.size();
            continue;
        }
        if (doubleQuoted && c == '\\' && i + 1 < s.size()) {
            if (isBreak(s[i + 1])) {
                // An escaped line break: nothing, and the next line's leading white space goes;
                // the empty lines after it are line feeds
                i = pastBreak(s, i + 1);
                for (;;) {
                    while (i < s.size() && isWhite(s[i])) ++i;
                    if (i < s.size() && isBreak(s[i])) {
                        out += '\n';
                        i = pastBreak(s, i);
                        continue;
                    }
                    break;
                }
                keep = out.size();
                continue;
            }
            appendEscape(out, s, i);
            keep = out.size();
            continue;
        }
        if (singleQuoted && c == '\'' && i + 1 < s.size() && s[i + 1] == '\'') {
            out += '\'';
            i += 2;
            keep = out.size();
            continue;
        }
        out += c;
        if (!isWhite(c)) keep = out.size();
        ++i;
    }
    return out;
}

// A block scalar (8.1): `raw` from its indicator. The header's chomping indicator; its lines past
// the header, each with `indent` spaces taken off
std::string blockText(std::string_view raw, bool folded, uint32_t indent) {
    char chomp = 'c'; // clip
    size_t i = 1;
    for (int k = 0; k < 2 && i < raw.size(); ++k, ++i) {
        if (raw[i] == '-')
            chomp = 's';
        else if (raw[i] == '+')
            chomp = 'k';
        else if (!(raw[i] >= '1' && raw[i] <= '9'))
            break;
    }
    // Past the header's line (its comment too)
    while (i < raw.size() && !isBreak(raw[i])) ++i;
    if (i < raw.size()) i = pastBreak(raw, i);

    // Each line, to its break or the input's end (which ends a line as a break does, 8.1.1.2)
    struct Line {
        std::string_view text;
        bool empty;
    };
    std::vector<std::string_view> raws;
    while (i < raw.size()) {
        size_t start = i;
        while (i < raw.size() && !isBreak(raw[i])) ++i;
        raws.push_back(raw.substr(start, i - start));
        if (i < raw.size()) i = pastBreak(raw, i);
    }
    if (indent == 0) {
        // Not known (a block scalar written as a name): the first line with text says
        uint32_t most = 0;
        bool found = false;
        for (std::string_view l : raws) {
            uint32_t spaces = 0;
            while (spaces < l.size() && l[spaces] == ' ') ++spaces;
            if (spaces < l.size()) {
                indent = spaces;
                found = true;
                break;
            }
            most = std::max(most, spaces);
        }
        if (!found) indent = most;
    }
    std::vector<Line> lines;
    for (std::string_view line : raws) {
        size_t spaces = 0;
        while (spaces < line.size() && spaces < indent && line[spaces] == ' ') ++spaces;
        std::string_view text = line.substr(spaces);
        lines.push_back({text, text.empty()});
    }
    size_t last = lines.size();
    for (size_t k = lines.size(); k-- > 0;) {
        if (!lines[k].empty) {
            last = k;
            break;
        }
    }
    std::string out;
    if (last == lines.size()) {
        // No text at all: keep gives the line feeds
        if (chomp == 'k') out.append(lines.size(), '\n');
        return out;
    }
    if (!folded) {
        for (size_t k = 0; k <= last; ++k) {
            out += lines[k].text;
            if (k < last) out += '\n';
        }
    } else {
        int prev = -1; // -1 none yet, 0 a normal line, 1 a more-indented one
        size_t empties = 0;
        for (size_t k = 0; k <= last; ++k) {
            const Line& l = lines[k];
            if (l.empty) {
                ++empties;
                continue;
            }
            int cur = (l.text[0] == ' ' || l.text[0] == '\t') ? 1 : 0;
            if (prev < 0)
                out.append(empties, '\n');
            else if (prev == 0 && cur == 0)
                out.append(empties ? empties : 1, empties ? '\n' : ' ');
            else
                out.append(empties + 1, '\n');
            out += l.text;
            prev = cur;
            empties = 0;
        }
    }
    if (chomp == 's') return out;
    out += '\n';
    if (chomp == 'k') out.append(lines.size() - last - 1, '\n');
    return out;
}

bool allDigits(std::string_view s, int base) {
    if (s.empty()) return false;
    for (char c : s) {
        int d = digitValue(c);
        if (d < 0 || d >= base) return false;
    }
    return true;
}

} // namespace

std::string scalarText(std::string_view raw, uint16_t st, uint32_t indent) {
    switch (st) {
    case style::kSingle:
        if (raw.size() < 2) return {};
        return flowText(raw.substr(1, raw.size() - 2), true, false);
    case style::kDouble:
        if (raw.size() < 2) return {};
        return flowText(raw.substr(1, raw.size() - 2), false, true);
    case style::kLiteral:
    case style::kFolded:
        if (raw.empty()) return {};
        return blockText(raw, st == style::kFolded, indent);
    default:
        return flowText(raw, false, false);
    }
}

Plain resolve(std::string_view t) {
    if (t.empty() || t == "~" || t == "null" || t == "Null" || t == "NULL") return Plain::Null;
    if (t == "true" || t == "True" || t == "TRUE") return Plain::True;
    if (t == "false" || t == "False" || t == "FALSE") return Plain::False;
    if (t.size() > 2 && t[0] == '0' && t[1] == 'o' && allDigits(t.substr(2), 8)) return Plain::Int;
    if (t.size() > 2 && t[0] == '0' && t[1] == 'x' && allDigits(t.substr(2), 16)) return Plain::Int;
    std::string_view u = t;
    if (u[0] == '-' || u[0] == '+') u.remove_prefix(1);
    if (allDigits(u, 10)) return Plain::Int;
    if (u == ".inf" || u == ".Inf" || u == ".INF") return Plain::Infinite;
    if (t == ".nan" || t == ".NaN" || t == ".NAN") return Plain::NotANumber;
    // [-+]? ( \. [0-9]+ | [0-9]+ ( \. [0-9]* )? ) ( [eE] [-+]? [0-9]+ )?
    size_t i = 0;
    size_t intDigits = 0, fracDigits = 0;
    while (i < u.size() && u[i] >= '0' && u[i] <= '9') ++i, ++intDigits;
    bool dot = false;
    if (i < u.size() && u[i] == '.') {
        dot = true;
        ++i;
        while (i < u.size() && u[i] >= '0' && u[i] <= '9') ++i, ++fracDigits;
    }
    if (intDigits == 0 && fracDigits == 0) return Plain::String;
    if (intDigits == 0 && !dot) return Plain::String;
    if (i < u.size() && (u[i] == 'e' || u[i] == 'E')) {
        ++i;
        if (i < u.size() && (u[i] == '-' || u[i] == '+')) ++i;
        size_t expDigits = 0;
        while (i < u.size() && u[i] >= '0' && u[i] <= '9') ++i, ++expDigits;
        if (!expDigits) return Plain::String;
    }
    return i == u.size() ? Plain::Float : Plain::String;
}

std::string jsonNumber(std::string_view t) {
    Plain p = resolve(t);
    if (p == Plain::Infinite || p == Plain::NotANumber) return {};
    if (t.size() > 2 && t[0] == '0' && (t[1] == 'o' || t[1] == 'x')) {
        return toDecimal(t.substr(2), t[1] == 'o' ? 8 : 16);
    }
    std::string out;
    std::string_view u = t;
    if (!u.empty() && (u[0] == '-' || u[0] == '+')) {
        if (u[0] == '-') out += '-';
        u.remove_prefix(1);
    }
    size_t i = 0;
    while (i < u.size() && u[i] >= '0' && u[i] <= '9') ++i;
    std::string_view intPart = u.substr(0, i);
    size_t z = 0;
    while (z + 1 < intPart.size() && intPart[z] == '0') ++z;
    // An integer has no negative zero (-0 is 0; -0.0 stays a float's)
    if (i == u.size() && intPart.substr(z) == "0") return "0";
    out += intPart.empty() ? std::string_view("0") : intPart.substr(z);
    if (i < u.size() && u[i] == '.') {
        ++i;
        size_t f = i;
        while (i < u.size() && u[i] >= '0' && u[i] <= '9') ++i;
        out += '.';
        out += i > f ? u.substr(f, i - f) : std::string_view("0");
    }
    out += u.substr(i); // the exponent, as JSON writes one
    return out;
}

} // namespace yaml

// ---- TOML
// -----------------------------------------------------------------------------------------

namespace toml {

namespace {

std::string basicText(std::string_view s, bool multiline) {
    std::string out;
    out.reserve(s.size());
    size_t i = 0;
    while (i < s.size()) {
        char c = s[i];
        if (c != '\\' || i + 1 >= s.size()) {
            if (c == '\r' && i + 1 < s.size() && s[i + 1] == '\n') {
                // A line break in a multi-line string is a line feed
                ++i;
                continue;
            }
            out += c;
            ++i;
            continue;
        }
        char e = s[i + 1];
        if (multiline && (isWhite(e) || isBreak(e))) {
            // A line-ending backslash: the white space and line breaks after it go
            size_t j = i + 1;
            while (j < s.size() && isWhite(s[j])) ++j;
            if (j < s.size() && isBreak(s[j])) {
                while (j < s.size() && (isWhite(s[j]) || isBreak(s[j]))) ++j;
                i = j;
                continue;
            }
        }
        i += 2;
        switch (e) {
        case 'b':
            out += '\b';
            break;
        case 't':
            out += '\t';
            break;
        case 'n':
            out += '\n';
            break;
        case 'f':
            out += '\f';
            break;
        case 'r':
            out += '\r';
            break;
        case 'e':
            out += '\x1B';
            break;
        case 'u':
        case 'U':
        case 'x': {
            size_t n = e == 'x' ? 2 : e == 'u' ? 4 : 8;
            int64_t v = hexAt(s, i, n);
            if (v < 0) {
                // Only bytes cut short have one: they end there
                out += "\xEF\xBF\xBD";
                i = s.size();
                break;
            }
            i += n;
            appendUtf8(out, static_cast<uint32_t>(v));
            break;
        }
        default: // " and backslash
            out += e;
        }
    }
    return out;
}

// A multi-line string's content: a line break right after the opening quotes goes
std::string_view trimFirstBreak(std::string_view s) {
    if (!s.empty() && s[0] == '\n') return s.substr(1);
    if (s.size() >= 2 && s[0] == '\r' && s[1] == '\n') return s.substr(2);
    return s;
}

std::string crlfToLf(std::string_view s) {
    std::string out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size(); ++i) {
        if (s[i] == '\r' && i + 1 < s.size() && s[i + 1] == '\n') continue;
        out += s[i];
    }
    return out;
}

} // namespace

std::string stringText(std::string_view raw, uint16_t st) {
    switch (st) {
    case style::kSingle:
        if (raw.size() < 2) return {};
        return std::string(raw.substr(1, raw.size() - 2));
    case style::kDouble:
        if (raw.size() < 2) return {};
        return basicText(raw.substr(1, raw.size() - 2), false);
    case style::kLiteral:
        if (raw.size() < 6) return {};
        return crlfToLf(trimFirstBreak(raw.substr(3, raw.size() - 6)));
    case style::kFolded:
        if (raw.size() < 6) return {};
        return basicText(trimFirstBreak(raw.substr(3, raw.size() - 6)), true);
    default:
        return std::string(raw);
    }
}

std::string jsonNumber(std::string_view raw) {
    std::string t;
    t.reserve(raw.size());
    for (char c : raw) {
        if (c != '_') t += c;
    }
    std::string_view u = t;
    bool negative = false;
    if (!u.empty() && (u[0] == '+' || u[0] == '-')) {
        negative = u[0] == '-';
        u.remove_prefix(1);
    }
    if (u == "inf" || u == "nan") return {};
    if (u.size() > 2 && u[0] == '0' && (u[1] == 'x' || u[1] == 'o' || u[1] == 'b')) {
        return toDecimal(u.substr(2), u[1] == 'x' ? 16 : u[1] == 'o' ? 8 : 2);
    }
    // An integer has no negative zero
    if (u == "0") return "0";
    return (negative ? "-" : "") + std::string(u);
}

} // namespace toml

// ---- JSON5 (task 127)
// -----------------------------------------------------------------------------------------

namespace json5 {

namespace {

void putCode(std::string& out, uint32_t cp, bool keepSurrogates) {
    if (cp >= 0xD800 && cp <= 0xDFFF) {
        if (!keepSurrogates) {
            out += "\xEF\xBF\xBD";
            return;
        }
        // WTF-8: the surrogate's own three bytes
        out += static_cast<char>(0xE0 | (cp >> 12));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
        return;
    }
    appendUtf8(out, cp);
}

bool lineSeparatorAt(std::string_view s, size_t i) {
    return i + 2 < s.size() && static_cast<unsigned char>(s[i]) == 0xE2 &&
           static_cast<unsigned char>(s[i + 1]) == 0x80 &&
           (static_cast<unsigned char>(s[i + 2]) == 0xA8 ||
            static_cast<unsigned char>(s[i + 2]) == 0xA9);
}

// Past the line continuations at s[i] (a backslash before LF, CR, CR LF, U+2028 or U+2029)
size_t pastContinuations(std::string_view s, size_t i) {
    while (i + 1 < s.size() && s[i] == '\\') {
        if (s[i + 1] == '\n')
            i += 2;
        else if (s[i + 1] == '\r')
            i += i + 2 < s.size() && s[i + 2] == '\n' ? 3 : 2;
        else if (lineSeparatorAt(s, i + 1))
            i += 4;
        else
            break;
    }
    return i;
}

// \uHHHH at s[i] (s[i] the backslash): its code point, a pair joined, and i past it; -1 (i as it
// was) when it isn't one. In a string a pair joins past line continuations, which add no code
// unit (ES5.1 7.8.4)
int64_t unicodeEscape(std::string_view s, size_t& i, bool continuations = false) {
    int64_t v = hexAt(s, i + 2, 4);
    if (v < 0) return -1;
    i += 6;
    if (v < 0xD800 || v > 0xDBFF) return v;
    size_t j = continuations ? pastContinuations(s, i) : i;
    if (j + 6 <= s.size() && s[j] == '\\' && s[j + 1] == 'u') {
        int64_t lo = hexAt(s, j + 2, 4);
        if (lo >= 0xDC00 && lo <= 0xDFFF) {
            i = j + 6;
            return 0x10000 + ((v - 0xD800) << 10) + (lo - 0xDC00);
        }
    }
    return v;
}

} // namespace

std::string stringText(std::string_view quoted, bool keepSurrogates) {
    if (quoted.size() < 2) return {};
    std::string_view s = quoted.substr(1, quoted.size() - 2);
    std::string out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size();) {
        char c = s[i];
        if (c != '\\' || i + 1 >= s.size()) {
            out += c;
            ++i;
            continue;
        }
        char e = s[i + 1];
        switch (e) {
        case 'b':
            out += '\b';
            break;
        case 'f':
            out += '\f';
            break;
        case 'n':
            out += '\n';
            break;
        case 'r':
            out += '\r';
            break;
        case 't':
            out += '\t';
            break;
        case 'v':
            out += '\v';
            break;
        case '0':
            out += '\0';
            break;
        case 'x': {
            int64_t v = hexAt(s, i + 2, 2);
            if (v < 0) break;
            appendUtf8(out, static_cast<uint32_t>(v));
            i += 4;
            continue;
        }
        case 'u': {
            int64_t v = unicodeEscape(s, i, true);
            if (v < 0) break;
            putCode(out, static_cast<uint32_t>(v), keepSurrogates);
            continue;
        }
        case '\n':
            break;
        case '\r':
            // CR LF is one line break
            if (i + 2 < s.size() && s[i + 2] == '\n') ++i;
            break;
        default:
            // U+2028 and U+2029 continue the line too; any other character is itself
            if (lineSeparatorAt(s, i + 1)) {
                i += 4;
                continue;
            }
            out += e;
            break;
        }
        i += 2;
    }
    return out;
}

std::string keyText(std::string_view raw, uint16_t st, bool keepSurrogates) {
    if (st != style::kPlain) return stringText(raw, keepSurrogates);
    // An identifier: its \uHHHH escapes only
    std::string out;
    out.reserve(raw.size());
    for (size_t i = 0; i < raw.size();) {
        if (raw[i] == '\\' && i + 1 < raw.size() && raw[i + 1] == 'u') {
            int64_t v = unicodeEscape(raw, i);
            if (v >= 0) {
                putCode(out, static_cast<uint32_t>(v), keepSurrogates);
                continue;
            }
        }
        out += raw[i++];
    }
    return out;
}

std::string jsonNumber(std::string_view t) {
    std::string out;
    if (!t.empty() && (t[0] == '-' || t[0] == '+')) {
        if (t[0] == '-') out += '-';
        t.remove_prefix(1);
    }
    if (t.empty() || t[0] == 'I' || t[0] == 'N') return {}; // Infinity, NaN
    if (t.size() > 2 && t[0] == '0' && (t[1] == 'x' || t[1] == 'X')) {
        return out + toDecimal(t.substr(2), 16);
    }
    if (t[0] == '.') out += '0';
    for (size_t i = 0; i < t.size(); ++i) {
        // A dot with no digit after it (`5.`, `5.e3`) is dropped
        if (t[i] == '.' && (i + 1 == t.size() || t[i + 1] == 'e' || t[i + 1] == 'E')) continue;
        out += t[i];
    }
    return out;
}

} // namespace json5

std::string commentText(std::string_view raw, uint8_t head, uint8_t tail) {
    if (size_t{head} + tail > raw.size()) return {};
    return std::string(raw.substr(head, raw.size() - head - tail));
}

} // namespace bineye::record
