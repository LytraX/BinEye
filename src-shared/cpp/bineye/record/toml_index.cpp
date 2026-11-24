#include "toml_index.h"

#include "comments.h"

#include "scalar_text.h"

#include <algorithm>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace bineye::record {

namespace {

constexpr uint32_t kNone = UINT32_MAX;

// A table's or an array's history, for TOML's rules on defining things once
enum class State : uint8_t {
    Implicit, // a table made as a header's parent (`a` of [a.b]): a header may define it later
    Defined,  // a table a header defined
    Dotted,   // a table a dotted key made (a.b = 1)
    Aot,      // an array of tables ([[a]])
    Value,    // anything written as a value: a scalar, an array, an inline table
};

struct Node {
    Kind kind = Kind::Object;
    State state = State::Implicit;
    bool frozen = false; // an inline table or a static array: never extended
    uint8_t flags = 0;
    uint16_t style = 0;
    uint32_t parent = kNone;
    uint32_t depth = 0;
    uint64_t off = 0, end = 0;
    // The key that named it (none for an array's item and the root)
    bool hasKey = false;
    uint64_t keyOff = 0, keyLen = 0;
    uint16_t keyStyle = 0;
    std::string name;
    std::vector<uint32_t> kids;
    std::unique_ptr<std::unordered_map<std::string, uint32_t>> index;
};

struct KeyPart {
    std::string name;
    uint64_t off = 0, len = 0;
    uint16_t style = 0;
};

bool isBare(char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' ||
           c == '-';
}
bool isDigit(char c) {
    return c >= '0' && c <= '9';
}
bool isHex(char c) {
    return isDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}
// A control character TOML refuses in strings and comments (tab is allowed)
bool isControl(unsigned char c) {
    return (c < 0x20 && c != '\t') || c == 0x7F;
}

} // namespace

struct TomlIndexer::Impl {
    const Rope& in;
    ChunkSink& out;
    TomlOptions opt;

    enum class Phase : uint8_t { Copy, Parse, Write, Done } phase = Phase::Copy;
    std::string buf;
    uint64_t base = 0; // a UTF-8 BOM's bytes
    uint64_t copied = 0;
    size_t pos = 0; // the parse's place in buf

    std::vector<Node> nodes;
    uint32_t table = 0;   // the table key/value pairs go into (the current section's)
    uint32_t section = 0; // the section's table (an array of tables' element: the element)
    uint64_t sectionEnd = 0;
    uint64_t items = 0;

    // The writing
    struct WFrame {
        uint32_t node;
        size_t next = 0;
        std::vector<Item> items{};
    };
    std::vector<WFrame> wstack;
    std::vector<uint8_t> pending;
    uint64_t written = 0;
    uint32_t deepest = 0;
    uint64_t rootIndex = 0;
    // The comments, as they're read (task 127)
    CommentList comments;

    Impl(const Rope& r, ChunkSink& o, TomlOptions p)
        : in(r), out(o), opt(p), comments(p.maxItems) {}

    // ---- where ------------------------------------------------------------------------------
    uint64_t at(size_t i) const { return base + i; }
    char peek(size_t k = 0) const { return pos + k < buf.size() ? buf[pos + k] : '\0'; }
    bool eof() const { return pos >= buf.size(); }

    void lineColumn(uint64_t where, uint64_t& line, uint64_t& column) const {
        uint64_t i = where > base ? std::min<uint64_t>(where - base, buf.size()) : 0;
        line = 1;
        uint64_t start = 0;
        for (uint64_t k = 0; k < i; ++k) {
            if (buf[static_cast<size_t>(k)] == '\n') {
                ++line;
                start = k + 1;
            }
        }
        column = 1;
        for (uint64_t k = start; k < i; ++k) {
            if ((static_cast<uint8_t>(buf[static_cast<size_t>(k)]) & 0xC0) != 0x80) ++column;
        }
    }

    [[noreturn]] void fail(const std::string& name, size_t i,
                           std::vector<std::pair<std::string, std::string>> more = {},
                           bool limit = false) const {
        uint64_t line, column, where = at(std::min(i, buf.size()));
        lineColumn(where, line, column);
        ParseError e;
        e.name = name;
        e.limit = limit;
        // An error about the whole input has no place (as Parse JSON's)
        if (name != "empty" && name != "notUtf8Bom" && name != "notUtf8Zeros") {
            e.values = {{"line", std::to_string(line)},
                        {"column", std::to_string(column)},
                        {"offset", std::to_string(where)}};
        }
        for (auto& v : more) e.values.push_back(std::move(v));
        throw e;
    }

    std::string found(size_t i) const {
        static const char* hex = "0123456789ABCDEF";
        if (i >= buf.size()) return "the end";
        unsigned char c = static_cast<unsigned char>(buf[i]);
        if (c == '\n' || c == '\r') return "the end of the line";
        if (c >= 0x21 && c <= 0x7E) {
            if (c == '`') return "a backtick";
            return std::string("`") + static_cast<char>(c) + "`";
        }
        if (c == ' ') return "a space";
        if (c == '\t') return "a tab";
        if (c >= 0x80) {
            size_t n = (c >= 0xF0) ? 4 : (c >= 0xE0) ? 3 : 2;
            return "`" + buf.substr(i, n) + "`";
        }
        return std::string("0x") + hex[c >> 4] + hex[c & 15];
    }

