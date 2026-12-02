#include "jsonpath.h"
#include "core/floats.h"

#include "text/regex.h"

#include <re2/re2.h>

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstring>
#include <map>
#include <optional>

namespace bineye::jsonpath {

namespace {

constexpr int64_t kMaxSafe = 9007199254740991; // 2^53 - 1 (RFC 9535 2.1: I-JSON's range)
constexpr int kMaxNesting = 64;                // parentheses, filters and calls inside each other

// ---- the query's tree --------------------------------------------------------------------------

enum class FnType { Value, Logical, Nodes };

struct Expr;

enum class SelKind { Name, Wildcard, Index, Slice, Filter };

struct Selector {
    SelKind kind = SelKind::Name;
    std::string name; // Name: decoded
    int64_t index = 0;
    std::optional<int64_t> start, end;
    int64_t step = 1;
    std::shared_ptr<Expr> filter;
};

Selector wildcard() {
    Selector s;
    s.kind = SelKind::Wildcard;
    return s;
}

struct Segment {
    bool descendant = false;
    std::vector<Selector> selectors;
    bool singular = false; // a child segment of one name or index (RFC 9535 2.3.5.1)
};

struct Literal {
    enum class T { Null, True, False, Number, String } t = T::Null;
    double num = 0;
    std::string str;
};

enum class ExprKind { Or, And, Not, Compare, Test, Func, Literal, Query };

} // namespace

struct Query {
    bool relative = false;
    std::vector<Segment> segments;
    bool singular() const {
        for (auto& s : segments) {
            if (!s.singular) return false;
        }
        return true;
    }
};

namespace {

struct Expr {
    ExprKind kind = ExprKind::Literal;
    std::vector<std::shared_ptr<Expr>> kids;
    std::string op; // a comparison's
    Literal lit;
    std::shared_ptr<Query> query;
    std::string fn; // a function's name
    FnType type = FnType::Logical;
};

// ---- the parser ---------------------------------------------------------------------------------

class Parser {
public:
    explicit Parser(std::string_view s) : s_(s) {}

    std::shared_ptr<Query> query() {
        checkUtf8();
        if (s_.empty()) fail("pathEmpty", 0, {});
        if (s_[0] != '$') fail("pathRoot", 0, {{"found", found(0)}});
        p_ = 1;
        auto q = std::make_shared<Query>();
        segments(*q);
        if (p_ != s_.size()) expected("a segment (`.name`, `[...]` or `..`)");
        return q;
    }

private:
    [[noreturn]] void fail(const std::string& name, size_t pos,
                           std::vector<std::pair<std::string, std::string>> values) {
        PathError e;
        e.name = name;
        e.pos = pos;
        e.values = std::move(values);
        throw e;
    }
    [[noreturn]] void expected(const std::string& what) {
        fail("pathExpected", p_, {{"expected", what}, {"found", found(p_)}});
    }

    std::string found(size_t at) const {
        if (at >= s_.size()) return "the end";
        unsigned char c = static_cast<unsigned char>(s_[at]);
        if (c < 0x20) {
            static const char* hex = "0123456789ABCDEF";
            return std::string("U+00") + hex[c >> 4] + hex[c & 15];
        }
        size_t n = c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4;
        return "`" + std::string(s_.substr(at, n)) + "`";
    }

    void checkUtf8() {
        for (size_t i = 0; i < s_.size();) {
            unsigned char c = static_cast<unsigned char>(s_[i]);
            size_t n = c < 0x80                   ? 1
                       : (c >= 0xC2 && c <= 0xDF) ? 2
                       : (c >= 0xE0 && c <= 0xEF) ? 3
                       : (c >= 0xF0 && c <= 0xF4) ? 4
                                                  : 0;
            if (!n || i + n > s_.size()) fail("pathBadUtf8", i, {});
            for (size_t k = 1; k < n; ++k) {
                unsigned char d = static_cast<unsigned char>(s_[i + k]);
                unsigned char lo = 0x80, hi = 0xBF;
                if (k == 1 && c == 0xE0) lo = 0xA0;
                if (k == 1 && c == 0xED) hi = 0x9F;
                if (k == 1 && c == 0xF0) lo = 0x90;
                if (k == 1 && c == 0xF4) hi = 0x8F;
                if (d < lo || d > hi) fail("pathBadUtf8", i, {});
            }
            i += n;
        }
    }

    bool at(char c) const { return p_ < s_.size() && s_[p_] == c; }
    bool atStr(std::string_view t) const { return s_.substr(p_, t.size()) == t; }
    bool ws() const {
        return p_ < s_.size() &&
               (s_[p_] == ' ' || s_[p_] == '\t' || s_[p_] == '\n' || s_[p_] == '\r');
    }
    void skipWs() {
        while (ws()) ++p_;
    }
    void expect(char c, const char* shown) {
        if (!at(c)) expected(shown);
        ++p_;
    }

    static bool alpha(unsigned char c) { return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'); }
    static bool digit(unsigned char c) { return c >= '0' && c <= '9'; }
    bool nameFirst() const {
        if (p_ >= s_.size()) return false;
        unsigned char c = static_cast<unsigned char>(s_[p_]);
        return alpha(c) || c == '_' || c >= 0x80;
    }
    bool nameChar() const {
        return nameFirst() || (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_])));
    }

    std::string shorthand() {
        if (!nameFirst()) expected("a name");
        size_t b = p_;
        while (nameChar()) {
            unsigned char c = static_cast<unsigned char>(s_[p_]);
            p_ += c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4;
        }
        return std::string(s_.substr(b, p_ - b));
    }

    void segments(Query& q) {
        for (;;) {
            size_t save = p_;
            skipWs();
            if (at('.') || at('[')) {
                segment(q);
                continue;
            }
            p_ = save; // whitespace not followed by a segment isn't the query's
            return;
        }
    }

