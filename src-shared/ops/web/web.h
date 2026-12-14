#pragma once
// Web values (ENGINE.md, "Web values"): what the cookie and URI ops share. The text of cookies
// (RFC 6265) and URIs (RFC 3986) as headers, logs and captures hold it, read and written offline:
// nothing is fetched, resolved or followed.
//
// - Pairs: a list of { name, value } records in their order, names repeated as written. In a
//   query's pairs a value is null when its part has no "=" ("a" beside "a="), so writing it back
//   gives the same text; a cookie's pair always has a value (a cookie part with no "=" is a
//   nameless cookie, its text the value).
// - Characters in messages: a printable one quoted with its code point, a space, a double quote
//   and a control character by name, so a refusal names the character it found.
// - Percent-encoding (RFC 3986 2.1): a "%" and two hex digits; a "%" without them stays as it is
//   when decoding, as URL decode reads it.
#include "engine/op.h"

#include "date/date.h"
#include "record/json_index.h"
#include "record/parse_error.h"
#include "record/record.h"
#include "record/tree_record.h"
#include "text/utf8_reader.h"

#include <cstdint>
#include <cstdio>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::bitsmixer::web {

// ---- text ----------------------------------------------------------------------------------

inline std::string readAll(const Rope& rope) {
    std::string s(static_cast<size_t>(rope.size()), '\0');
    if (!s.empty()) rope.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
    return s;
}