    // A node's path, as TOML writes keys: a.b."c d"[2]
    std::string pathOf(uint32_t n) const {
        std::vector<std::string> parts;
        for (uint32_t k = n; k != kNone && nodes[k].parent != kNone; k = nodes[k].parent) {
            const Node& x = nodes[k];
            const Node& p = nodes[x.parent];
            if (p.kind == Kind::Array) {
                size_t i = std::find(p.kids.begin(), p.kids.end(), k) - p.kids.begin();
                parts.push_back("[" + std::to_string(i) + "]");
            } else {
                parts.push_back(keyText(x.name));
            }
        }
        std::string s;
        for (auto it = parts.rbegin(); it != parts.rend(); ++it) {
            if (!s.empty() && (*it)[0] != '[') s += '.';
            s += *it;
        }
        return s;
    }
    static std::string keyText(const std::string& name) {
        bool bare = !name.empty() && std::all_of(name.begin(), name.end(), isBare);
        if (bare) return name;
        std::string q = "\"";
        for (char c : name) {
            if (c == '"' || c == '\\') q += '\\';
            q += c;
        }
        return q + "\"";
    }
    std::string pathPlus(uint32_t t, const std::string& name) const {
        std::string p = pathOf(t);
        return p.empty() ? keyText(name) : p + "." + keyText(name);
    }

    // ---- the tree ---------------------------------------------------------------------------
    uint32_t find(uint32_t t, const std::string& name) const {
        const Node& n = nodes[t];
        if (n.index) {
            auto f = n.index->find(name);
            return f == n.index->end() ? kNone : f->second;
        }
        for (uint32_t k : n.kids) {
            if (nodes[k].name == name) return k;
        }
        return kNone;
    }

    uint32_t add(uint32_t parent, Node n, size_t where) {
        if (++items > opt.maxItems) {
            fail("limitItems", where, {{"limit", std::to_string(opt.maxItems)}}, true);
        }
        n.parent = parent;
        n.depth = parent == kNone ? 0 : nodes[parent].depth + 1;
        if (n.depth > opt.maxDepth || n.depth >= kMaxWalkDepth) {
            fail("limitDepth", where, {{"limit", std::to_string(opt.maxDepth)}}, true);
        }
        nodes.push_back(std::move(n));
        uint32_t id = static_cast<uint32_t>(nodes.size() - 1);
        if (parent != kNone) {
            Node& p = nodes[parent];
            p.kids.push_back(id);
            if (p.kind == Kind::Object) {
                if (p.index) {
                    (*p.index)[nodes[id].name] = id;
                } else if (p.kids.size() > 16) {
                    p.index = std::make_unique<std::unordered_map<std::string, uint32_t>>();
                    for (uint32_t k : p.kids) (*p.index)[nodes[k].name] = k;
                }
            }
        }
        return id;
    }

    Node makeTable(State st, const KeyPart* key, uint64_t off, uint64_t end) const {
        Node n;
        n.kind = Kind::Object;
        n.state = st;
        n.off = off;
        n.end = end;
        if (key) {
            n.hasKey = true;
            n.name = key->name;
            n.keyOff = key->off;
            n.keyLen = key->len;
            n.keyStyle = key->style;
        }
        return n;
    }

    // ---- white space, comments, line ends ---------------------------------------------------
    void skipWs() {
        while (!eof() && (peek() == ' ' || peek() == '\t')) ++pos;
    }
    void comment() {
        // At `#`: to the end of the line; no control character but tab. Kept beside the data,
        // its line break not in it (task 127)
        size_t start = pos;
        ++pos;
        while (!eof() && peek() != '\n') {
            unsigned char c = static_cast<unsigned char>(peek());
            if (c == '\r' && peek(1) == '\n') break;
            if (isControl(c)) fail("controlChar", pos, {{"char", found(pos)}});
            ++pos;
        }
        comments.add(at(start), pos - start, kCommentHash);
    }
    // A line break here (LF or CRLF); false at anything else
    bool newline() {
        if (peek() == '\n') {
            ++pos;
            return true;
        }
        if (peek() == '\r' && peek(1) == '\n') {
            pos += 2;
            return true;
        }
        return false;
    }
    // White space, comments and line breaks (between statements, and inside an array)
    void skipBlank() {
        for (;;) {
            skipWs();
            if (peek() == '#') {
                comment();
                continue;
            }
            if (newline()) continue;
            if (peek() == '\r') fail("controlChar", pos, {{"char", found(pos)}});
            return;
        }
    }
    // A statement's end: white space, a comment, then a line break or the end
    void endOfLine(const char* after) {
        skipWs();
        if (peek() == '#') comment();
        if (eof() || newline()) return;
        fail("expectedNewline", pos, {{"after", after}, {"found", found(pos)}});
    }