    void segment(Query& q) {
        Segment seg;
        if (atStr("..")) {
            p_ += 2;
            seg.descendant = true;
            if (at('[')) {
                bracketed(seg);
            } else if (at('*')) {
                ++p_;
                seg.selectors.push_back(wildcard());
            } else {
                Selector sel;
                sel.name = shorthand();
                seg.selectors.push_back(std::move(sel));
            }
        } else if (at('.')) {
            ++p_;
            if (at('*')) {
                ++p_;
                seg.selectors.push_back(wildcard());
            } else {
                Selector sel;
                sel.name = shorthand();
                seg.selectors.push_back(std::move(sel));
                seg.singular = true;
            }
        } else {
            bracketed(seg);
        }
        q.segments.push_back(std::move(seg));
    }

    void bracketed(Segment& seg) {
        size_t open = p_;
        expect('[', "`[`");
        bool spaced = ws();
        skipWs();
        for (;;) {
            seg.selectors.push_back(selector());
            size_t before = p_;
            skipWs();
            spaced = spaced || p_ != before;
            if (at(',')) {
                ++p_;
                skipWs();
                continue;
            }
            if (at(']')) {
                ++p_;
                break;
            }
            expected("`,` or `]`");
        }
        (void)open;
        // A singular query's segment: one name or index, with nothing around it
        seg.singular =
            !seg.descendant && seg.selectors.size() == 1 && !spaced &&
            (seg.selectors[0].kind == SelKind::Name || seg.selectors[0].kind == SelKind::Index);
    }