inline void appendUtf8(std::string& out, uint32_t cp) {
    if (cp < 0x80) {
        out += static_cast<char>(cp);
    } else if (cp < 0x800) {
        out += static_cast<char>(0xC0 | cp >> 6);
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
        out += static_cast<char>(0xE0 | cp >> 12);
        out += static_cast<char>(0x80 | (cp >> 6 & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
        out += static_cast<char>(0xF0 | cp >> 18);
        out += static_cast<char>(0x80 | (cp >> 12 & 0x3F));
        out += static_cast<char>(0x80 | (cp >> 6 & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    }
}

// The bytes as UTF-8 text: each sequence that isn't UTF-8 becomes U+FFFD, as the Encoding
// Standard's decoder reads it. `changed` says whether any did
inline std::string validUtf8(std::string_view s, bool* changed = nullptr) {
    std::string out;
    out.reserve(s.size());
    text::Utf8Reader r;
    bool bad = false;
    for (size_t i = 0; i < s.size(); ++i) {
        const auto b = static_cast<uint8_t>(s[i]);
        switch (r.push(b, i)) {
        case text::Utf8Reader::Step::Char:
            out.append(s.substr(static_cast<size_t>(r.start()), i + 1 - r.start()));
            break;
        case text::Utf8Reader::Step::Bad:
            appendUtf8(out, 0xFFFD);
            bad = true;
            // A byte that broke a sequence begun before it starts afresh
            if (r.start() != i) --i;
            break;
        case text::Utf8Reader::Step::More:
            break;
        }
    }
    if (r.pending()) {
        appendUtf8(out, 0xFFFD);
        bad = true;
    }
    if (changed && bad) *changed = true;
    return out;
}

// The code point at `i` of valid UTF-8 text, and its length in bytes
inline uint32_t codePointAt(std::string_view s, size_t i, size_t& len) {
    const auto b = static_cast<uint8_t>(s[i]);
    size_t n = b < 0x80 ? 1 : b < 0xE0 ? 2 : b < 0xF0 ? 3 : 4;
    if (i + n > s.size()) n = 1;
    uint32_t cp = n == 1 ? b : n == 2 ? b & 0x1Fu : n == 3 ? b & 0x0Fu : b & 0x07u;
    for (size_t k = 1; k < n; ++k) cp = cp << 6 | (static_cast<uint8_t>(s[i + k]) & 0x3Fu);
    len = n;
    return cp;
}

inline std::string codeText(uint32_t cp) {
    char buf[16];
    std::snprintf(buf, sizeof buf, "U+%04X", static_cast<unsigned>(cp));
    return buf;
}

// The character at `i` in words: "@" (U+0040), a space (U+0020), a control character (U+0009)
inline std::string charWords(std::string_view s, size_t i) {
    size_t len = 1;
    const uint32_t cp = codePointAt(s, i, len);
    if (cp == 0x20) return "a space (U+0020)";
    if (cp == 0x22) return "a double quote (U+0022)";
    if (cp < 0x20 || (cp >= 0x7F && cp < 0xA0)) return "a control character (" + codeText(cp) + ")";
    return "\"" + std::string(s.substr(i, len)) + "\" (" + codeText(cp) + ")";
}

// A part of the text for a message, cut at 40 characters
inline std::string shortText(std::string_view s) {
    size_t i = 0, chars = 0;
    while (i < s.size() && chars < 40) {
        size_t len = 1;
        codePointAt(s, i, len);
        i += len;
        ++chars;
    }
    return i < s.size() ? std::string(s.substr(0, i)) + "…" : std::string(s);
}

inline bool isWsp(char c) {
    return c == ' ' || c == '\t';
}

inline std::string_view trimWsp(std::string_view s) {
    while (!s.empty() && isWsp(s.front())) s.remove_prefix(1);
    while (!s.empty() && isWsp(s.back())) s.remove_suffix(1);
    return s;
}

inline char lower(char c) {
    return c >= 'A' && c <= 'Z' ? static_cast<char>(c + 32) : c;
}

inline bool sameNoCase(std::string_view a, std::string_view b) {
    if (a.size() != b.size()) return false;
    for (size_t i = 0; i < a.size(); ++i)
        if (lower(a[i]) != lower(b[i])) return false;
    return true;
}

inline bool isAlpha(char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}
inline bool isDigit(char c) {
    return c >= '0' && c <= '9';
}

// ---- percent-encoding (RFC 3986 2.1) -----------------------------------------------------------

inline int hexValue(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

// A "%" at `i` followed by two hex digits
inline bool escapeAt(std::string_view s, size_t i) {
    return i + 2 < s.size() && s[i] == '%' && hexValue(s[i + 1]) >= 0 && hexValue(s[i + 2]) >= 0;
}

// The bytes the escapes name; a "%" without two hex digits after it stays, and with `plus` a "+"
// is a space (form data)
inline std::string percentDecode(std::string_view s, bool plus) {
    std::string out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size(); ++i) {
        if (escapeAt(s, i)) {
            out += static_cast<char>(hexValue(s[i + 1]) << 4 | hexValue(s[i + 2]));
            i += 2;
        } else {
            out += plus && s[i] == '+' ? ' ' : s[i];
        }
    }
    return out;
}

inline void appendEscape(std::string& out, uint8_t b) {
    static const char* const kHex = "0123456789ABCDEF";
    out += '%';
    out += kHex[b >> 4];
    out += kHex[b & 15];
}

// ---- pairs ----------------------------------------------------------------------------------

struct Pair {
    std::string name;
    std::optional<std::string> value; // none: the part had no "="
};

// The pairs as the items of the open array: { name, value } each, value null when there's none
inline void pairItems(record::TreeBuilder& b, const std::vector<Pair>& pairs) {
    for (const Pair& p : pairs) {
        b.beginObject("");
        b.string("name", p.name);
        if (p.value)
            b.string("value", *p.value);
        else
            b.null("value");
        b.end();
    }
}

// ---- records in ---------------------------------------------------------------------------------

// The record on a port that takes a record, or text holding JSON (read as Parse JSON reads it);
// none when the text isn't JSON
inline std::optional<Rope> recordInput(OpContext& ctx, size_t port) {
    const Value& v = ctx.input(port);
    if (ctx.inputType(port) != ValueType::Text) return v.rope();
    const std::string s = readAll(v.rope());
    Store& store = ctx.store();
    try {
        Rope in = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(s.data()), s.size());
        ChunkSink sink(store, ctx.limits.outputBudget);
        sink.appendShared(in);
        record::JsonOptions o;
        o.maxDepth = 64;
        record::JsonIndexer ix(in, sink, o);
        while (!ix.step(uint64_t{1} << 20)) {
        }
        ix.finish();
        return sink.finish();
    } catch (const record::ParseError&) {
        return std::nullopt;
    }
}

// A kind's words, with its article
inline const char* kindWords(record::Kind k) {
    switch (k) {
    case record::Kind::Null:
        return "null";
    case record::Kind::True:
    case record::Kind::False:
        return "a bool";
    case record::Kind::Number:
        return "a number";
    case record::Kind::String:
        return "a string";
    case record::Kind::Array:
        return "a list";
    case record::Kind::Object:
        return "a record";
    default:
        return "markup";
    }
}

// ---- cookies (RFC 6265) ---------------------------------------------------------------------

// RFC 9110's tchar, RFC 2616's token characters
inline bool tokenChar(char c) {
    if (isAlpha(c) || isDigit(c)) return true;
    switch (c) {
    case '!':
    case '#':
    case '$':
    case '%':
    case '&':
    case '\'':
    case '*':
    case '+':
    case '-':
    case '.':
    case '^':
    case '_':
    case '`':
    case '|':
    case '~':
        return true;
    default:
        return false;
    }
}

// RFC 6265 4.1.1's cookie-octet: US-ASCII but controls, white space, DQUOTE, comma, semicolon
// and backslash
inline bool cookieOctet(char c) {
    const auto u = static_cast<uint8_t>(c);
    return u == 0x21 || (u >= 0x23 && u <= 0x2B) || (u >= 0x2D && u <= 0x3A) ||
           (u >= 0x3C && u <= 0x5B) || (u >= 0x5D && u <= 0x7E);
}

// The first character of a name that isn't a token's (npos: none)
inline size_t badTokenChar(std::string_view s) {
    for (size_t i = 0; i < s.size(); ++i)
        if (!tokenChar(s[i])) return i;
    return std::string_view::npos;
}

// A cookie value against RFC 6265 4.1.1: *cookie-octet, or the same inside double quotes
struct ValueCheck {
    size_t bad = std::string_view::npos; // a character that isn't a cookie-octet
    bool openQuote = false;              // a quote at the start, none at the end
    bool closeQuote = false;             // a quote at the end, none at the start
};
inline ValueCheck checkValue(std::string_view v) {
    ValueCheck c;
    size_t from = 0, to = v.size();
    const bool opens = !v.empty() && v.front() == '"';
    const bool closes = v.size() >= 2 && v.back() == '"';
    if (opens && closes) {
        from = 1;
        to = v.size() - 1;
    } else if (opens) {
        c.openQuote = true;
        from = 1;
    } else if (!v.empty() && v.back() == '"') {
        c.closeQuote = true;
        to = v.size() - 1;
    }
    for (size_t i = from; i < to; ++i) {
        if (!cookieOctet(v[i])) {
            c.bad = i;
            break;
        }
    }
    return c;
}

inline constexpr const char* kMonths[] = {"Jan", "Feb", "Mar", "Apr", "May", "Jun",
                                          "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
inline constexpr const char* kWeekdays[] = {"Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"};

// A date at whole seconds in UTC
struct CookieDate {
    int64_t day = 0; // days since 1970-01-01
    int64_t second = 0;
};

// RFC 6265 5.1.1's cookie-date algorithm: the date-tokens between delimiters, the first that is a
// time (hh:mm:ss), a day of the month, a month by its first three letters and a year, in that
// order of trying; years 70 to 99 are 1970 to 1999, 0 to 69 are 2000 to 2069. None, with `why`
// in words, when a part is missing or out of range
inline std::optional<CookieDate> cookieDate(std::string_view s, std::string& why) {
    auto delimiter = [](char ch) {
        const auto c = static_cast<uint8_t>(ch);
        return c == 0x09 || (c >= 0x20 && c <= 0x2F) || (c >= 0x3B && c <= 0x40) ||
               (c >= 0x5B && c <= 0x60) || (c >= 0x7B && c <= 0x7E);
    };
    // 1*`max` digits at the start, then nothing or a non-digit
    auto digits = [](std::string_view t, size_t at, size_t min, size_t max, int64_t& v,
                     size_t& end) {
        size_t i = at;
        v = 0;
        while (i < t.size() && isDigit(t[i]) && i - at < max) v = v * 10 + (t[i++] - '0');
        if (i - at < min) return false;
        if (i < t.size() && isDigit(t[i])) return false;
        end = i;
        return true;
    };
    bool foundTime = false, foundDay = false, foundMonth = false, foundYear = false;
    int64_t hour = 0, minute = 0, second = 0, dayOfMonth = 0, month = 0, year = 0;
    size_t i = 0;
    while (i < s.size()) {
        while (i < s.size() && delimiter(s[i])) ++i;
        size_t j = i;
        while (j < s.size() && !delimiter(s[j])) ++j;
        if (j == i) break;
        const std::string_view tok = s.substr(i, j - i);
        i = j;
        int64_t a = 0, b = 0, c = 0;
        size_t e1 = 0, e2 = 0, e3 = 0;
        // time = hms-time ( non-digit *OCTET ); hms-time = 1*2DIGIT ":" 1*2DIGIT ":" 1*2DIGIT
        if (!foundTime) {
            if (digits(tok, 0, 1, 2, a, e1) && e1 < tok.size() && tok[e1] == ':' &&
                digits(tok, e1 + 1, 1, 2, b, e2) && e2 < tok.size() && tok[e2] == ':' &&
                digits(tok, e2 + 1, 1, 2, c, e3)) {
                foundTime = true;
                hour = a;
                minute = b;
                second = c;
                continue;
            }
        }
        if (!foundDay && digits(tok, 0, 1, 2, a, e1)) {
            foundDay = true;
            dayOfMonth = a;
            continue;
        }
        if (!foundMonth && tok.size() >= 3) {
            bool hit = false;
            for (int m = 0; m < 12; ++m) {
                if (sameNoCase(tok.substr(0, 3), kMonths[m])) {
                    foundMonth = true;
                    month = m + 1;
                    hit = true;
                    break;
                }
            }
            if (hit) continue;
        }
        if (!foundYear && digits(tok, 0, 2, 4, a, e1)) {
            foundYear = true;
            year = a;
            continue;
        }
    }
    if (foundYear && year >= 70 && year <= 99) year += 1900;
    if (foundYear && year >= 0 && year <= 69) year += 2000;
    if (!foundTime) {
        why = "it has no time of day as hh:mm:ss";
    } else if (!foundDay) {
        why = "it has no day of the month";
    } else if (!foundMonth) {
        why = "it has no month";
    } else if (!foundYear) {
        why = "it has no year";
    } else if (dayOfMonth < 1 || dayOfMonth > 31) {
        why = "its day of the month is " + std::to_string(dayOfMonth) + ", outside 1 to 31";
    } else if (year < 1601) {
        why = "its year is " + std::to_string(year) + ", before 1601";
    } else if (hour > 23) {
        why = "its hour is " + std::to_string(hour) + ", past 23";
    } else if (minute > 59) {
        why = "its minute is " + std::to_string(minute) + ", past 59";
    } else if (second > 59) {
        why = "its second is " + std::to_string(second) + ", past 59";
    } else if (dayOfMonth > date::monthDays(year, static_cast<int>(month))) {
        why = std::string(kMonths[month - 1]) + " " + std::to_string(year) + " has no day " +
              std::to_string(dayOfMonth);
    } else {
        return CookieDate{
            date::civilDay(year, static_cast<int>(month), static_cast<int>(dayOfMonth)),
            hour * 3600 + minute * 60 + second};
    }
    return std::nullopt;
}

// RFC 9110 5.6.7's IMF-fixdate: Sun, 06 Nov 1994 08:49:37 GMT
inline std::string imfFixdate(const CookieDate& d) {
    const auto c = date::civil(d.day);
    return std::string(kWeekdays[date::weekday(d.day) - 1]) + ", " + date::padded(c.day, 2) + " " +
           kMonths[c.month - 1] + " " + date::padded(c.year, 4) + " " +
           date::padded(d.second / 3600, 2) + ":" + date::padded(d.second / 60 % 60, 2) + ":" +
           date::padded(d.second % 60, 2) + " GMT";
}

// The date ops' text of a cookie date: 2021-06-09T10:18:14Z
inline std::string isoOf(const CookieDate& d) {
    date::Date v;
    v.day = d.day;
    v.nano = d.second * date::kSecond;
    v.offset = 0;
    return date::iso(v);
}

// The attributes RFC 6265 5.2 and RFC 6265bis name, by their spelling there
enum class Attr : uint8_t {
    expires,
    maxAge,
    domain,
    path,
    secure,
    httpOnly,
    sameSite,
    partitioned
};
inline constexpr const char* kAttrNames[] = {"Expires", "Max-Age",  "Domain",   "Path",
                                             "Secure",  "HttpOnly", "SameSite", "Partitioned"};
inline constexpr const char* kAttrMembers[] = {"expires", "maxAge",   "domain",   "path",
                                               "secure",  "httpOnly", "sameSite", "partitioned"};
inline constexpr int kAttrCount = 8;
inline std::optional<Attr> attrOf(std::string_view name) {
    for (int k = 0; k < kAttrCount; ++k)
        if (sameNoCase(name, kAttrNames[k])) return static_cast<Attr>(k);
    return std::nullopt;
}

// ---- URIs (RFC 3986) ------------------------------------------------------------------------

inline bool unreserved(char c) {
    return isAlpha(c) || isDigit(c) || c == '-' || c == '.' || c == '_' || c == '~';
}
inline bool subDelim(char c) {
    switch (c) {
    case '!':
    case '$':
    case '&':
    case '\'':
    case '(':
    case ')':
    case '*':
    case '+':
    case ',':
    case ';':
    case '=':
        return true;
    default:
        return false;
    }
}
inline bool pchar(char c) {
    return unreserved(c) || subDelim(c) || c == ':' || c == '@';
}

// The characters each part takes as they are (a "%" is an escape's, checked on its own)
enum class Part : uint8_t { user, password, host, ipLiteral, path, query, fragment };
inline bool allowedIn(Part p, char c) {
    switch (p) {
    case Part::user:
        return unreserved(c) || subDelim(c);
    case Part::password:
        return unreserved(c) || subDelim(c) || c == ':';
    case Part::host:
        return unreserved(c) || subDelim(c);
    case Part::ipLiteral:
        return unreserved(c) || subDelim(c) || c == ':';
    case Part::path:
        return pchar(c) || c == '/';
    case Part::query:
    case Part::fragment:
        return pchar(c) || c == '/' || c == '?';
    }
    return false;
}
inline const char* partWords(Part p) {
    switch (p) {
    case Part::user:
        return "the user";
    case Part::password:
        return "the password";
    case Part::host:
    case Part::ipLiteral:
        return "the host";
    case Part::path:
        return "the path";
    case Part::query:
        return "the query";
    case Part::fragment:
        return "the fragment";
    }
    return "";
}

// RFC 3986 3.1: ALPHA *( ALPHA / DIGIT / "+" / "-" / "." ); the first bad character's index
inline size_t badSchemeChar(std::string_view s) {
    for (size_t i = 0; i < s.size(); ++i) {
        const char c = s[i];
        if (isAlpha(c)) continue;
        if (i > 0 && (isDigit(c) || c == '+' || c == '-' || c == '.')) continue;
        return i;
    }
    return std::string_view::npos;
}

// The part encoded for its place: what it takes as it is, a valid escape kept (never encoded
// twice), any other byte as %XX
inline std::string encodePart(std::string_view s, Part p) {
    std::string out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size(); ++i) {
        const char c = s[i];
        if (c == '%' && escapeAt(s, i)) {
            out.append(s.substr(i, 3));
            i += 2;
        } else if (c != '%' && allowedIn(p, c)) {
            out += c;
        } else {
            appendEscape(out, static_cast<uint8_t>(c));
        }
    }
    return out;
}

// A pair's name or value for a query (decoded text in, so every "%" is a literal one): a space
// as "+" with `plus`, else %20; "&", "#" and "%" encoded, "=" too in a name, "+" too with `plus`
inline std::string encodeQueryText(std::string_view s, bool plus, bool name) {
    std::string out;
    out.reserve(s.size());
    for (char c : s) {
        if (c == ' ' && plus) {
            out += '+';
        } else if (c != '%' && c != '&' && !(name && c == '=') && !(plus && c == '+') &&
                   allowedIn(Part::query, c)) {
            out += c;
        } else {
            appendEscape(out, static_cast<uint8_t>(c));
        }
    }
    return out;
}

// RFC 3986 3.2.2's IPv6address (with RFC 6874's zone after "%25" left to the caller)
inline bool ipv6Address(std::string_view s) {
    // A dotted IPv4 at the end counts as two groups
    auto ipv4 = [](std::string_view t) {
        int parts = 0;
        size_t i = 0;
        while (true) {
            size_t j = i;
            while (j < t.size() && isDigit(t[j])) ++j;
            if (j == i || j - i > 3) return false;
            if (j - i > 1 && t[i] == '0') return false;
            if (std::stoi(std::string(t.substr(i, j - i))) > 255) return false;
            ++parts;
            if (j == t.size()) return parts == 4;
            if (t[j] != '.' || parts == 4) return false;
            i = j + 1;
        }
    };
    if (s.empty()) return false;
    const size_t gap = s.find("::");
    if (gap != std::string_view::npos && s.find("::", gap + 1) != std::string_view::npos)
        return false;
    // The groups of one side of "::" (or of the whole): h16 joined by ":", the last maybe IPv4
    auto side = [&](std::string_view t, int& groups, bool lastMayBeV4) {
        groups = 0;
        if (t.empty()) return true;
        size_t i = 0;
        while (true) {
            size_t j = t.find(':', i);
            std::string_view g = t.substr(i, j == std::string_view::npos ? t.npos : j - i);
            if (j == std::string_view::npos && lastMayBeV4 && g.find('.') != g.npos) {
                if (!ipv4(g)) return false;
                groups += 2;
                return true;
            }
            if (g.empty() || g.size() > 4) return false;
            for (char c : g)
                if (hexValue(c) < 0) return false;
            ++groups;
            if (j == std::string_view::npos) return true;
            i = j + 1;
        }
    };
    int a = 0, b = 0;
    if (gap == std::string_view::npos) return side(s, a, true) && a == 8;
    if (!side(s.substr(0, gap), a, false) || !side(s.substr(gap + 2), b, true)) return false;
    return a + b <= 7;
}

// An IPv6 literal's zone (RFC 6874): the place of its first "%" when the text before it is an IPv6
// address, and whether "%25" is written there; a "%" elsewhere is an escape. A "%" or a "%25" with
// nothing after it is an empty zone, so no zone: both are the "%" a URI writes as "%25", and the
// host is the same one read, composed and read again
struct Zone {
    size_t at = std::string_view::npos;
    bool written = false;
};
inline Zone ipv6Zone(std::string_view host) {
    Zone z;
    const size_t pct = host.find('%');
    if (pct == host.npos || !ipv6Address(host.substr(0, pct))) return z;
    const std::string_view rest = host.substr(pct);
    if (rest == "%" || rest == "%25") return z;
    z.at = pct;
    z.written = rest.substr(0, 3) == "%25";
    return z;
}

} // namespace bineye::bitsmixer::web