    // ---- keys -------------------------------------------------------------------------------
    KeyPart simpleKey() {
        KeyPart k;
        k.off = at(pos);
        char c = peek();
        if (c == '"' || c == '\'') {
            if (peek(1) == c && peek(2) == c) {
                fail("expectedKey", pos, {{"found", "a multi-line string (a key is one line)"}});
            }
            size_t start = pos;
            k.style = c == '"' ? style::kDouble : style::kSingle;
            scanString(false, c == '"');
            k.len = at(pos) - k.off;
            k.name = toml::stringText(std::string_view(buf).substr(start, pos - start), k.style);
            return k;
        }
        size_t start = pos;
        while (!eof() && isBare(peek())) ++pos;
        if (pos == start) fail("expectedKey", pos, {{"found", found(pos)}});
        k.style = style::kPlain;
        k.len = pos - start;
        k.name = buf.substr(start, pos - start);
        return k;
    }

    std::vector<KeyPart> key() {
        std::vector<KeyPart> parts;
        for (;;) {
            parts.push_back(simpleKey());
            skipWs();
            if (peek() != '.') return parts;
            ++pos;
            skipWs();
        }
    }

    // ---- strings ----------------------------------------------------------------------------
    // From the opening quote to past the closing one(s); the text is read later from the range
    void scanString(bool multi, bool basic) {
        size_t start = pos;
        char q = basic ? '"' : '\'';
        pos += multi ? 3 : 1;
        for (;;) {
            if (eof()) fail("unterminatedString", start);
            unsigned char c = static_cast<unsigned char>(peek());
            if (c == static_cast<unsigned char>(q)) {
                if (!multi) {
                    ++pos;
                    return;
                }
                if (peek(1) == q && peek(2) == q) {
                    // Up to two more quotes belong to the string
                    size_t n = 3;
                    while (n < 5 && peek(n) == q) ++n;
                    pos += n;
                    return;
                }
                ++pos;
                continue;
            }
            if (c == '\n' || (c == '\r' && peek(1) == '\n')) {
                if (!multi) fail("unterminatedString", start);
                pos += c == '\r' ? 2 : 1;
                continue;
            }
            if (isControl(c)) fail("controlChar", pos, {{"char", found(pos)}});
            if (basic && c == '\\') {
                char e = peek(1);
                switch (e) {
                case 'b':
                case 't':
                case 'n':
                case 'f':
                case 'r':
                case '"':
                case '\\':
                    pos += 2;
                    continue;
                case 'u':
                case 'U': {
                    size_t n = e == 'u' ? 4 : 8;
                    uint32_t cp = 0;
                    for (size_t k = 0; k < n; ++k) {
                        char h = peek(2 + k);
                        if (!isHex(h))
                            fail("badEscape", pos, {{"escape", buf.substr(pos, 2 + k + 1)}});
                        cp = cp * 16 +
                             static_cast<uint32_t>(std::stoi(std::string(1, h), nullptr, 16));
                    }
                    if ((cp >= 0xD800 && cp <= 0xDFFF) || cp > 0x10FFFF) {
                        fail("badEscape", pos, {{"escape", buf.substr(pos, 2 + n)}});
                    }
                    pos += 2 + n;
                    continue;
                }
                default:
                    if (multi && (e == ' ' || e == '\t' || e == '\n' || e == '\r')) {
                        // A line-ending backslash: only white space to the line's end
                        size_t j = pos + 1;
                        while (j < buf.size() && (buf[j] == ' ' || buf[j] == '\t')) ++j;
                        if (j < buf.size() &&
                            (buf[j] == '\n' ||
                             (buf[j] == '\r' && j + 1 < buf.size() && buf[j + 1] == '\n'))) {
                            pos = j;
                            continue;
                        }
                    }
                    fail("badEscape", pos,
                         {{"escape", buf.substr(pos, std::min<size_t>(2, buf.size() - pos))}});
                }
            }
            ++pos;
        }
    }

    // ---- scalars ----------------------------------------------------------------------------
    bool digitsWithUnderscores(std::string_view s, bool (*ok)(char)) const {
        if (s.empty() || !ok(s.front()) || !ok(s.back())) return false;
        for (size_t i = 0; i < s.size(); ++i) {
            if (s[i] == '_') {
                if (!ok(s[i - 1]) || !ok(s[i + 1])) return false;
            } else if (!ok(s[i])) {
                return false;
            }
        }
        return true;
    }

    // An integer that fits 64 bits signed (TOML 1.0: anything else is an error)
    bool fits64(std::string_view digits, int radix, bool negative) const {
        // digits: no underscores, no prefix
        uint64_t limit = negative ? (uint64_t{1} << 63) : (uint64_t{1} << 63) - 1;
        uint64_t v = 0;
        for (char c : digits) {
            uint64_t d = static_cast<uint64_t>(isDigit(c) ? c - '0' : (c | 0x20) - 'a' + 10);
            if (v > (limit - d) / static_cast<uint64_t>(radix)) return false;
            v = v * static_cast<uint64_t>(radix) + d;
        }
        return true;
    }

    static bool dec(char c) { return isDigit(c); }
    static bool hex(char c) { return isHex(c); }
    static bool oct(char c) { return c >= '0' && c <= '7'; }
    static bool bin(char c) { return c == '0' || c == '1'; }