    Selector selector() {
        Selector sel;
        if (at('\'') || at('"')) {
            sel.kind = SelKind::Name;
            sel.name = stringLiteral();
            return sel;
        }
        if (at('*')) {
            ++p_;
            sel.kind = SelKind::Wildcard;
            return sel;
        }
        if (at('?')) {
            ++p_;
            skipWs();
            sel.kind = SelKind::Filter;
            sel.filter = logicalOr(0);
            return sel;
        }
        // An index or a slice
        std::optional<int64_t> first;
        if (at('-') || (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_]))))
            first = integer();
        skipWsIfSlice();
        if (!at(':')) {
            if (!first) expected("a selector (a name in quotes, `*`, an index, a slice or `?`)");
            sel.kind = SelKind::Index;
            sel.index = *first;
            return sel;
        }
        sel.kind = SelKind::Slice;
        sel.start = first;
        ++p_; // the first ':'
        skipWs();
        if (at('-') || (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_])))) {
            sel.end = integer();
            skipWs();
        }
        if (at(':')) {
            ++p_;
            skipWs();
            if (at('-') || (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_]))))
                sel.step = integer();
        }
        return sel;
    }

    void skipWsIfSlice() {
        size_t save = p_;
        skipWs();
        if (!at(':')) p_ = save;
    }

    int64_t integer() {
        size_t b = p_;
        bool neg = at('-');
        if (neg) ++p_;
        if (p_ >= s_.size() || !digit(static_cast<unsigned char>(s_[p_]))) expected("a digit");
        size_t d = p_;
        while (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_]))) ++p_;
        std::string_view digits = s_.substr(d, p_ - d);
        std::string text(s_.substr(b, p_ - b));
        if ((digits.size() > 1 && digits[0] == '0') || (neg && digits == "0")) {
            fail("pathBadIndex", b, {{"text", text}});
        }
        if (digits.size() > 16) fail("pathBadIndex", b, {{"text", text}});
        int64_t v = 0;
        std::from_chars(digits.data(), digits.data() + digits.size(), v); // an integer (floats.h)
        if (v > kMaxSafe) fail("pathBadIndex", b, {{"text", text}});
        return neg ? -v : v;
    }

    // A string literal, '...' or "...", decoded (RFC 9535 2.3.1.1)
    std::string stringLiteral() {
        char q = s_[p_++];
        std::string out;
        for (;;) {
            if (p_ >= s_.size()) expected(q == '\'' ? "`'`" : "`\"`");
            unsigned char c = static_cast<unsigned char>(s_[p_]);
            if (c == static_cast<unsigned char>(q)) {
                ++p_;
                return out;
            }
            if (c < 0x20) fail("pathBadString", p_, {{"char", found(p_)}});
            if (c != '\\') {
                out += static_cast<char>(c);
                ++p_;
                continue;
            }
            size_t esc = p_;
            ++p_;
            if (p_ >= s_.size()) fail("pathBadEscape", esc, {{"escape", "\\"}});
            char e = s_[p_++];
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
            case '/':
                out += '/';
                break;
            case '\\':
                out += '\\';
                break;
            case 'u': {
                uint32_t cp = hex4(esc);
                if (cp >= 0xDC00 && cp <= 0xDFFF)
                    fail("pathBadEscape", esc, {{"escape", std::string(s_.substr(esc, 6))}});
                if (cp >= 0xD800 && cp <= 0xDBFF) {
                    if (!atStr("\\u"))
                        fail("pathBadEscape", esc, {{"escape", std::string(s_.substr(esc, 6))}});
                    size_t lowAt = p_;
                    p_ += 2;
                    uint32_t lo = hex4(lowAt);
                    if (lo < 0xDC00 || lo > 0xDFFF)
                        fail("pathBadEscape", lowAt,
                             {{"escape", std::string(s_.substr(lowAt, 6))}});
                    cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                }
                putUtf8(out, cp);
                break;
            }
            default:
                if (e == q) {
                    out += e;
                    break;
                }
                fail("pathBadEscape", esc, {{"escape", std::string("\\") + e}});
            }
        }
    }

    uint32_t hex4(size_t esc) {
        uint32_t v = 0;
        for (int i = 0; i < 4; ++i) {
            if (p_ >= s_.size())
                fail("pathBadEscape", esc, {{"escape", std::string(s_.substr(esc))}});
            char c = s_[p_];
            int h = (c >= '0' && c <= '9')   ? c - '0'
                    : (c >= 'a' && c <= 'f') ? c - 'a' + 10
                    : (c >= 'A' && c <= 'F') ? c - 'A' + 10
                                             : -1;
            if (h < 0)
                fail("pathBadEscape", esc, {{"escape", std::string(s_.substr(esc, p_ - esc + 1))}});
            v = (v << 4) | static_cast<uint32_t>(h);
            ++p_;
        }
        return v;
    }

    static void putUtf8(std::string& out, uint32_t cp) {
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

    // ---- filter expressions (RFC 9535 2.3.5.1) ----

    void deeper(int depth) {
        if (depth > kMaxNesting) fail("pathTooDeep", p_, {{"limit", std::to_string(kMaxNesting)}});
    }

    std::shared_ptr<Expr> logicalOr(int depth) {
        deeper(depth);
        auto left = logicalAnd(depth);
        for (;;) {
            size_t save = p_;
            skipWs();
            if (!atStr("||")) {
                p_ = save;
                return left;
            }
            p_ += 2;
            skipWs();
            auto e = std::make_shared<Expr>();
            e->kind = ExprKind::Or;
            e->kids = {left, logicalAnd(depth)};
            left = e;
        }
    }

    std::shared_ptr<Expr> logicalAnd(int depth) {
        auto left = basic(depth);
        for (;;) {
            size_t save = p_;
            skipWs();
            if (!atStr("&&")) {
                p_ = save;
                return left;
            }
            p_ += 2;
            skipWs();
            auto e = std::make_shared<Expr>();
            e->kind = ExprKind::And;
            e->kids = {left, basic(depth)};
            left = e;
        }
    }

    std::shared_ptr<Expr> basic(int depth) {
        if (at('!')) {
            size_t bang = p_;
            ++p_;
            skipWs();
            auto e = std::make_shared<Expr>();
            e->kind = ExprKind::Not;
            if (at('(')) {
                e->kids = {paren(depth)};
                return e;
            }
            auto t = primary(depth);
            if (t->kind == ExprKind::Literal) fail("pathNotTest", bang, {});
            e->kids = {test(t, bang)};
            return e;
        }
        if (at('(')) return paren(depth);
        size_t start = p_;
        auto left = primary(depth);
        size_t save = p_;
        skipWs();
        static const char* ops[] = {"==", "!=", "<=", ">=", "<", ">"};
        for (const char* op : ops) {
            if (atStr(op)) {
                p_ += std::strlen(op);
                skipWs();
                size_t rightAt = p_;
                auto right = primary(depth);
                comparable(*left, start);
                comparable(*right, rightAt);
                auto e = std::make_shared<Expr>();
                e->kind = ExprKind::Compare;
                e->op = op;
                e->kids = {left, right};
                return e;
            }
        }
        p_ = save;
        return test(left, start);
    }

    std::shared_ptr<Expr> paren(int depth) {
        ++p_; // '('
        skipWs();
        auto inner = logicalOr(depth + 1);
        skipWs();
        expect(')', "`)`");
        return inner;
    }

    // A primary used as a test: a query (any), or a function of LogicalType or NodesType
    std::shared_ptr<Expr> test(const std::shared_ptr<Expr>& e, size_t at) {
        if (e->kind == ExprKind::Query) {
            auto t = std::make_shared<Expr>();
            t->kind = ExprKind::Test;
            t->kids = {e};
            return t;
        }
        if (e->kind == ExprKind::Func) {
            if (e->type == FnType::Value) fail("pathNotTest", at, {{"name", e->fn}});
            return e;
        }
        fail("pathNotTest", at, {});
    }

    // A comparable: a literal, a singular query, or a function of ValueType
    void comparable(const Expr& e, size_t at) {
        if (e.kind == ExprKind::Literal) return;
        if (e.kind == ExprKind::Query) {
            if (!e.query->singular()) fail("pathNotSingular", at, {});
            return;
        }
        if (e.kind == ExprKind::Func && e.type == FnType::Value) return;
        fail("pathNotComparable", at, {{"name", e.fn}});
    }

    // A literal, a query (@ or $), or a function call
    std::shared_ptr<Expr> primary(int depth) {
        auto e = std::make_shared<Expr>();
        if (at('@') || at('$')) {
            e->kind = ExprKind::Query;
            e->query = std::make_shared<Query>();
            e->query->relative = at('@');
            ++p_;
            segments(*e->query);
            return e;
        }
        if (at('\'') || at('"')) {
            e->kind = ExprKind::Literal;
            e->lit.t = Literal::T::String;
            e->lit.str = stringLiteral();
            return e;
        }
        if (at('-') || (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_])))) {
            e->kind = ExprKind::Literal;
            e->lit.t = Literal::T::Number;
            e->lit.num = number();
            return e;
        }
        if (p_ < s_.size() && s_[p_] >= 'a' && s_[p_] <= 'z') {
            size_t b = p_;
            while (p_ < s_.size() && ((s_[p_] >= 'a' && s_[p_] <= 'z') ||
                                      digit(static_cast<unsigned char>(s_[p_])) || s_[p_] == '_')) {
                ++p_;
            }
            std::string word(s_.substr(b, p_ - b));
            if (at('(')) return call(word, b, depth);
            if (word == "true" || word == "false" || word == "null") {
                e->kind = ExprKind::Literal;
                e->lit.t = word == "true"    ? Literal::T::True
                           : word == "false" ? Literal::T::False
                                             : Literal::T::Null;
                return e;
            }
            p_ = b;
            expected("a value, a query or a function");
        }
        expected("a value, a query or a function");
    }

    double number() {
        size_t b = p_;
        if (at('-')) ++p_;
        if (at('0')) {
            ++p_;
        } else if (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_]))) {
            while (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_]))) ++p_;
        } else {
            expected("a digit");
        }
        if (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_]))) {
            fail("pathBadNumber", b, {{"text", std::string(s_.substr(b, p_ - b + 1))}});
        }
        if (at('.')) {
            ++p_;
            if (!(p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_])))) expected("a digit");
            while (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_]))) ++p_;
        }
        if (at('e') || at('E')) {
            ++p_;
            if (at('+') || at('-')) ++p_;
            if (!(p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_])))) expected("a digit");
            while (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_]))) ++p_;
        }
        double d = 0;
        std::string text(s_.substr(b, p_ - b));
        auto r = floats::parse(text.data(), text.data() + text.size(), d);
        if (r.ec == std::errc::result_out_of_range)
            d = text.find_first_of("eE") != std::string::npos &&
                        text.find("e-") != std::string::npos
                    ? 0.0
                    : HUGE_VAL;
        return d;
    }

    std::shared_ptr<Expr> call(const std::string& name, size_t at0, int depth) {
        deeper(depth + 1);
        struct Sig {
            FnType result;
            std::vector<FnType> params;
        };
        static const std::map<std::string, Sig> sigs = {
            {"length", {FnType::Value, {FnType::Value}}},
            {"count", {FnType::Value, {FnType::Nodes}}},
            {"value", {FnType::Value, {FnType::Nodes}}},
            {"match", {FnType::Logical, {FnType::Value, FnType::Value}}},
            {"search", {FnType::Logical, {FnType::Value, FnType::Value}}},
        };
        auto it = sigs.find(name);
        if (it == sigs.end()) fail("pathUnknownFunction", at0, {{"name", name}});
        auto e = std::make_shared<Expr>();
        e->kind = ExprKind::Func;
        e->fn = name;
        e->type = it->second.result;
        ++p_; // '('
        skipWs();
        if (!at(')')) {
            for (;;) {
                size_t argAt = p_;
                auto a = argument(depth + 1);
                size_t i = e->kids.size();
                if (i < it->second.params.size())
                    checkArgument(*a, it->second.params[i], name, i, argAt);
                e->kids.push_back(a);
                skipWs();
                if (at(',')) {
                    ++p_;
                    skipWs();
                    continue;
                }
                break;
            }
        }
        expect(')', "`,` or `)`");
        if (e->kids.size() != it->second.params.size()) {
            fail("pathFunctionArgs", at0,
                 {{"name", name}, {"count", std::to_string(it->second.params.size())}});
        }
        return e;
    }

    // A function's argument: a literal, a query, a function, or a logical expression
    std::shared_ptr<Expr> argument(int depth) {
        size_t save = p_;
        // A literal alone (not the start of a comparison)
        if (at('\'') || at('"') || at('-') ||
            (p_ < s_.size() && digit(static_cast<unsigned char>(s_[p_]))) || atStr("true") ||
            atStr("false") || atStr("null")) {
            auto lit = primary(depth);
            size_t after = p_;
            skipWs();
            if (lit->kind == ExprKind::Literal && (at(',') || at(')'))) {
                p_ = after;
                return lit;
            }
            p_ = save;
        }
        // A query or a function alone stays itself; anything else is a logical expression
        if (at('@') || at('$') || (p_ < s_.size() && s_[p_] >= 'a' && s_[p_] <= 'z')) {
            auto prim = primary(depth);
            size_t after = p_;
            skipWs();
            if (at(',') || at(')')) {
                p_ = after;
                return prim;
            }
            p_ = save;
        }
        return logicalOr(depth);
    }

    void checkArgument(const Expr& a, FnType want, const std::string& fn, size_t index, size_t at) {
        bool ok = false;
        switch (want) {
        case FnType::Value:
            ok = a.kind == ExprKind::Literal ||
                 (a.kind == ExprKind::Query && a.query->singular()) ||
                 (a.kind == ExprKind::Func && a.type == FnType::Value);
            break;
        case FnType::Logical:
            ok = a.kind == ExprKind::Query || a.kind == ExprKind::Or || a.kind == ExprKind::And ||
                 a.kind == ExprKind::Not || a.kind == ExprKind::Compare ||
                 a.kind == ExprKind::Test || (a.kind == ExprKind::Func && a.type != FnType::Value);
            break;
        case FnType::Nodes:
            ok = a.kind == ExprKind::Query || (a.kind == ExprKind::Func && a.type == FnType::Nodes);
            break;
        }
        if (!ok) {
            fail("pathArgumentType", at,
                 {{"name", fn},
                  {"index", std::to_string(index + 1)},
                  {"want", want == FnType::Value   ? "a value"
                           : want == FnType::Nodes ? "a query"
                                                   : "a test"}});
        }
    }

    std::string_view s_;
    size_t p_ = 0;
};