    // A number's text: an integer (true) or a float (false); refused when it's neither
    bool number(std::string_view t, size_t where, bool& nonFinite) {
        nonFinite = false;
        auto bad = [&]() { fail("badNumber", where, {{"text", std::string(t)}}); };
        std::string_view u = t;
        bool negative = false, sign = false;
        if (!u.empty() && (u[0] == '+' || u[0] == '-')) {
            negative = u[0] == '-';
            sign = true;
            u.remove_prefix(1);
        }
        if (u == "inf" || u == "nan") {
            nonFinite = true;
            return false;
        }
        if (u.size() > 2 && u[0] == '0' && (u[1] == 'x' || u[1] == 'o' || u[1] == 'b')) {
            if (sign) bad();
            bool (*ok)(char) = u[1] == 'x' ? hex : u[1] == 'o' ? oct : bin;
            std::string_view d = u.substr(2);
            if (!digitsWithUnderscores(d, ok)) bad();
            std::string plain;
            for (char c : d) {
                if (c != '_') plain += c;
            }
            if (!fits64(plain, u[1] == 'x' ? 16 : u[1] == 'o' ? 8 : 2, false)) {
                fail("integerRange", where, {{"text", std::string(t)}});
            }
            return true;
        }
        // The integer part: 0, or digits with no leading zero
        size_t i = 0;
        while (i < u.size() && (isDigit(u[i]) || u[i] == '_')) ++i;
        std::string_view intPart = u.substr(0, i);
        if (!digitsWithUnderscores(intPart, dec)) bad();
        if (intPart.size() > 1 && intPart[0] == '0') bad();
        if (i == u.size()) {
            std::string plain;
            for (char c : intPart) {
                if (c != '_') plain += c;
            }
            if (!fits64(plain, 10, negative))
                fail("integerRange", where, {{"text", std::string(t)}});
            return true;
        }
        // A float: a fraction, an exponent, or both
        if (u[i] == '.') {
            size_t f = ++i;
            while (i < u.size() && (isDigit(u[i]) || u[i] == '_')) ++i;
            if (!digitsWithUnderscores(u.substr(f, i - f), dec)) bad();
        }
        if (i < u.size() && (u[i] == 'e' || u[i] == 'E')) {
            ++i;
            if (i < u.size() && (u[i] == '+' || u[i] == '-')) ++i;
            size_t e = i;
            while (i < u.size() && (isDigit(u[i]) || u[i] == '_')) ++i;
            if (!digitsWithUnderscores(u.substr(e, i - e), dec)) bad();
        }
        if (i != u.size()) bad();
        return false;
    }

    static int num(std::string_view s, size_t i, size_t n) {
        int v = 0;
        for (size_t k = 0; k < n; ++k) {
            if (i + k >= s.size() || !isDigit(s[i + k])) return -1;
            v = v * 10 + (s[i + k] - '0');
        }
        return v;
    }

    // A date, a time, or both, as TOML 1.0 (RFC 3339) writes them: its kind, or 0
    uint16_t dateTime(std::string_view t) const {
        auto time = [&](size_t i, size_t& end) -> bool {
            int h = num(t, i, 2), m = num(t, i + 3, 2), s = num(t, i + 6, 2);
            if (h < 0 || m < 0 || s < 0 || t.size() < i + 8 || t[i + 2] != ':' || t[i + 5] != ':') {
                return false;
            }
            if (h > 23 || m > 59 || s > 60) return false;
            end = i + 8;
            if (end < t.size() && t[end] == '.') {
                size_t f = ++end;
                while (end < t.size() && isDigit(t[end])) ++end;
                if (end == f) return false;
            }
            return true;
        };
        if (t.size() >= 10 && t[4] == '-' && t[7] == '-') {
            int y = num(t, 0, 4), mo = num(t, 5, 2), d = num(t, 8, 2);
            if (y < 0 || mo < 1 || mo > 12 || d < 1) return 0;
            static const int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
            bool leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
            int most = days[mo - 1] + (mo == 2 && leap ? 1 : 0);
            if (d > most) return 0;
            if (t.size() == 10) return style::kLocalDate;
            if (t[10] != 'T' && t[10] != 't' && t[10] != ' ') return 0;
            size_t end;
            if (!time(11, end)) return 0;
            if (end == t.size()) return style::kLocalDateTime;
            if ((t[end] == 'Z' || t[end] == 'z') && end + 1 == t.size())
                return style::kOffsetDateTime;
            if (t[end] == '+' || t[end] == '-') {
                int oh = num(t, end + 1, 2), om = num(t, end + 4, 2);
                if (oh < 0 || om < 0 || end + 6 != t.size() || t[end + 3] != ':') return 0;
                if (oh > 23 || om > 59) return 0;
                return style::kOffsetDateTime;
            }
            return 0;
        }
        size_t end;
        if (time(0, end) && end == t.size()) return style::kLocalTime;
        return 0;
    }

    // A scalar value at pos: its node (not added yet)
    Node scalar() {
        Node n;
        n.state = State::Value;
        n.frozen = true;
        size_t start = pos;
        n.off = at(pos);
        char c = peek();
        if (c == '"' || c == '\'') {
            bool multi = peek(1) == c && peek(2) == c;
            bool basic = c == '"';
            scanString(multi, basic);
            n.kind = Kind::String;
            n.style = multi ? (basic ? style::kFolded : style::kLiteral)
                            : (basic ? style::kDouble : style::kSingle);
            n.end = at(pos);
            return n;
        }
        // A bare value: up to white space, a comma, a closing bracket, a comment or a line end;
        // a date and a time may have one space between them
        size_t i = pos;
        while (i < buf.size()) {
            char d = buf[i];
            if (d == ' ' || d == '\t' || d == ',' || d == ']' || d == '}' || d == '#' ||
                d == '\n' || d == '\r' || d == '=' || d == '[' || d == '{') {
                break;
            }
            ++i;
        }
        if (i < buf.size() && buf[i] == ' ' && i - pos == 10 && buf[pos + 4] == '-' &&
            i + 3 < buf.size() && isDigit(buf[i + 1]) && isDigit(buf[i + 2]) && buf[i + 3] == ':') {
            ++i;
            while (i < buf.size()) {
                char d = buf[i];
                if (d == ' ' || d == '\t' || d == ',' || d == ']' || d == '}' || d == '#' ||
                    d == '\n' || d == '\r') {
                    break;
                }
                ++i;
            }
        }
        std::string_view t = std::string_view(buf).substr(pos, i - pos);
        if (t.empty()) fail("expectedValue", pos, {{"found", found(pos)}});
        pos = i;
        n.end = at(pos);
        if (t == "true" || t == "false") {
            n.kind = t == "true" ? Kind::True : Kind::False;
            return n;
        }
        if (uint16_t d = dateTime(t)) {
            n.kind = Kind::String;
            n.style = static_cast<uint16_t>(d << style::kDateShift);
            return n;
        }
        bool looksDate = (t.size() >= 5 && isDigit(t[0]) && t[4] == '-' && isDigit(t[3])) ||
                         (t.size() >= 3 && isDigit(t[0]) && isDigit(t[1]) && t[2] == ':');
        if (looksDate) fail("badDate", start, {{"text", std::string(t)}});
        char f = t[0];
        if (!(isDigit(f) || f == '+' || f == '-' || f == 'i' || f == 'n')) {
            fail("expectedValue", start, {{"found", found(start)}});
        }
        bool nonFinite = false;
        bool integer = number(t, start, nonFinite);
        n.kind = Kind::Number;
        if (integer) n.flags |= kInteger;
        if (nonFinite) n.style |= style::kNonFinite;
        return n;
    }

    // ---- values: arrays and inline tables, without recursion --------------------------------
    struct VFrame {
        uint32_t node;
        bool inlineTable;
        int state; // array: 0 a value or ], 1 a comma or ]; inline: 0 a key or }, 1 a comma or }, 2
                   // a key
        std::vector<KeyPart> key; // inline: the key whose value comes next
    };

    // Puts `n` at `parts` under the table `t`: its dotted parents made (or reused when a dotted
    // key made them), the last part new
    uint32_t assign(uint32_t t, const std::vector<KeyPart>& parts, Node n, size_t where) {
        for (size_t k = 0; k + 1 < parts.size(); ++k) {
            const KeyPart& p = parts[k];
            uint32_t c = find(t, p.name);
            if (c == kNone) {
                c = add(t, makeTable(State::Dotted, &p, p.off, n.end), where);
            } else {
                Node& x = nodes[c];
                if (x.kind != Kind::Object) {
                    fail("notATable", where, {{"key", pathOf(c)}});
                }
                if (x.frozen) fail("inlineFrozen", where, {{"key", pathOf(c)}});
                if (x.state == State::Defined) fail("tableDefined", where, {{"key", pathOf(c)}});
                // A dotted key added to it: a header can't define it after this
                if (x.state == State::Implicit) x.state = State::Dotted;
            }
            nodes[c].end = std::max(nodes[c].end, n.end);
            t = c;
        }
        const KeyPart& last = parts.back();
        if (find(t, last.name) != kNone) {
            fail("duplicateKey", where, {{"key", pathPlus(t, last.name)}});
        }
        n.hasKey = true;
        n.name = last.name;
        n.keyOff = last.off;
        n.keyLen = last.len;
        n.keyStyle = last.style;
        return add(t, std::move(n), where);
    }

    void freeze(uint32_t n) {
        std::vector<uint32_t> todo{n};
        while (!todo.empty()) {
            uint32_t k = todo.back();
            todo.pop_back();
            nodes[k].frozen = true;
            for (uint32_t c : nodes[k].kids) todo.push_back(c);
        }
    }