// ---- evaluation ---------------------------------------------------------------------------------

struct Node {
    uint64_t item;
    int64_t path; // into Eval::paths_, -1 without paths
};

struct Val {
    enum class T { Nothing, Item, Null, Bool, Number, String } t = T::Nothing;
    uint64_t item = 0;
    bool b = false;
    double n = 0;
    std::string s;
};

// Where a selector is in its container, so a run in steps can stop inside a long one and go on
struct SelCursor {
    bool begun = false;
    uint64_t k = 0;     // the next child (name, wildcard, filter)
    int64_t i = 0;      // the next index (slice)
    int64_t found = -1; // name: the last member of the name so far
    record::Item hit;
};

class Eval {
public:
    Eval(const record::Reader& r, bool paths, const EvalLimits& lim)
        : r_(r), withPaths_(paths), lim_(lim) {}

    // ---- the outermost query, in steps (Evaluation) ----
    // Starts the query at the root
    void begin(const Query& q) {
        top_ = &q;
        rootNode_ = rootNode();
        cur_.assign(1, rootNode_);
        next_.clear();
        seg_ = ni_ = si_ = 0;
        sc_ = SelCursor{};
        stack_.clear();
        frameStarted_ = nodeBegun_ = false;
    }

    // Goes on for about `budget` steps; true when the query is done (its nodes in result())
    bool resume(uint64_t budget) {
        yieldAt_ = budget >= UINT64_MAX - steps_ ? UINT64_MAX : steps_ + budget;
        while (seg_ < top_->segments.size()) {
            const Segment& seg = top_->segments[seg_];
            finalOut_ = seg_ + 1 == top_->segments.size() ? &next_ : nullptr;
            bool done = seg.descendant ? resumeDescendant(seg) : resumeChild(seg);
            finalOut_ = nullptr;
            if (!done) return false;
            cur_ = std::move(next_);
            next_.clear();
            ++seg_;
            ni_ = si_ = 0;
            sc_ = SelCursor{};
            frameStarted_ = nodeBegun_ = false;
        }
        return true;
    }