    // A key/value pair's value, at pos: placed at `parts` under `t`
    void value(uint32_t t, const std::vector<KeyPart>& keyParts, size_t keyAt) {
        std::vector<VFrame> st;
        // Where the value goes: the top frame's (an array's next item, an inline table's key),
        // or the pair's own key
        auto place = [&](Node n) -> uint32_t {
            if (st.empty()) return assign(t, keyParts, std::move(n), keyAt);
            VFrame& f = st.back();
            if (!f.inlineTable) return add(f.node, std::move(n), pos);
            return assign(f.node, f.key, std::move(n), pos);
        };
        for (;;) {
            // A value
            if (peek() == '[' || peek() == '{') {
                bool tbl = peek() == '{';
                Node n;
                n.kind = tbl ? Kind::Object : Kind::Array;
                n.state = State::Value;
                n.frozen = !tbl; // an inline table freezes when it closes
                n.off = at(pos);
                n.end = at(pos + 1);
                uint32_t id = place(std::move(n));
                if (nodes[id].depth > opt.maxDepth) {
                    fail("limitDepth", pos, {{"limit", std::to_string(opt.maxDepth)}}, true);
                }
                ++pos;
                st.push_back(VFrame{id, tbl, 0, {}});
            } else {
                Node n = scalar();
                place(std::move(n));
                if (st.empty()) return;
                st.back().state = 1;
            }
            // The containers' commas and ends, until one wants a value
            for (;;) {
                VFrame& f = st.back();
                if (!f.inlineTable) {
                    skipBlank();
                    if (peek() == ']') {
                        ++pos;
                        nodes[f.node].end = at(pos);
                    } else if (f.state == 1) {
                        if (peek() != ',') {
                            if (eof())
                                fail("unclosedArray",
                                     static_cast<size_t>(nodes[f.node].off - base));
                            fail("expectedArrayEnd", pos, {{"found", found(pos)}});
                        }
                        ++pos;
                        f.state = 0;
                        continue;
                    } else {
                        if (eof())
                            fail("unclosedArray", static_cast<size_t>(nodes[f.node].off - base));
                        break; // a value
                    }
                } else {
                    skipWs();
                    if (peek() == '}' && f.state != 2) {
                        ++pos;
                        nodes[f.node].end = at(pos);
                        freeze(f.node);
                    } else if (f.state == 1) {
                        if (peek() != ',') {
                            if (eof() || peek() == '\n' || peek() == '\r') {
                                fail("unclosedInline",
                                     static_cast<size_t>(nodes[f.node].off - base));
                            }
                            fail("expectedInlineEnd", pos, {{"found", found(pos)}});
                        }
                        ++pos;
                        f.state = 2;
                        continue;
                    } else {
                        if (eof() || peek() == '\n' || peek() == '\r') {
                            fail("unclosedInline", static_cast<size_t>(nodes[f.node].off - base));
                        }
                        f.key = key();
                        skipWs();
                        if (peek() != '=') {
                            fail("expectedEquals", pos,
                                 {{"key", f.key.back().name}, {"found", found(pos)}});
                        }
                        ++pos;
                        skipWs();
                        f.state = 1;
                        break; // a value
                    }
                }
                // The container is closed: it was the value of the frame below, or of the pair
                st.pop_back();
                if (st.empty()) return;
                st.back().state = 1;
            }
        }
    }

    // ---- statements -------------------------------------------------------------------------
    void closeSection() {
        if (section == kNone) return;
        Node& n = nodes[section];
        if (sectionEnd > n.off) n.end = std::max(n.end, sectionEnd);
        // An array of tables ends where its last table does
        if (n.parent != kNone && nodes[n.parent].state == State::Aot) {
            nodes[n.parent].end = std::max(nodes[n.parent].end, n.end);
        }
    }

    void header() {
        size_t start = pos;
        bool aot = peek(1) == '[';
        pos += aot ? 2 : 1;
        skipWs();
        std::vector<KeyPart> parts = key();
        skipWs();
        if (aot) {
            if (peek() != ']' || peek(1) != ']')
                fail("badHeader", pos, {{"close", "]]"}, {"found", found(pos)}});
            pos += 2;
        } else {
            if (peek() != ']') fail("badHeader", pos, {{"close", "]"}, {"found", found(pos)}});
            ++pos;
        }
        uint64_t headerEnd = at(pos);
        endOfLine("the table header");
        closeSection();
        uint32_t t = 0;
        for (size_t k = 0; k + 1 < parts.size(); ++k) {
            const KeyPart& p = parts[k];
            uint32_t c = find(t, p.name);
            if (c == kNone) {
                c = add(t, makeTable(State::Implicit, &p, p.off, headerEnd), start);
            } else if (nodes[c].kind == Kind::Array && nodes[c].state == State::Aot) {
                c = nodes[c].kids.back();
            } else if (nodes[c].kind != Kind::Object) {
                fail("notATable", start, {{"key", pathOf(c)}});
            } else if (nodes[c].frozen) {
                fail("inlineFrozen", start, {{"key", pathOf(c)}});
            }
            t = c;
        }
        const KeyPart& last = parts.back();
        uint32_t c = find(t, last.name);
        if (!aot) {
            if (c == kNone) {
                c = add(t, makeTable(State::Defined, &last, last.off, headerEnd), start);
            } else {
                Node& x = nodes[c];
                if (x.kind == Kind::Object && !x.frozen && x.state == State::Implicit) {
                    // Made as another header's parent, defined now: its range is its own section
                    x.state = State::Defined;
                    x.keyOff = last.off;
                    x.keyLen = last.len;
                    x.keyStyle = last.style;
                    x.off = last.off;
                    x.end = headerEnd;
                } else if (x.kind == Kind::Object && x.frozen) {
                    fail("inlineFrozen", start, {{"key", pathOf(c)}});
                } else if (x.kind == Kind::Object) {
                    fail("duplicateTable", start, {{"key", pathOf(c)}});
                } else {
                    fail("notATable", start, {{"key", pathOf(c)}});
                }
            }
            table = section = c;
        } else {
            if (c == kNone) {
                Node a;
                a.kind = Kind::Array;
                a.state = State::Aot;
                a.hasKey = true;
                a.name = last.name;
                a.keyOff = last.off;
                a.keyLen = last.len;
                a.keyStyle = last.style;
                a.off = last.off;
                a.end = headerEnd;
                c = add(t, std::move(a), start);
            } else if (!(nodes[c].kind == Kind::Array && nodes[c].state == State::Aot)) {
                fail(nodes[c].kind == Kind::Array ? "appendToStatic" : "duplicateTable", start,
                     {{"key", pathOf(c)}});
            }
            uint32_t e = add(c, makeTable(State::Defined, nullptr, at(start), headerEnd), start);
            table = section = e;
        }
        sectionEnd = headerEnd;
    }

    void keyValue() {
        size_t start = pos;
        std::vector<KeyPart> parts = key();
        skipWs();
        if (peek() != '=')
            fail("expectedEquals", pos, {{"key", parts.back().name}, {"found", found(pos)}});
        ++pos;
        skipWs();
        if (eof() || peek() == '\n' || peek() == '\r' || peek() == '#') {
            fail("expectedValue", pos, {{"found", found(pos)}});
        }
        value(table, parts, start);
        sectionEnd = at(pos);
        endOfLine("the value");
    }

    // Statements until about `bytes` of the input are read; true at its end
    bool parse(uint64_t bytes) {
        size_t until = bytes >= buf.size() - pos ? buf.size() : pos + static_cast<size_t>(bytes);
        for (;;) {
            skipBlank();
            if (eof()) {
                closeSection();
                return true;
            }
            if (peek() == '[')
                header();
            else
                keyValue();
            if (pos >= until) return false;
        }
    }

    // ---- items ------------------------------------------------------------------------------
    void writeItem(const Item& it) {
        uint8_t b[kItemSize];
        encodeItem(it, b);
        pending.insert(pending.end(), b, b + kItemSize);
        ++written;
        if (pending.size() >= 64 * 1024) flush();
    }
    void flush() {
        if (pending.empty()) return;
        out.write(pending.data(), pending.size());
        pending.clear();
    }

    Item itemOf(uint32_t id) const {
        const Node& n = nodes[id];
        Item it;
        it.kind = n.kind;
        it.flags = n.flags;
        it.style = n.style;
        it.offset = n.off;
        it.length = n.end > n.off ? n.end - n.off : 0;
        if (n.hasKey && n.parent != kNone && nodes[n.parent].kind == Kind::Object) {
            uint64_t keyAt = std::min(n.keyOff, n.off);
            it.keyDelta = static_cast<uint32_t>(n.off - keyAt);
            it.keyLength = static_cast<uint32_t>(n.keyLen);
            it.style = static_cast<uint16_t>(it.style | (n.keyStyle << style::kKeyShift));
            if (n.keyOff > n.off) {
                // A name after its value can't be written: the value starts at its name
                it.offset = n.keyOff;
                it.length = n.end > n.keyOff ? n.end - n.keyOff : 0;
                it.keyDelta = 0;
            }
        }
        return it;
    }

    // About `steps` items more; true when the root is written
    bool write(uint64_t steps) {
        if (wstack.empty() && written == 0) {
            wstack.push_back(WFrame{0});
            deepest = 1;
        }
        while (steps--) {
            WFrame& f = wstack.back();
            const Node& n = nodes[f.node];
            if (f.next < n.kids.size()) {
                uint32_t c = n.kids[f.next++];
                if (!nodes[c].kids.empty()) {
                    wstack.push_back(WFrame{c});
                    deepest = std::max<uint32_t>(deepest, static_cast<uint32_t>(wstack.size()));
                } else {
                    f.items.push_back(itemOf(c));
                }
                continue;
            }
            uint32_t first = static_cast<uint32_t>(written);
            for (const Item& k : f.items) writeItem(k);
            Item self = itemOf(f.node);
            self.count = static_cast<uint32_t>(f.items.size());
            self.first = f.items.empty() ? 0 : first;
            uint32_t id = f.node;
            wstack.pop_back();
            if (wstack.empty()) {
                if (id == 0) {
                    self.keyDelta = self.keyLength = 0;
                    rootIndex = written;
                    writeItem(self);
                    flush();
                    return true;
                }
            } else {
                wstack.back().items.push_back(self);
            }
        }
        flush();
        return false;
    }
};

TomlIndexer::TomlIndexer(const Rope& input, ChunkSink& out, TomlOptions opt)
    : impl_(std::make_unique<Impl>(input, out, opt)) {}

TomlIndexer::~TomlIndexer() = default;

uint64_t TomlIndexer::position() const {
    // Of the input's size: the copy is its first third, the parse its second, the writing its last
    const Impl& x = *impl_;
    uint64_t size = x.in.size();
    switch (x.phase) {
    case Impl::Phase::Copy:
        return x.copied / 3;
    case Impl::Phase::Parse:
        return size / 3 + (x.base + x.pos) / 3;
    case Impl::Phase::Write:
        return 2 * (size / 3) + (x.items ? (size / 3) * x.written / (x.items + 1) : 0);
    default:
        return size;
    }
}