    const std::vector<Node>& result() const { return cur_; }
    uint64_t steps() const { return steps_; }

    std::vector<Node> run(const Query& q, const Node& current, const Node& root) {
        std::vector<Node> nodes{q.relative ? current : root};
        for (const auto& seg : q.segments) {
            std::vector<Node> next;
            for (const Node& n : nodes) {
                if (seg.descendant)
                    descend(n, seg, root, next);
                else
                    applySegment(n, seg, root, next);
            }
            nodes = std::move(next);
        }
        return nodes;
    }

    std::string pathOf(int64_t id) const {
        std::vector<const std::string*> steps;
        for (int64_t at = id; at >= 0; at = paths_[static_cast<size_t>(at)].parent) {
            steps.push_back(&paths_[static_cast<size_t>(at)].step);
        }
        std::string out = "$";
        for (auto it = steps.rbegin(); it != steps.rend(); ++it) out += **it;
        return out;
    }

    Node rootNode() const { return Node{r_.trailer().root, -1}; }

private:
    struct PathEntry {
        int64_t parent;
        std::string step;
    };

    // A descendant segment's place: the node, its selectors' place, its next child
    struct Frame {
        Frame(const Node& node, const record::Item& item) : n(node), it(item) {}
        Node n;
        record::Item it;
        size_t si = 0;
        SelCursor sc;
        uint64_t ck = 0;
    };

    bool yieldNow() const { return steps_ >= yieldAt_; }

    // A child segment over the current nodes, from where it stopped
    bool resumeChild(const Segment& seg) {
        for (; ni_ < cur_.size(); ++ni_) {
            if (!nodeBegun_) {
                if (yieldNow()) return false;
                tick();
                nodeBegun_ = true;
            }
            const Node n = cur_[ni_];
            record::Item it = r_.item(n.item);
            for (; si_ < seg.selectors.size(); ++si_) {
                if (!applySelector(n, it, seg.selectors[si_], n, next_, &sc_)) return false;
                sc_ = SelCursor{};
            }
            si_ = 0;
            nodeBegun_ = false;
        }
        return true;
    }

    // A descendant segment: each current node and its descendants, a node before them, with an
    // explicit stack in place of the recursion, so it can stop anywhere
    bool resumeDescendant(const Segment& seg) {
        for (;;) {
            if (stack_.empty()) {
                if (frameStarted_) {
                    ++ni_;
                    frameStarted_ = false;
                }
                if (ni_ >= cur_.size()) return true;
                if (yieldNow()) return false;
                const Node n = cur_[ni_];
                stack_.emplace_back(n, r_.item(n.item));
                frameStarted_ = true;
            }
            if (stack_.size() > record::kMaxWalkDepth) tooMany();
            Frame& f = stack_.back();
            for (; f.si < seg.selectors.size(); ++f.si) {
                if (!applySelector(f.n, f.it, seg.selectors[f.si], f.n, next_, &f.sc)) return false;
                f.sc = SelCursor{};
            }
            bool pushed = false;
            while (f.it.container() && f.ck < f.it.count) {
                if (yieldNow()) return false;
                tick();
                uint64_t k = f.ck++;
                record::Item c = r_.item(uint64_t{f.it.first} + k);
                if (c.container()) {
                    Node child{uint64_t{f.it.first} + k, childPath(f.n, c, k)};
                    stack_.emplace_back(child, c); // f is gone from here
                    pushed = true;
                    break;
                }
            }
            if (!pushed) stack_.pop_back();
        }
    }

    [[noreturn]] static void tooMany() {
        PathError e;
        e.name = "pathTooMany";
        throw e;
    }

    void tick() {
        if (++steps_ > lim_.maxSteps) {
            PathError e;
            e.name = "pathTooMany";
            throw e;
        }
        if (lim_.check && (steps_ & 4095) == 0) lim_.check(lim_.checkArg);
    }

    void push(std::vector<Node>& out, Node n) {
        if (&out == finalOut_ && out.size() >= lim_.maxResults) {
            PathError e;
            e.name = "pathMaxResults";
            throw e;
        }
        if (out.size() >= lim_.maxNodes) {
            PathError e;
            e.name = "pathTooMany";
            throw e;
        }
        out.push_back(n);
    }

    int64_t childPath(const Node& parent, const record::Item& child, uint64_t k) {
        if (!withPaths_) return -1;
        std::string step =
            child.hasKey() ? record::normalizedName(r_.key(child)) : "[" + std::to_string(k) + "]";
        paths_.push_back({parent.path, std::move(step)});
        return static_cast<int64_t>(paths_.size() - 1);
    }

    // The children of a container, read in blocks
    template <class F>
    void children(const record::Item& it, F&& f) {
        if (!it.container()) return;
        for (uint64_t k = 0; k < it.count; ++k) {
            tick();
            record::Item c = r_.item(uint64_t{it.first} + k);
            if (!f(c, k)) return;
        }
    }

    // A member's name equals `name` (its raw bytes when it has no escape and is in double
    // quotes). A YAML name that is a mapping or a sequence is never named. A JSON5 name may be
    // written without quotes or in single quotes: read by its style
    bool keyIs(const record::Item& c, const std::string& name) {
        if (r_.format() != record::kFormatJson || r_.dialect() == record::kDialectJson5) {
            if (c.complexKey()) return false;
            return r_.key(c) == name;
        }
        if (!(c.flags & record::kKeyEscapes)) {
            if (c.keyLength != name.size() + 2) return false;
            return r_.bytes(c.keyOffset() + 1, name.size()) == name;
        }
        return r_.key(c) == name;
    }

    void applySegment(const Node& n, const Segment& seg, const Node& root, std::vector<Node>& out) {
        record::Item it = r_.item(n.item);
        for (const auto& sel : seg.selectors) applySelector(n, it, sel, root, out, nullptr);
    }

    void descend(const Node& n, const Segment& seg, const Node& root, std::vector<Node>& out,
                 uint32_t depth = 0) {
        if (depth > record::kMaxWalkDepth) tooMany();
        record::Item it = r_.item(n.item);
        for (const auto& sel : seg.selectors) applySelector(n, it, sel, root, out, nullptr);
        children(it, [&](const record::Item& c, uint64_t k) {
            if (c.container())
                descend(Node{uint64_t{it.first} + k, childPath(n, c, k)}, seg, root, out,
                        depth + 1);
            return true;
        });
    }

    // One selector on one node. With a cursor (the outermost query, in steps) it may stop where
    // the step's budget ends, its place kept in the cursor, and returns false; called again, it
    // goes on from there. Without one it runs whole. `root` is the query's `$`; in the outermost
    // query it's the record's root.
    bool applySelector(const Node& n, const record::Item& it, const Selector& sel, const Node& root,
                       std::vector<Node>& out, SelCursor* cur) {
        SelCursor local;
        SelCursor& c = cur ? *cur : local;
        const Node& docRoot = cur ? rootNode_ : root;
        auto stop = [&]() { return cur && yieldNow(); };
        switch (sel.kind) {
        case SelKind::Name: {
            if (it.kind != record::Kind::Object) return true;
            // The last member of the name (ENGINE.md, "Duplicate names")
            for (; c.k < it.count; ++c.k) {
                if (stop()) return false;
                tick();
                record::Item m = r_.item(uint64_t{it.first} + c.k);
                if (keyIs(m, sel.name)) {
                    c.found = static_cast<int64_t>(c.k);
                    c.hit = m;
                }
            }
            if (c.found >= 0) {
                uint64_t k = static_cast<uint64_t>(c.found);
                push(out, Node{uint64_t{it.first} + k, childPath(n, c.hit, k)});
            }
            return true;
        }
        case SelKind::Wildcard:
            if (!it.container()) return true;
            for (; c.k < it.count; ++c.k) {
                if (stop()) return false;
                tick();
                record::Item m = r_.item(uint64_t{it.first} + c.k);
                push(out, Node{uint64_t{it.first} + c.k, childPath(n, m, c.k)});
            }
            return true;
        case SelKind::Index: {
            if (it.kind != record::Kind::Array) return true;
            int64_t len = it.count;
            int64_t i = sel.index < 0 ? len + sel.index : sel.index;
            if (i < 0 || i >= len) return true;
            record::Item m = r_.item(uint64_t{it.first} + static_cast<uint64_t>(i));
            push(out, Node{uint64_t{it.first} + static_cast<uint64_t>(i),
                           childPath(n, m, static_cast<uint64_t>(i))});
            return true;
        }
        case SelKind::Slice: {
            if (it.kind != record::Kind::Array || sel.step == 0) return true;
            int64_t len = it.count, step = sel.step;
            auto norm = [len](int64_t i) { return i >= 0 ? i : len + i; };
            if (step > 0) {
                int64_t start = sel.start ? norm(*sel.start) : 0,
                        end = sel.end ? norm(*sel.end) : len;
                int64_t lower = std::min(std::max(start, int64_t{0}), len);
                int64_t upper = std::min(std::max(end, int64_t{0}), len);
                if (!c.begun) {
                    c.begun = true;
                    c.i = lower;
                }
                for (; c.i < upper; c.i += step) {
                    if (stop()) return false;
                    tick();
                    uint64_t at = uint64_t{it.first} + static_cast<uint64_t>(c.i);
                    push(out, Node{at, childPath(n, r_.item(at), static_cast<uint64_t>(c.i))});
                }
            } else {
                int64_t start = sel.start ? norm(*sel.start) : len - 1,
                        end = sel.end ? norm(*sel.end) : -len - 1;
                int64_t upper = std::min(std::max(start, int64_t{-1}), len - 1);
                int64_t lower = std::min(std::max(end, int64_t{-1}), len - 1);
                if (!c.begun) {
                    c.begun = true;
                    c.i = upper;
                }
                for (; lower < c.i; c.i += step) {
                    if (stop()) return false;
                    tick();
                    uint64_t at = uint64_t{it.first} + static_cast<uint64_t>(c.i);
                    push(out, Node{at, childPath(n, r_.item(at), static_cast<uint64_t>(c.i))});
                }
            }
            return true;
        }
        case SelKind::Filter:
            if (!it.container()) return true;
            for (; c.k < it.count; ++c.k) {
                if (stop()) return false;
                tick();
                record::Item m = r_.item(uint64_t{it.first} + c.k);
                Node child{uint64_t{it.first} + c.k, -1};
                if (logical(*sel.filter, child, docRoot)) {
                    child.path = childPath(n, m, c.k);
                    push(out, child);
                }
            }
            return true;
        }
        return true;
    }

    bool logical(const Expr& e, const Node& cur, const Node& root) {
        tick();
        switch (e.kind) {
        case ExprKind::Or:
            return logical(*e.kids[0], cur, root) || logical(*e.kids[1], cur, root);
        case ExprKind::And:
            return logical(*e.kids[0], cur, root) && logical(*e.kids[1], cur, root);
        case ExprKind::Not:
            return !logical(*e.kids[0], cur, root);
        case ExprKind::Test:
            return !nodes(*e.kids[0], cur, root).empty();
        case ExprKind::Query:
            return !nodes(e, cur, root).empty();
        case ExprKind::Func:
            // A function of LogicalType (match, search) or NodesType
            if (e.fn == "match" || e.fn == "search") return regexTest(e, cur, root);
            return !nodes(e, cur, root).empty();
        case ExprKind::Compare:
            return compare(value(*e.kids[0], cur, root), e.op, value(*e.kids[1], cur, root));
        case ExprKind::Literal:
            return false;
        }
        return false;
    }