namespace {

size_t utf8Length(const std::string& s, size_t i) {
    uint8_t c = static_cast<uint8_t>(s[i]);
    if (c < 0x80) return 1;
    size_t n;
    uint8_t lo = 0x80, hi = 0xBF;
    if (c >= 0xC2 && c <= 0xDF) {
        n = 2;
    } else if (c >= 0xE0 && c <= 0xEF) {
        n = 3;
        if (c == 0xE0) lo = 0xA0;
        if (c == 0xED) hi = 0x9F;
    } else if (c >= 0xF0 && c <= 0xF4) {
        n = 4;
        if (c == 0xF0) lo = 0x90;
        if (c == 0xF4) hi = 0x8F;
    } else {
        return 0;
    }
    if (i + n > s.size()) return 0;
    for (size_t k = 1; k < n; ++k) {
        uint8_t d = static_cast<uint8_t>(s[i + k]);
        if (d < (k == 1 ? lo : 0x80) || d > (k == 1 ? hi : 0xBF)) return 0;
    }
    return n;
}

} // namespace

bool TomlIndexer::step(uint64_t bytes) {
    Impl& x = *impl_;
    uint64_t size = x.in.size();
    if (x.phase == Impl::Phase::Copy) {
        if (x.copied == 0 && size > 0) {
            uint8_t head[4] = {1, 1, 1, 1};
            size_t n = static_cast<size_t>(std::min<uint64_t>(4, size));
            x.in.read(0, n, head);
            auto bom = [&](const char* name) { x.fail("notUtf8Bom", 0, {{"encoding", name}}); };
            if (n >= 4 && head[0] == 0 && head[1] == 0 && head[2] == 0xFE && head[3] == 0xFF)
                bom("UTF-32BE");
            if (n >= 4 && head[0] == 0xFF && head[1] == 0xFE && head[2] == 0 && head[3] == 0)
                bom("UTF-32LE");
            if (n >= 2 && head[0] == 0xFE && head[1] == 0xFF) bom("UTF-16BE");
            if (n >= 2 && head[0] == 0xFF && head[1] == 0xFE) bom("UTF-16LE");
            auto zeros = [&](const char* name) { x.fail("notUtf8Zeros", 0, {{"encoding", name}}); };
            if (n >= 4 && head[0] == 0 && head[1] == 0 && head[2] == 0) zeros("UTF-32BE");
            if (n >= 4 && head[1] == 0 && head[2] == 0 && head[3] == 0) zeros("UTF-32LE");
            if (n >= 2 && head[0] == 0) zeros("UTF-16BE");
            if (n >= 2 && head[1] == 0) zeros("UTF-16LE");
            if (n >= 3 && head[0] == 0xEF && head[1] == 0xBB && head[2] == 0xBF) x.base = 3;
            x.copied = x.base;
            x.buf.reserve(static_cast<size_t>(size - x.base));
        }
        if (x.copied < size) {
            uint64_t take = std::min<uint64_t>(std::max<uint64_t>(bytes, 4096), size - x.copied);
            size_t from = x.buf.size();
            x.buf.resize(from + static_cast<size_t>(take));
            x.in.read(x.copied, static_cast<size_t>(take),
                      reinterpret_cast<uint8_t*>(x.buf.data() + from));
            x.copied += take;
            if (x.copied < size) return false;
        }
        // UTF-8, and no NUL (a control character outside a string is refused as found)
        for (size_t i = 0; i < x.buf.size();) {
            if (static_cast<uint8_t>(x.buf[i]) < 0x80) {
                ++i;
                continue;
            }
            size_t n = utf8Length(x.buf, i);
            if (!n) x.fail("badUtf8", i);
            i += n;
        }
        Node root;
        root.kind = Kind::Object;
        root.state = State::Defined;
        root.off = x.base;
        root.end = x.base + x.buf.size();
        x.nodes.push_back(std::move(root));
        x.table = x.section = 0;
        x.sectionEnd = x.base;
        x.phase = Impl::Phase::Parse;
        return false;
    }
    if (x.phase == Impl::Phase::Parse) {
        if (!x.parse(std::max<uint64_t>(bytes, 1))) return false;
        // The root's range: the input, its trailing white space left out
        Node& r = x.nodes[0];
        r.end = x.base + x.buf.size();
        x.phase = Impl::Phase::Write;
        return false;
    }
    if (x.phase == Impl::Phase::Write) {
        uint64_t steps = std::max<uint64_t>(bytes / 32, 64);
        if (!x.write(steps)) return false;
        x.phase = Impl::Phase::Done;
    }
    return true;
}

void TomlIndexer::finish() {
    Impl& x = *impl_;
    while (x.phase != Impl::Phase::Done) step(UINT64_MAX);
    Trailer t;
    t.format = kFormatToml;
    t.itemCount = x.written;
    t.root = x.rootIndex;
    t.itemsOffset = x.in.size();
    t.maxDepth = x.deepest;
    // The comment table, after the items (task 127)
    x.comments.writeTable(x.out);
    t.comments = x.comments.size();
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    x.out.write(tr, sizeof tr);
}

const CommentList& TomlIndexer::comments() const {
    return impl_->comments;
}

} // namespace bineye::record