    std::vector<Node> nodes(const Expr& e, const Node& cur, const Node& root) {
        if (e.kind == ExprKind::Query) {
            bool saved = withPaths_;
            withPaths_ = false;
            auto r = run(*e.query, cur, root);
            withPaths_ = saved;
            return r;
        }
        return {};
    }

    Val value(const Expr& e, const Node& cur, const Node& root) {
        Val v;
        switch (e.kind) {
        case ExprKind::Literal:
            switch (e.lit.t) {
            case Literal::T::Null:
                v.t = Val::T::Null;
                break;
            case Literal::T::True:
                v.t = Val::T::Bool;
                v.b = true;
                break;
            case Literal::T::False:
                v.t = Val::T::Bool;
                break;
            case Literal::T::Number:
                v.t = Val::T::Number;
                v.n = e.lit.num;
                break;
            case Literal::T::String:
                v.t = Val::T::String;
                v.s = e.lit.str;
                break;
            }
            return v;
        case ExprKind::Query: {
            auto ns = nodes(e, cur, root);
            if (ns.size() == 1) return itemVal(ns[0].item);
            return v;
        }
        case ExprKind::Func:
            return call(e, cur, root);
        default:
            return v;
        }
    }

    // match() and search() (RFC 9535 2.4.6, 2.4.7): the first argument a string, the
    // second an I-Regexp (RFC 9485) as a string; false when either isn't, or when the pattern isn't
    // an I-Regexp. match() takes the whole string, search() any substring. Each pattern is
    // translated and compiled once a run (regex::fromIRegexp, RE2)
    bool regexTest(const Expr& e, const Node& cur, const Node& root) {
        Val a = value(*e.kids[0], cur, root);
        Val p = value(*e.kids[1], cur, root);
        if (a.t != Val::T::String || p.t != Val::T::String) return false;
        bool whole = e.fn == "match";
        std::string key = (whole ? "m" : "s") + p.s;
        auto it = regexes_.find(key);
        if (it == regexes_.end()) {
            if (regexes_.size() >= 256) regexes_.clear();
            std::unique_ptr<re2::RE2> re;
            std::string translated;
            if (regex::fromIRegexp(p.s, whole, translated)) {
                RE2::Options o;
                o.set_encoding(RE2::Options::EncodingUTF8);
                o.set_log_errors(false);
                re = std::make_unique<re2::RE2>(translated, o);
                if (!re->ok()) re.reset(); // past RE2's limits (a repeat over 1000): false
            }
            it = regexes_.emplace(key, std::move(re)).first;
        }
        if (!it->second) return false;
        return RE2::PartialMatch(a.s, *it->second);
    }

    Val call(const Expr& e, const Node& cur, const Node& root) {
        Val out;
        if (e.fn == "count") {
            out.t = Val::T::Number;
            out.n = static_cast<double>(nodes(*e.kids[0], cur, root).size());
            return out;
        }
        if (e.fn == "value") {
            auto ns = nodes(*e.kids[0], cur, root);
            if (ns.size() == 1) return itemVal(ns[0].item);
            return out;
        }
        if (e.fn == "length") {
            Val a = value(*e.kids[0], cur, root);
            if (a.t == Val::T::Item) {
                record::Item it = r_.item(a.item);
                if (it.container()) {
                    out.t = Val::T::Number;
                    out.n = it.count;
                    return out;
                }
                a = scalar(it);
            }
            if (a.t == Val::T::String) {
                size_t cps = 0;
                for (unsigned char c : a.s) cps += (c & 0xC0) != 0x80;
                out.t = Val::T::Number;
                out.n = static_cast<double>(cps);
            }
            return out;
        }
        return out;
    }

    Val itemVal(uint64_t item) {
        Val v;
        record::Item it = r_.item(item);
        if (it.container()) {
            v.t = Val::T::Item;
            v.item = item;
            return v;
        }
        return scalar(it);
    }

    Val scalar(const record::Item& it) {
        Val v;
        switch (it.kind) {
        case record::Kind::Null:
            v.t = Val::T::Null;
            break;
        case record::Kind::True:
        case record::Kind::False:
            v.t = Val::T::Bool;
            v.b = it.kind == record::Kind::True;
            break;
        case record::Kind::Number: {
            v.t = Val::T::Number;
            // As JSON writes it (YAML's 0x1F, TOML's 1_000); .inf and nan as binary64's own
            std::string t = r_.format() == record::kFormatJson ? r_.raw(it) : r_.numberText(it);
            if (t.empty()) {
                std::string raw = r_.raw(it);
                bool nan = raw.find("nan") != std::string::npos ||
                           raw.find("NaN") != std::string::npos ||
                           raw.find("NAN") != std::string::npos;
                v.n = nan ? std::nan("") : raw[0] == '-' ? -HUGE_VAL : HUGE_VAL;
                break;
            }
            auto res = floats::parse(t.data(), t.data() + t.size(), v.n);
            if (res.ec == std::errc::result_out_of_range) {
                v.n = (t.find("e-") != std::string::npos || t.find("E-") != std::string::npos) ? 0.0
                      : t[0] == '-' ? -HUGE_VAL
                                    : HUGE_VAL;
            }
            break;
        }
        case record::Kind::String:
            v.t = Val::T::String;
            v.s = r_.text(it);
            break;
        default:
            break;
        }
        return v;
    }

    bool equal(const Val& a, const Val& b) {
        if (a.t == Val::T::Nothing || b.t == Val::T::Nothing) return a.t == b.t;
        if (a.t == Val::T::Item || b.t == Val::T::Item) {
            if (a.t != Val::T::Item || b.t != Val::T::Item) return false;
            return deepEqual(a.item, b.item);
        }
        if (a.t != b.t) return false;
        switch (a.t) {
        case Val::T::Null:
            return true;
        case Val::T::Bool:
            return a.b == b.b;
        case Val::T::Number:
            return a.n == b.n;
        case Val::T::String:
            return a.s == b.s;
        default:
            return false;
        }
    }

    bool deepEqual(uint64_t ai, uint64_t bi, uint32_t depth = 0) {
        if (depth > record::kMaxWalkDepth) tooMany();
        tick();
        record::Item a = r_.item(ai), b = r_.item(bi);
        if (a.kind != b.kind) return false;
        if (!a.container()) return equal(scalar(a), scalar(b));
        if (a.kind == record::Kind::Array) {
            if (a.count != b.count) return false;
            for (uint64_t k = 0; k < a.count; ++k) {
                if (!deepEqual(uint64_t{a.first} + k, uint64_t{b.first} + k, depth + 1))
                    return false;
            }
            return true;
        }
        // Objects: the same names, each with an equal value (the last of a name counts)
        auto members = [&](const record::Item& o) {
            std::map<std::string, uint64_t> m;
            for (uint64_t k = 0; k < o.count; ++k) {
                record::Item c = r_.item(uint64_t{o.first} + k);
                m[r_.key(c)] = uint64_t{o.first} + k;
            }
            return m;
        };
        auto ma = members(a), mb = members(b);
        if (ma.size() != mb.size()) return false;
        for (auto& [k, v] : ma) {
            auto it = mb.find(k);
            if (it == mb.end() || !deepEqual(v, it->second, depth + 1)) return false;
        }
        return true;
    }

    bool less(const Val& a, const Val& b) {
        if (a.t == Val::T::Number && b.t == Val::T::Number) return a.n < b.n;
        if (a.t == Val::T::String && b.t == Val::T::String)
            return a.s < b.s; // UTF-8: code point order
        return false;
    }

    bool compare(const Val& a, const std::string& op, const Val& b) {
        if (op == "==") return equal(a, b);
        if (op == "!=") return !equal(a, b);
        if (op == "<") return less(a, b);
        if (op == ">") return less(b, a);
        if (op == "<=") return less(a, b) || equal(a, b);
        if (op == ">=") return less(b, a) || equal(a, b);
        return false;
    }

    const record::Reader& r_;
    // match()'s and search()'s patterns, compiled (null: not an I-Regexp, or past RE2's limits)
    std::map<std::string, std::unique_ptr<re2::RE2>> regexes_;
    bool withPaths_;
    EvalLimits lim_;
    uint64_t steps_ = 0;
    std::vector<PathEntry> paths_;

    // The outermost query's place (begin, resume)
    const Query* top_ = nullptr;
    Node rootNode_{0, -1};
    std::vector<Node> cur_, next_;
    size_t seg_ = 0, ni_ = 0, si_ = 0;
    SelCursor sc_;
    std::vector<Frame> stack_;
    bool frameStarted_ = false;
    bool nodeBegun_ = false;
    uint64_t yieldAt_ = UINT64_MAX;
    // The outermost query's last nodelist while it's made: maxResults counts it
    const std::vector<Node>* finalOut_ = nullptr;
};

} // namespace

std::shared_ptr<const Query> parse(std::string_view text) {
    Parser p(text);
    return p.query();
}

bool splitLastName(const Query& q, std::shared_ptr<const Query>& parent, std::string& name) {
    if (q.segments.empty()) return false;
    const Segment& last = q.segments.back();
    if (last.descendant || last.selectors.size() != 1 || last.selectors[0].kind != SelKind::Name)
        return false;
    auto p = std::make_shared<Query>(q);
    p->segments.pop_back();
    name = last.selectors[0].name;
    parent = std::move(p);
    return true;
}

size_t charPosition(std::string_view text, size_t byteOffset) {
    size_t chars = 1;
    for (size_t i = 0; i < byteOffset && i < text.size(); ++i) {
        if ((static_cast<unsigned char>(text[i]) & 0xC0) != 0x80) ++chars;
    }
    return chars;
}

struct Evaluation::State {
    State(const record::Reader& r, bool paths, const EvalLimits& lim) : ev(r, paths, lim) {}
    Eval ev;
    std::shared_ptr<const Query> q;
    bool paths = false;
    bool done = false;
};

Evaluation::Evaluation(std::shared_ptr<const Query> q, const record::Reader& r, bool paths,
                       const EvalLimits& limits)
    : s_(std::make_unique<State>(r, paths, limits)) {
    s_->q = std::move(q);
    s_->paths = paths;
    s_->ev.begin(*s_->q);
}

Evaluation::~Evaluation() = default;

bool Evaluation::step(uint64_t steps) {
    if (!s_->done) s_->done = s_->ev.resume(steps == 0 ? 1 : steps);
    return s_->done;
}

bool Evaluation::done() const {
    return s_->done;
}

uint64_t Evaluation::steps() const {
    return s_->ev.steps();
}

size_t Evaluation::size() const {
    return s_->done ? s_->ev.result().size() : 0;
}

uint64_t Evaluation::item(size_t i) const {
    return s_->ev.result()[i].item;
}

std::string Evaluation::path(size_t i) const {
    return s_->paths ? s_->ev.pathOf(s_->ev.result()[i].path) : std::string();
}

std::vector<Match> evaluate(const Query& q, const record::Reader& r, bool paths,
                            const EvalLimits& limits) {
    // One go: the same evaluation, with no budget (the query isn't owned here)
    Evaluation e(std::shared_ptr<const Query>(std::shared_ptr<const Query>(), &q), r, paths,
                 limits);
    e.step(UINT64_MAX);
    std::vector<Match> out;
    out.reserve(e.size());
    for (size_t i = 0; i < e.size(); ++i) out.push_back(Match{e.item(i), e.path(i)});
    return out;
}

} // namespace bineye::jsonpath
