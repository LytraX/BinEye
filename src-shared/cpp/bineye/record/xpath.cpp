#include "xpath.h"

#include "html_text.h"

#include "scalar_text.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstring>
#include <limits>
#include <map>
#include <unordered_map>

namespace bineye::xpath {

namespace {

using record::Item;
using record::Kind;

constexpr int kMaxNesting = 64;
constexpr std::string_view kXmlNs = "http://www.w3.org/XML/1998/namespace";
constexpr std::string_view kXhtmlNs = "http://www.w3.org/1999/xhtml";
constexpr uint32_t kNoItem = UINT32_MAX;

// ---- characters ---------------------------------------------------------------------------------

uint32_t decode(std::string_view s, size_t i, size_t& n) {
    uint8_t c = static_cast<uint8_t>(s[i]);
    if (c < 0x80) {
        n = 1;
        return c;
    }
    size_t len = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : c >= 0xC0 ? 2 : 0;
    if (!len || i + len > s.size()) {
        n = 1;
        return 0xFFFD;
    }
    uint32_t cp = c & (len == 2 ? 0x1F : len == 3 ? 0x0F : 0x07);
    for (size_t k = 1; k < len; ++k) {
        uint8_t d = static_cast<uint8_t>(s[i + k]);
        if ((d & 0xC0) != 0x80) {
            n = 1;
            return 0xFFFD;
        }
        cp = (cp << 6) | (d & 0x3F);
    }
    n = len;
    return cp;
}

// XML 1.0 fifth edition's NameStartChar and NameChar, without the colon (an NCName's)
bool ncStart(uint32_t c) {
    if (c < 0x80) return c == '_' || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
    return (c >= 0xC0 && c <= 0xD6) || (c >= 0xD8 && c <= 0xF6) || (c >= 0xF8 && c <= 0x2FF) ||
           (c >= 0x370 && c <= 0x37D) || (c >= 0x37F && c <= 0x1FFF) ||
           (c >= 0x200C && c <= 0x200D) || (c >= 0x2070 && c <= 0x218F) ||
           (c >= 0x2C00 && c <= 0x2FEF) || (c >= 0x3001 && c <= 0xD7FF) ||
           (c >= 0xF900 && c <= 0xFDCF) || (c >= 0xFDF0 && c <= 0xFFFD) ||
           (c >= 0x10000 && c <= 0xEFFFF);
}
bool ncChar(uint32_t c) {
    if (c < 0x80) return ncStart(c) || c == '-' || c == '.' || (c >= '0' && c <= '9');
    return ncStart(c) || c == 0xB7 || (c >= 0x300 && c <= 0x36F) || (c >= 0x203F && c <= 0x2040);
}
bool isSpace(char c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r';
}

// ---- the expression's tree ----------------------------------------------------------------------

enum class Axis : uint8_t {
    Ancestor,
    AncestorOrSelf,
    Attribute,
    Child,
    Descendant,
    DescendantOrSelf,
    Following,
    FollowingSibling,
    Namespace,
    Parent,
    Preceding,
    PrecedingSibling,
    Self
};

const std::pair<const char*, Axis> kAxes[] = {
    {"ancestor", Axis::Ancestor},
    {"ancestor-or-self", Axis::AncestorOrSelf},
    {"attribute", Axis::Attribute},
    {"child", Axis::Child},
    {"descendant", Axis::Descendant},
    {"descendant-or-self", Axis::DescendantOrSelf},
    {"following", Axis::Following},
    {"following-sibling", Axis::FollowingSibling},
    {"namespace", Axis::Namespace},
    {"parent", Axis::Parent},
    {"preceding", Axis::Preceding},
    {"preceding-sibling", Axis::PrecedingSibling},
    {"self", Axis::Self},
};

enum class Test : uint8_t { Name, AnyName, NsAny, Node, Text, Comment, PI };

struct Step {
    Axis axis = Axis::Child;
    Test test = Test::Node;
    std::string prefix, local; // Name: local (and prefix); NsAny: prefix; PI: local (the target)
    bool hasPrefix = false;
    bool piName = false;
    std::vector<std::shared_ptr<Expr>> preds;
    size_t pos = 0;
};

enum class Fn : uint8_t {
    Last,
    Position,
    Count,
    Id,
    LocalName,
    NamespaceUri,
    Name,
    String,
    Concat,
    StartsWith,
    Contains,
    SubstringBefore,
    SubstringAfter,
    Substring,
    StringLength,
    NormalizeSpace,
    Translate,
    Boolean,
    Not,
    True,
    False,
    Lang,
    Number,
    Sum,
    Floor,
    Ceiling,
    Round
};

struct FnInfo {
    const char* name;
    Fn fn;
    int min, max; // max -1: any
    Type type;
};

const FnInfo kFns[] = {
    {"last", Fn::Last, 0, 0, Type::Number},
    {"position", Fn::Position, 0, 0, Type::Number},
    {"count", Fn::Count, 1, 1, Type::Number},
    {"id", Fn::Id, 1, 1, Type::NodeSet},
    {"local-name", Fn::LocalName, 0, 1, Type::String},
    {"namespace-uri", Fn::NamespaceUri, 0, 1, Type::String},
    {"name", Fn::Name, 0, 1, Type::String},
    {"string", Fn::String, 0, 1, Type::String},
    {"concat", Fn::Concat, 2, -1, Type::String},
    {"starts-with", Fn::StartsWith, 2, 2, Type::Boolean},
    {"contains", Fn::Contains, 2, 2, Type::Boolean},
    {"substring-before", Fn::SubstringBefore, 2, 2, Type::String},
    {"substring-after", Fn::SubstringAfter, 2, 2, Type::String},
    {"substring", Fn::Substring, 2, 3, Type::String},
    {"string-length", Fn::StringLength, 0, 1, Type::Number},
    {"normalize-space", Fn::NormalizeSpace, 0, 1, Type::String},
    {"translate", Fn::Translate, 3, 3, Type::String},
    {"boolean", Fn::Boolean, 1, 1, Type::Boolean},
    {"not", Fn::Not, 1, 1, Type::Boolean},
    {"true", Fn::True, 0, 0, Type::Boolean},
    {"false", Fn::False, 0, 0, Type::Boolean},
    {"lang", Fn::Lang, 1, 1, Type::Boolean},
    {"number", Fn::Number, 0, 1, Type::Number},
    {"sum", Fn::Sum, 1, 1, Type::Number},
    {"floor", Fn::Floor, 1, 1, Type::Number},
    {"ceiling", Fn::Ceiling, 1, 1, Type::Number},
    {"round", Fn::Round, 1, 1, Type::Number},
};

enum class EK : uint8_t {
    Or,
    And,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
    Add,
    Sub,
    Mul,
    Div,
    Mod,
    Neg,
    Union,
    Path,   // a location path, or a filter expression (kids[0], hasHead) and steps after it
    Filter, // kids[0] and its predicates
    Literal,
    Number,
    Func
};

} // namespace

struct Expr {
    EK k = EK::Literal;
    size_t pos = 0;
    std::vector<std::shared_ptr<Expr>> kids;
    std::string str;
    double num = 0;
    Fn fn = Fn::True;
    // A path
    bool absolute = false, hasHead = false;
    std::vector<Step> steps;
    // A filter's
    std::vector<std::shared_ptr<Expr>> preds;
};

namespace {

using ExprP = std::shared_ptr<Expr>;

// What a static look can say of an expression's type (a predicate's: a number is a position)
Type staticType(const Expr& e) {
    switch (e.k) {
    case EK::Or:
    case EK::And:
    case EK::Eq:
    case EK::Ne:
    case EK::Lt:
    case EK::Le:
    case EK::Gt:
    case EK::Ge:
        return Type::Boolean;
    case EK::Add:
    case EK::Sub:
    case EK::Mul:
    case EK::Div:
    case EK::Mod:
    case EK::Neg:
    case EK::Number:
        return Type::Number;
    case EK::Literal:
        return Type::String;
    case EK::Func:
        for (const FnInfo& f : kFns) {
            if (f.fn == e.fn) return f.type;
        }
        return Type::String;
    case EK::Filter:
        return staticType(*e.kids[0]);
    default:
        return Type::NodeSet;
    }
}

// Whether a predicate's result can depend on the node's position: a number, or position() or
// last() at its own context (not inside a nested predicate)
bool usesPosition(const Expr& e) {
    if (e.k == EK::Func && (e.fn == Fn::Position || e.fn == Fn::Last)) return true;
    for (auto& k : e.kids) {
        if (usesPosition(*k)) return true;
    }
    return false;
}
bool positional(const Expr& p) {
    Type t = staticType(p);
    return t == Type::Number || (p.k == EK::Filter && staticType(*p.kids[0]) != Type::NodeSet) ||
           usesPosition(p);
}

// ---- the lexer (3.7) --------------------------------------------------------------------------

enum class Tok : uint8_t { Num, Lit, Name, Func, NodeType, Axis, Op, Punct, End };

struct Token {
    Tok t = Tok::End;
    std::string text; // an operator's or a punctuation's text; a name's QName (or `p:*`, `*`)
    std::string prefix, local;
    bool hasPrefix = false, star = false;
    double num = 0;
    size_t pos = 0;
};

class Lexer {
public:
    explicit Lexer(std::string_view s) : s_(s) {}

    std::vector<Token> run() {
        std::vector<Token> out;
        while (true) {
            skip();
            Token t;
            t.pos = i_;
            if (i_ >= s_.size()) {
                out.push_back(t);
                return out;
            }
            // 3.7: after a token that isn't @ :: ( [ , or an operator, * and names are operators
            bool opPlace =
                !out.empty() &&
                !(out.back().t == Tok::Op ||
                  (out.back().t == Tok::Punct &&
                   (out.back().text == "@" || out.back().text == "::" || out.back().text == "(" ||
                    out.back().text == "[" || out.back().text == ",")) ||
                  out.back().t == Tok::Axis);
            char c = s_[i_];
            if (c == '(' || c == ')' || c == '[' || c == ']' || c == ',' || c == '@') {
                t.t = Tok::Punct;
                t.text = std::string(1, c);
                ++i_;
            } else if (c == '.') {
                if (i_ + 1 < s_.size() && s_[i_ + 1] >= '0' && s_[i_ + 1] <= '9') {
                    number(t);
                } else if (i_ + 1 < s_.size() && s_[i_ + 1] == '.') {
                    t.t = Tok::Punct;
                    t.text = "..";
                    i_ += 2;
                } else {
                    t.t = Tok::Punct;
                    t.text = ".";
                    ++i_;
                }
            } else if (c >= '0' && c <= '9') {
                number(t);
            } else if (c == '"' || c == '\'') {
                size_t e = s_.find(c, i_ + 1);
                if (e == std::string_view::npos) throw XPathError{"xpathUnclosedString", i_, {}};
                t.t = Tok::Lit;
                t.text = std::string(s_.substr(i_ + 1, e - i_ - 1));
                i_ = e + 1;
            } else if (c == '/') {
                t.t = Tok::Op;
                t.text = i_ + 1 < s_.size() && s_[i_ + 1] == '/' ? "//" : "/";
                i_ += t.text.size();
            } else if (c == '|' || c == '+' || c == '-' || c == '=') {
                t.t = Tok::Op;
                t.text = std::string(1, c);
                ++i_;
            } else if (c == '!') {
                if (i_ + 1 >= s_.size() || s_[i_ + 1] != '=') {
                    throw XPathError{"xpathExpected",
                                     i_ + 1,
                                     {{"expected", "`=` after `!`"}, {"found", found(i_ + 1)}}};
                }
                t.t = Tok::Op;
                t.text = "!=";
                i_ += 2;
            } else if (c == '<' || c == '>') {
                t.t = Tok::Op;
                t.text = std::string(1, c);
                ++i_;
                if (i_ < s_.size() && s_[i_] == '=') {
                    t.text += '=';
                    ++i_;
                }
            } else if (c == ':') {
                if (i_ + 1 >= s_.size() || s_[i_ + 1] != ':') {
                    throw XPathError{
                        "xpathExpected", i_, {{"expected", "a name before `:`"}, {"found", "`:`"}}};
                }
                t.t = Tok::Punct;
                t.text = "::";
                i_ += 2;
            } else if (c == '$') {
                size_t e = ncname(i_ + 1);
                throw XPathError{
                    "xpathVariable", i_, {{"name", std::string(s_.substr(i_ + 1, e - i_ - 1))}}};
            } else if (c == '*') {
                ++i_;
                if (opPlace) {
                    t.t = Tok::Op;
                    t.text = "*";
                } else {
                    t.t = Tok::Name;
                    t.text = "*";
                    t.star = true;
                }
            } else {
                size_t n;
                uint32_t cp = decode(s_, i_, n);
                if (!ncStart(cp)) {
                    throw XPathError{"xpathBadChar", i_, {{"char", found(i_)}}};
                }
                size_t e = ncname(i_);
                std::string first(s_.substr(i_, e - i_));
                if (opPlace) {
                    if (first == "and" || first == "or" || first == "mod" || first == "div") {
                        t.t = Tok::Op;
                        t.text = first;
                        i_ = e;
                    } else {
                        throw XPathError{
                            "xpathExpected",
                            i_,
                            {{"expected", "an operator (and, or, =, +, …), `]` or `)`"},
                             {"found", "`" + first + "`"}}};
                    }
                } else {
                    t.local = first;
                    t.text = first;
                    i_ = e;
                    if (i_ + 1 < s_.size() && s_[i_] == ':' && s_[i_ + 1] == '*') {
                        t.prefix = first;
                        t.hasPrefix = true;
                        t.star = true;
                        t.local.clear();
                        t.text = first + ":*";
                        i_ += 2;
                    } else if (i_ + 1 < s_.size() && s_[i_] == ':' && s_[i_ + 1] != ':') {
                        size_t m;
                        uint32_t c2 = decode(s_, i_ + 1, m);
                        if (!ncStart(c2)) {
                            throw XPathError{"xpathExpected",
                                             i_ + 1,
                                             {{"expected", "a local name or `*` after `:`"},
                                              {"found", found(i_ + 1)}}};
                        }
                        size_t e2 = ncname(i_ + 1);
                        t.prefix = first;
                        t.hasPrefix = true;
                        t.local = std::string(s_.substr(i_ + 1, e2 - i_ - 1));
                        t.text = first + ":" + t.local;
                        i_ = e2;
                    }
                    size_t a = i_;
                    while (a < s_.size() && isSpace(s_[a])) ++a;
                    if (a < s_.size() && s_[a] == '(' && !t.star) {
                        bool nodeType = !t.hasPrefix &&
                                        (t.local == "comment" || t.local == "text" ||
                                         t.local == "processing-instruction" || t.local == "node");
                        t.t = nodeType ? Tok::NodeType : Tok::Func;
                    } else if (a + 1 < s_.size() && s_[a] == ':' && s_[a + 1] == ':' &&
                               !t.hasPrefix && !t.star) {
                        t.t = Tok::Axis;
                    } else {
                        t.t = Tok::Name;
                    }
                }
            }
            out.push_back(std::move(t));
        }
    }

    std::string found(size_t i) const {
        if (i >= s_.size()) return "the end";
        size_t n;
        decode(s_, i, n);
        std::string_view c = s_.substr(i, n);
        if (c == " ") return "a space";
        if (c == "`") return "a backtick";
        return "`" + std::string(c) + "`";
    }

private:
    void skip() {
        while (i_ < s_.size() && isSpace(s_[i_])) ++i_;
    }
    size_t ncname(size_t i) const {
        size_t n;
        if (i >= s_.size() || !ncStart(decode(s_, i, n))) return i;
        i += n;
        while (i < s_.size() && ncChar(decode(s_, i, n))) i += n;
        return i;
    }
    void number(Token& t) {
        // [30] Number ::= Digits ('.' Digits?)? | '.' Digits
        size_t from = i_;
        while (i_ < s_.size() && s_[i_] >= '0' && s_[i_] <= '9') ++i_;
        if (i_ < s_.size() && s_[i_] == '.') {
            ++i_;
            while (i_ < s_.size() && s_[i_] >= '0' && s_[i_] <= '9') ++i_;
        }
        t.t = Tok::Num;
        t.text = std::string(s_.substr(from, i_ - from));
        t.num = stringToNumber(t.text);
    }

    std::string_view s_;
    size_t i_ = 0;
};

// ---- the parser (3.1 .. 3.7) --------------------------------------------------------------------

class Parser {
public:
    Parser(std::string_view s) : src_(s), lex_(s), toks_(lex_.run()) {}

    ExprP run() {
        if (toks_.size() == 1) throw XPathError{"xpathEmpty", 0, {}};
        ExprP e = orExpr();
        if (cur().t != Tok::End) {
            fail(cur().t == Tok::Punct && (cur().text == ")" || cur().text == "]")
                     ? "the end (a `" + cur().text + "` with no opening one)"
                     : "an operator or the end");
        }
        return e;
    }

private:
    const Token& cur() const { return toks_[i_]; }
    const Token& peekTok(size_t k = 1) const { return toks_[std::min(i_ + k, toks_.size() - 1)]; }
    bool isOp(const char* o) const { return cur().t == Tok::Op && cur().text == o; }
    bool isPunct(const char* p) const { return cur().t == Tok::Punct && cur().text == p; }
    std::string foundTok(const Token& t) const {
        if (t.t == Tok::End) return "the end";
        if (t.t == Tok::Lit) return "a string";
        return "`" + std::string(src_.substr(t.pos, std::max<size_t>(1, tokenLength(t)))) + "`";
    }
    size_t tokenLength(const Token& t) const {
        size_t next = peekTokAfter(t);
        size_t e = next;
        while (e > t.pos && isSpace(src_[e - 1])) --e;
        return e - t.pos;
    }
    size_t peekTokAfter(const Token& t) const {
        for (size_t k = 0; k + 1 < toks_.size(); ++k) {
            if (&toks_[k] == &t) return toks_[k + 1].pos;
        }
        return src_.size();
    }
    [[noreturn]] void fail(const std::string& expected) const {
        throw XPathError{
            "xpathExpected", cur().pos, {{"expected", expected}, {"found", foundTok(cur())}}};
    }
    void expectPunct(const char* p, const std::string& what) {
        if (!isPunct(p)) fail(what);
        ++i_;
    }
    void enter() {
        if (++depth_ > kMaxNesting) {
            throw XPathError{"xpathTooDeep", cur().pos, {{"limit", std::to_string(kMaxNesting)}}};
        }
    }
    void leave() { --depth_; }

    ExprP bin(EK k, ExprP a, ExprP b, size_t pos) {
        auto e = std::make_shared<Expr>();
        e->k = k;
        e->pos = pos;
        e->kids = {std::move(a), std::move(b)};
        return e;
    }

    ExprP orExpr() {
        enter();
        ExprP a = andExpr();
        while (isOp("or")) {
            size_t p = cur().pos;
            ++i_;
            a = bin(EK::Or, a, andExpr(), p);
        }
        leave();
        return a;
    }
    ExprP andExpr() {
        ExprP a = equality();
        while (isOp("and")) {
            size_t p = cur().pos;
            ++i_;
            a = bin(EK::And, a, equality(), p);
        }
        return a;
    }
    ExprP equality() {
        ExprP a = relational();
        while (isOp("=") || isOp("!=")) {
            EK k = isOp("=") ? EK::Eq : EK::Ne;
            size_t p = cur().pos;
            ++i_;
            a = bin(k, a, relational(), p);
        }
        return a;
    }
    ExprP relational() {
        ExprP a = additive();
        while (isOp("<") || isOp("<=") || isOp(">") || isOp(">=")) {
            EK k = isOp("<") ? EK::Lt : isOp("<=") ? EK::Le : isOp(">") ? EK::Gt : EK::Ge;
            size_t p = cur().pos;
            ++i_;
            a = bin(k, a, additive(), p);
        }
        return a;
    }
    ExprP additive() {
        ExprP a = multiplicative();
        while (isOp("+") || isOp("-")) {
            EK k = isOp("+") ? EK::Add : EK::Sub;
            size_t p = cur().pos;
            ++i_;
            a = bin(k, a, multiplicative(), p);
        }
        return a;
    }
    ExprP multiplicative() {
        ExprP a = unary();
        while (isOp("*") || isOp("div") || isOp("mod")) {
            EK k = isOp("*") ? EK::Mul : isOp("div") ? EK::Div : EK::Mod;
            size_t p = cur().pos;
            ++i_;
            a = bin(k, a, unary(), p);
        }
        return a;
    }
    ExprP unary() {
        if (isOp("-")) {
            size_t p = cur().pos;
            ++i_;
            enter();
            auto e = std::make_shared<Expr>();
            e->k = EK::Neg;
            e->pos = p;
            e->kids = {unary()};
            leave();
            return e;
        }
        return unionExpr();
    }
    ExprP unionExpr() {
        ExprP a = pathExpr();
        while (isOp("|")) {
            size_t p = cur().pos;
            ++i_;
            a = bin(EK::Union, a, pathExpr(), p);
        }
        return a;
    }

    bool startsPrimary() const {
        const Token& t = cur();
        return t.t == Tok::Num || t.t == Tok::Lit || t.t == Tok::Func ||
               (t.t == Tok::Punct && t.text == "(");
    }
    bool startsStep() const {
        const Token& t = cur();
        return t.t == Tok::Name || t.t == Tok::NodeType || t.t == Tok::Axis ||
               (t.t == Tok::Punct && (t.text == "@" || t.text == "." || t.text == ".."));
    }

    ExprP pathExpr() {
        size_t p = cur().pos;
        auto e = std::make_shared<Expr>();
        e->k = EK::Path;
        e->pos = p;
        if (startsPrimary()) {
            ExprP f = filterExpr();
            if (!isOp("/") && !isOp("//")) return f;
            e->hasHead = true;
            e->kids = {f};
            relativePath(*e, true);
            return finish(e);
        }
        if (isOp("/") || isOp("//")) {
            e->absolute = true;
            if (isOp("/")) {
                ++i_;
                // `/` alone is the root
                if (startsStep()) relativePath(*e, false);
                return finish(e);
            }
            relativePath(*e, true);
            return finish(e);
        }
        if (!startsStep()) fail("a path, a value or a function's call");
        relativePath(*e, false);
        return finish(e);
    }
    // Steps, the first after a `/` or `//` if `sep`
    void relativePath(Expr& e, bool sep) {
        if (!sep) e.steps.push_back(step());
        while (sep || isOp("/") || isOp("//")) {
            sep = false;
            if (isOp("//")) {
                Step d;
                d.axis = Axis::DescendantOrSelf;
                d.test = Test::Node;
                d.pos = cur().pos;
                e.steps.push_back(d);
            } else if (!isOp("/")) {
                break;
            }
            ++i_;
            if (!startsStep()) fail("a step (a name, `*`, `@`, `.`, an axis, text(), …)");
            e.steps.push_back(step());
        }
    }
    // `//x` with no positional predicate is descendant::x (the same nodes, one walk)
    ExprP finish(ExprP e) {
        auto& s = e->steps;
        for (size_t k = 0; k + 1 < s.size(); ++k) {
            if (s[k].axis == Axis::DescendantOrSelf && s[k].test == Test::Node &&
                s[k].preds.empty() && s[k + 1].axis == Axis::Child &&
                std::none_of(s[k + 1].preds.begin(), s[k + 1].preds.end(),
                             [](const ExprP& p) { return positional(*p); })) {
                s[k + 1].axis = Axis::Descendant;
                s.erase(s.begin() + static_cast<ptrdiff_t>(k));
            }
        }
        return e;
    }

    Step step() {
        Step s;
        s.pos = cur().pos;
        if (isPunct(".")) {
            ++i_;
            s.axis = Axis::Self;
            s.test = Test::Node;
            return s;
        }
        if (isPunct("..")) {
            ++i_;
            s.axis = Axis::Parent;
            s.test = Test::Node;
            return s;
        }
        if (isPunct("@")) {
            ++i_;
            s.axis = Axis::Attribute;
        } else if (cur().t == Tok::Axis) {
            bool known = false;
            for (auto& [n, a] : kAxes) {
                if (cur().local == n) {
                    s.axis = a;
                    known = true;
                }
            }
            if (!known) throw XPathError{"xpathUnknownAxis", cur().pos, {{"name", cur().local}}};
            ++i_;
            expectPunct("::", "`::`");
        }
        // The node test
        const Token& t = cur();
        if (t.t == Tok::Name) {
            if (t.star && !t.hasPrefix) {
                s.test = Test::AnyName;
            } else if (t.star) {
                s.test = Test::NsAny;
                s.prefix = t.prefix;
                s.hasPrefix = true;
            } else {
                s.test = Test::Name;
                s.prefix = t.prefix;
                s.local = t.local;
                s.hasPrefix = t.hasPrefix;
            }
            ++i_;
        } else if (t.t == Tok::NodeType) {
            std::string n = t.local;
            ++i_;
            expectPunct("(", "`(`");
            if (n == "processing-instruction" && cur().t == Tok::Lit) {
                s.local = cur().text;
                s.piName = true;
                ++i_;
            }
            expectPunct(")",
                        n == "processing-instruction" ? "`)` or a target's name in quotes" : "`)`");
            s.test = n == "node"      ? Test::Node
                     : n == "text"    ? Test::Text
                     : n == "comment" ? Test::Comment
                                      : Test::PI;
        } else if (t.t == Tok::Func) {
            fail("a node test: a name, `*`, node(), text(), comment() or processing-instruction()");
        } else {
            fail("a node test: a name, `*`, node(), text(), comment() or processing-instruction()");
        }
        while (isPunct("[")) s.preds.push_back(predicate());
        return s;
    }

    ExprP predicate() {
        enter();
        ++i_;
        ExprP e = orExpr();
        expectPunct("]", "`]` to end the predicate");
        leave();
        return e;
    }

    ExprP filterExpr() {
        size_t p = cur().pos;
        ExprP prim = primary();
        if (!isPunct("[")) return prim;
        auto f = std::make_shared<Expr>();
        f->k = EK::Filter;
        f->pos = p;
        f->kids = {prim};
        while (isPunct("[")) f->preds.push_back(predicate());
        return f;
    }

    ExprP primary() {
        const Token& t = cur();
        auto e = std::make_shared<Expr>();
        e->pos = t.pos;
        if (t.t == Tok::Num) {
            e->k = EK::Number;
            e->num = t.num;
            ++i_;
            return e;
        }
        if (t.t == Tok::Lit) {
            e->k = EK::Literal;
            e->str = t.text;
            ++i_;
            return e;
        }
        if (isPunct("(")) {
            enter();
            ++i_;
            ExprP in = orExpr();
            expectPunct(")", "`)`");
            leave();
            return in;
        }
        // A function's call
        const FnInfo* info = nullptr;
        for (const FnInfo& f : kFns) {
            if (!t.hasPrefix && t.local == f.name) info = &f;
        }
        if (!info) throw XPathError{"xpathUnknownFunction", t.pos, {{"name", t.text}}};
        e->k = EK::Func;
        e->fn = info->fn;
        e->str = info->name;
        ++i_;
        enter();
        expectPunct("(", "`(`");
        if (!isPunct(")")) {
            e->kids.push_back(orExpr());
            while (isPunct(",")) {
                ++i_;
                e->kids.push_back(orExpr());
            }
        }
        expectPunct(")", "`,` or `)`");
        leave();
        int n = static_cast<int>(e->kids.size());
        if (n < info->min || (info->max >= 0 && n > info->max)) {
            std::string want = info->max < 0 ? std::to_string(info->min) + " or more"
                               : info->min == info->max
                                   ? std::to_string(info->min)
                                   : std::to_string(info->min) + " or " + std::to_string(info->max);
            throw XPathError{"xpathFunctionArgs", e->pos, {{"name", info->name}, {"count", want}}};
        }
        return e;
    }

    std::string_view src_;
    Lexer lex_;
    std::vector<Token> toks_;
    size_t i_ = 0;
    int depth_ = 0;
};

// ---- values -----------------------------------------------------------------------------------

struct Value {
    Type t = Type::NodeSet;
    std::vector<Node> nodes;
    std::string s;
    double n = 0;
    bool b = false;
};

Value ofString(std::string s) {
    Value v;
    v.t = Type::String;
    v.s = std::move(s);
    return v;
}
Value ofNumber(double d) {
    Value v;
    v.t = Type::Number;
    v.n = d;
    return v;
}
Value ofBool(bool b) {
    Value v;
    v.t = Type::Boolean;
    v.b = b;
    return v;
}

// Characters (code points) of a UTF-8 string
std::vector<std::string_view> chars(std::string_view s) {
    std::vector<std::string_view> out;
    for (size_t i = 0; i < s.size();) {
        size_t n;
        decode(s, i, n);
        out.push_back(s.substr(i, n));
        i += n;
    }
    return out;
}

double roundHalfUp(double d) {
    if (std::isnan(d) || std::isinf(d)) return d;
    if (d == 0) return d;
    if (d < 0 && d >= -0.5) return -0.0;
    return std::floor(d + 0.5);
}

} // namespace

std::string numberToString(double d) {
    if (std::isnan(d)) return "NaN";
    if (std::isinf(d)) return d > 0 ? "Infinity" : "-Infinity";
    if (d == 0) return "0";
    char buf[64];
    auto res = std::to_chars(buf, buf + sizeof buf, d, std::chars_format::scientific);
    std::string sci(buf, res.ptr);
    // d.ddde±x: the shortest digits, then placed with no exponent
    bool neg = sci[0] == '-';
    if (neg) sci.erase(0, 1);
    size_t e = sci.find('e');
    std::string mant = sci.substr(0, e);
    int exp = std::stoi(sci.substr(e + 1));
    std::string digits;
    for (char c : mant) {
        if (c != '.') digits += c;
    }
    while (digits.size() > 1 && digits.back() == '0') digits.pop_back();
    // The point goes after digit exp + 1
    int point = exp + 1;
    std::string out;
    if (point <= 0) {
        out = "0." + std::string(static_cast<size_t>(-point), '0') + digits;
    } else if (static_cast<size_t>(point) >= digits.size()) {
        out = digits + std::string(static_cast<size_t>(point) - digits.size(), '0');
    } else {
        out = digits.substr(0, static_cast<size_t>(point)) + "." +
              digits.substr(static_cast<size_t>(point));
    }
    return neg ? "-" + out : out;
}

double stringToNumber(std::string_view s) {
    size_t i = 0, e = s.size();
    while (i < e && isSpace(s[i])) ++i;
    while (e > i && isSpace(s[e - 1])) --e;
    std::string_view t = s.substr(i, e - i);
    if (t.empty()) return std::nan("");
    size_t k = 0;
    if (t[0] == '-') k = 1;
    size_t digits = 0, dot = 0;
    for (size_t j = k; j < t.size(); ++j) {
        if (t[j] >= '0' && t[j] <= '9') {
            ++digits;
        } else if (t[j] == '.') {
            if (++dot > 1) return std::nan("");
        } else {
            return std::nan("");
        }
    }
    if (!digits) return std::nan("");
    double d = 0;
    std::string body(t.substr(k));
    if (body[0] == '.') body = "0" + body;
    if (body.back() == '.') body += "0";
    auto res = std::from_chars(body.data(), body.data() + body.size(), d);
    if (res.ec == std::errc::result_out_of_range) {
        // Past binary64 (digits before the point), or under it
        size_t lead = body.find_first_not_of('0');
        d = lead != std::string::npos && body[lead] != '.' ? std::numeric_limits<double>::infinity()
                                                           : 0.0;
    }
    return k ? -d : d;
}

size_t charPosition(std::string_view text, size_t byteOffset) {
    size_t chars = 1;
    for (size_t i = 0; i < byteOffset && i < text.size(); ++i) {
        if ((static_cast<unsigned char>(text[i]) & 0xC0) != 0x80) ++chars;
    }
    return chars;
}

std::shared_ptr<const Expr> parse(std::string_view text) {
    // The expression is UTF-8
    for (size_t i = 0; i < text.size();) {
        uint8_t c = static_cast<uint8_t>(text[i]);
        if (c < 0x80) {
            ++i;
            continue;
        }
        size_t n = c >= 0xF0 && c <= 0xF4 ? 4 : c >= 0xE0 ? 3 : c >= 0xC2 && c < 0xE0 ? 2 : 0;
        bool ok = n && i + n <= text.size();
        for (size_t k = 1; ok && k < n; ++k)
            ok = (static_cast<uint8_t>(text[i + k]) & 0xC0) == 0x80;
        if (!ok) throw XPathError{"xpathBadUtf8", i, {}};
        i += n;
    }
    Parser p(text);
    return p.run();
}

// ---- the document, as XPath sees it ------------------------------------------------------------

namespace {

enum class NK : uint8_t { Root, Element, Attribute, Text, Comment, PI, Namespace, None };

bool textLike(Kind k) {
    return k == Kind::Text || k == Kind::CData || k == Kind::String || k == Kind::Number ||
           k == Kind::True || k == Kind::False;
}

struct NsEntry {
    std::string prefix, uri;
    uint32_t decl = kNoItem; // the xmlns attribute that declared it
};

} // namespace

struct Evaluation::State {
    const record::Reader& r;
    EvalLimits lim;
    std::shared_ptr<const Expr> expr;
    uint64_t count = 0; // items
    uint32_t root = 0;  // the root node's item (count when it's above the record's root)
    bool virtualRoot = false;
    uint32_t recordRoot = 0;

    // The model, built in steps
    std::vector<uint32_t> parent, order, nsId;
    std::vector<std::string> uris{""};
    std::unordered_map<std::string, uint32_t> uriIds{{"", 0}};
    std::unordered_map<std::string, std::string> prefixes; // the document's (first declaration)
    std::string defaultNs;
    bool sawRootElement = false;
    // An HTML record (task 129): namespaces are the parser's (an element's style), the default
    // element namespace is HTML's, and an HTML element's name test matches lowercased (the HTML
    // Standard's "Interactions with XPath and XSLT"); html, svg, math and xlink are bound
    bool isHtml = false;
    struct BFrame {
        uint32_t item;
        uint32_t k;
        size_t scope;
    };
    std::vector<BFrame> bstack;
    std::vector<std::pair<std::string, uint32_t>> scope;
    uint32_t nextOrder = 1;
    bool built = false;

    uint64_t steps = 0, budget = UINT64_MAX;
    bool done = false;
    Value result;
    mutable std::unordered_map<uint32_t, std::vector<NsEntry>> nsCache;
    std::unordered_map<const Step*, std::string> resolved;

    State(const record::Reader& rd, const EvalLimits& l) : r(rd), lim(l) {}

    // ---- the work ---------------------------------------------------------------------------
    void tick(uint64_t n = 1) {
        steps += n;
        if (steps > lim.maxSteps) throw XPathError{"xpathTooMany", 0, {}};
        if (lim.check && (steps & 4095) < n) lim.check(lim.checkArg);
    }
    void sized(size_t n) const {
        if (n > lim.maxNodes) throw XPathError{"xpathTooMany", 0, {}};
    }

    Item item(uint32_t i) const {
        if (i >= count) {
            Item above;
            above.kind = Kind::Document;
            return above;
        }
        return r.rawItem(i);
    }

    // ---- building the model (one item a step) --------------------------------------------------
    uint32_t uriId(const std::string& u) {
        auto f = uriIds.find(u);
        if (f != uriIds.end()) return f->second;
        uint32_t id = static_cast<uint32_t>(uris.size());
        uris.push_back(u);
        uriIds.emplace(u, id);
        return id;
    }
    uint32_t lookup(const std::string& prefix) const {
        if (prefix == "xml") return UINT32_MAX - 1;
        for (size_t i = scope.size(); i-- > 0;) {
            if (scope[i].first == prefix) return scope[i].second;
        }
        return 0;
    }

    void begin() {
        count = r.itemCount();
        recordRoot = static_cast<uint32_t>(r.trailer().root);
        Item rt = r.rawItem(recordRoot);
        bool doc = rt.kind == Kind::Document ||
                   (rt.kind == Kind::Array && (rt.flags & record::kSynthetic));
        virtualRoot = !doc;
        root = virtualRoot ? static_cast<uint32_t>(count) : recordRoot;
        parent.assign(count + 1, kNoItem);
        order.assign(count + 1, 0);
        nsId.assign(count + 1, 0);
        // The xml namespace's id
        uriId(std::string(kXmlNs));
        isHtml = r.format() == record::kFormatHtml;
        if (isHtml) {
            defaultNs = std::string(kXhtmlNs);
            sawRootElement = true;
            prefixes.emplace("html", std::string(kXhtmlNs));
            prefixes.emplace("svg", std::string(html::elementNamespaceUri(html::kNsSvg)));
            prefixes.emplace("math", std::string(html::elementNamespaceUri(html::kNsMath)));
            prefixes.emplace("xlink", std::string(html::attributeNamespaceUri(html::kNsXlink)));
        }
        if (virtualRoot) parent[recordRoot] = root;
        bstack.push_back({root, 0, 0});
        enterNode(root);
    }

    void enterNode(uint32_t i) {
        order[i] = i == root ? 0 : nextOrder++;
        if (i >= count) return;
        Item it = item(i);
        if (it.kind != Kind::Element) return;
        if (isHtml) {
            nsId[i] =
                uriId(std::string(html::elementNamespaceUri(record::style::htmlNs(it.style))));
            for (uint32_t k = 0; k < it.attrs; ++k) {
                uint32_t a = it.first + k;
                order[a] = nextOrder++;
                parent[a] = i;
                uint8_t ans = record::style::htmlNs(item(a).style);
                if (ans != html::kNsNone)
                    nsId[a] = uriId(std::string(html::attributeNamespaceUri(ans)));
            }
            return;
        }
        // Its declarations, then its name's namespace and its attributes'
        for (uint32_t k = 0; k < it.attrs; ++k) {
            uint32_t a = it.first + k;
            Item at = item(a);
            if (!(at.style & record::style::kXmlNsDecl)) continue;
            std::string n = r.key(at);
            std::string prefix = n.size() > 6 ? n.substr(6) : "";
            std::string uri = r.text(at);
            scope.push_back({prefix, uriId(uri)});
            if (!prefix.empty() && !prefixes.count(prefix)) prefixes.emplace(prefix, uri);
        }
        std::string q = r.key(it);
        size_t c = q.find(':');
        uint32_t ns = lookup(c == std::string::npos ? "" : q.substr(0, c));
        nsId[i] = ns == UINT32_MAX - 1 ? 1 : ns;
        if (!sawRootElement) {
            sawRootElement = true;
            uint32_t d = lookup("");
            defaultNs = d < uris.size() ? uris[d] : "";
        }
        for (uint32_t k = 0; k < it.attrs; ++k) {
            uint32_t a = it.first + k;
            order[a] = nextOrder++;
            parent[a] = i;
            Item at = item(a);
            if (at.style & record::style::kXmlNsDecl) continue;
            std::string an = r.key(at);
            size_t ac = an.find(':');
            if (ac != std::string::npos) {
                uint32_t id = lookup(an.substr(0, ac));
                nsId[a] = id == UINT32_MAX - 1 ? 1 : id;
            }
        }
    }

    // About `n` items of the model; true once built
    bool build(uint64_t n) {
        while (!bstack.empty()) {
            if (n-- == 0) return false;
            tick();
            BFrame& f = bstack.back();
            Item it = item(f.item);
            uint32_t from = it.kind == Kind::Element ? it.attrs : 0;
            uint32_t total = f.item == root && virtualRoot ? 1 : it.container() ? it.count : 0;
            if (f.k == 0) f.k = from;
            if (f.k >= total) {
                scope.resize(f.scope);
                bstack.pop_back();
                continue;
            }
            uint32_t c = f.item == root && virtualRoot ? recordRoot : it.first + f.k;
            ++f.k;
            // An item under two of a query's matches belongs to the first (its subtree once)
            if (order[c] != 0) continue;
            parent[c] = f.item;
            size_t mark = scope.size();
            enterNode(c);
            Item ci = item(c);
            if (ci.container()) {
                bstack.push_back({c, 0, mark});
            } else {
                scope.resize(mark);
            }
        }
        built = true;
        return true;
    }

    // ---- nodes ------------------------------------------------------------------------------
    NK kind(const Node& n) const {
        if (n.ns) return NK::Namespace;
        if (n.item == root) return NK::Root;
        Item it = item(n.item);
        switch (it.kind) {
        case Kind::Element:
            return NK::Element;
        case Kind::Attribute:
            return (it.style & record::style::kXmlNsDecl) ? NK::None : NK::Attribute;
        case Kind::Comment:
            return NK::Comment;
        case Kind::PI:
            return NK::PI;
        case Kind::Document:
        case Kind::Doctype:
            return NK::None;
        case Kind::Array:
            return (it.flags & record::kSynthetic) ? NK::Root : NK::None;
        default:
            return textLike(it.kind) ? NK::Text : NK::None;
        }
    }
    uint64_t key(const Node& n) const {
        if (n.ns) return (uint64_t{order[n.item]} << 21) | n.ns;
        return uint64_t{order[n.item]} << 21;
    }
    void sortUnique(std::vector<Node>& v) const {
        std::sort(v.begin(), v.end(),
                  [&](const Node& a, const Node& b) { return key(a) < key(b); });
        v.erase(std::unique(v.begin(), v.end()), v.end());
    }
    Node parentOf(const Node& n) const {
        if (n.ns) return {n.item, 0};
        if (n.item == root) return {kNoItem, 0};
        return {parent[n.item], 0};
    }

    // The content children of a node (no attribute, no doctype; adjacent texts as one, by the
    // first): their item indexes
    void children(uint32_t p, std::vector<Node>& out) {
        if (p == root && virtualRoot) {
            if (kind({recordRoot, 0}) != NK::None) out.push_back({recordRoot, 0});
            return;
        }
        Item it = item(p);
        if (!it.container()) return;
        uint32_t from = it.kind == Kind::Element ? it.attrs : 0;
        bool prevText = false;
        for (uint32_t k = from; k < it.count; ++k) {
            tick();
            uint32_t c = it.first + k;
            Item ci = item(c);
            bool t = textLike(ci.kind);
            if (t && prevText) continue;
            prevText = t;
            if (ci.kind == Kind::Doctype || ci.kind == Kind::Attribute) continue;
            out.push_back({c, 0});
        }
        sized(out.size());
    }
    // The items of a text node (the run from its first)
    uint32_t textEnd(uint32_t first) const {
        uint32_t p = parent[first];
        if (p == kNoItem || (p == root && virtualRoot)) return first + 1;
        Item pi = item(p);
        uint32_t end = pi.first + pi.count;
        uint32_t k = first + 1;
        while (k < end && textLike(item(k).kind)) ++k;
        return k;
    }
    std::vector<NsEntry>& namespacesOf(uint32_t el) const {
        auto f = nsCache.find(el);
        if (f != nsCache.end()) return f->second;
        std::map<std::string, NsEntry> m;
        // HTML's (task 129): no declarations; an element's own namespace is its default
        if (isHtml && el < count && item(el).kind == Kind::Element) {
            m.emplace("", NsEntry{"", uris[nsId[el]], kNoItem});
        }
        for (uint32_t e = el; !isHtml && e != kNoItem && e != root; e = parent[e]) {
            Item it = item(e);
            if (it.kind != Kind::Element) continue;
            for (uint32_t k = 0; k < it.attrs; ++k) {
                Item a = item(it.first + k);
                if (!(a.style & record::style::kXmlNsDecl)) continue;
                std::string n = r.key(a);
                std::string prefix = n.size() > 6 ? n.substr(6) : "";
                if (!m.count(prefix)) m.emplace(prefix, NsEntry{prefix, r.text(a), it.first + k});
            }
        }
        m.emplace("xml", NsEntry{"xml", std::string(kXmlNs), kNoItem});
        std::vector<NsEntry> v;
        for (auto& [p, e] : m) {
            if (e.uri.empty()) continue; // xmlns="": no default namespace
            v.push_back(e);
        }
        return nsCache.emplace(el, std::move(v)).first->second;
    }

    // Names: the QName, the local part, the namespace URI
    std::string qname(const Node& n) const {
        NK k = kind(n);
        if (k == NK::Namespace) return namespacesOf(n.item)[n.ns - 1].prefix;
        if (k == NK::Element || k == NK::Attribute || k == NK::PI) return r.key(item(n.item));
        return {};
    }
    std::string localName(const Node& n) const {
        std::string q = qname(n);
        if (kind(n) == NK::Namespace || kind(n) == NK::PI) return q;
        size_t c = q.find(':');
        return c == std::string::npos ? q : q.substr(c + 1);
    }
    const std::string& uri(const Node& n) const {
        static const std::string none;
        NK k = kind(n);
        if (k != NK::Element && k != NK::Attribute) return none;
        uint32_t id = nsId[n.item];
        return id < uris.size() ? uris[id] : none;
    }

    // The string-value (5.1 .. 5.7)
    std::string stringValue(const Node& n) const {
        NK k = kind(n);
        switch (k) {
        case NK::Namespace:
            return namespacesOf(n.item)[n.ns - 1].uri;
        case NK::Attribute:
        case NK::Comment:
        case NK::PI:
            return r.text(item(n.item));
        case NK::Text: {
            std::string s;
            uint32_t e = textEnd(n.item);
            for (uint32_t i = n.item; i < e; ++i) s += r.text(item(i));
            return s;
        }
        case NK::Root:
        case NK::Element: {
            // Every text descendant, in document order
            std::string s;
            std::vector<std::pair<uint32_t, uint32_t>> st;
            auto push = [&](uint32_t c) {
                if (c == root && virtualRoot) {
                    st.push_back({c, 0});
                    return;
                }
                Item it = item(c);
                if (it.container()) st.push_back({c, it.kind == Kind::Element ? it.attrs : 0});
            };
            push(n.item);
            while (!st.empty()) {
                auto& [p, k2] = st.back();
                uint32_t total, first;
                if (p == root && virtualRoot) {
                    total = 1;
                    first = recordRoot;
                    if (k2 >= total) {
                        st.pop_back();
                        continue;
                    }
                    ++k2;
                    Item ci = item(first);
                    if (textLike(ci.kind)) {
                        s += r.text(ci);
                    } else {
                        push(first);
                    }
                    continue;
                }
                Item it = item(p);
                total = it.count;
                if (k2 >= total) {
                    st.pop_back();
                    continue;
                }
                uint32_t c = it.first + k2++;
                Item ci = item(c);
                if (textLike(ci.kind)) {
                    s += r.text(ci);
                } else if (ci.kind == Kind::Element) {
                    push(c);
                }
            }
            return s;
        }
        default:
            return {};
        }
    }

    // ---- node tests -------------------------------------------------------------------------
    const std::string& resolve(const Step& s, const std::string& prefix) {
        auto f = resolved.find(&s);
        if (f != resolved.end()) return f->second;
        std::string u;
        if (prefix == "xml") {
            u = kXmlNs;
        } else {
            auto p = prefixes.find(prefix);
            if (p == prefixes.end())
                throw XPathError{"xpathUnboundPrefix", s.pos, {{"prefix", prefix}}};
            u = p->second;
        }
        return resolved.emplace(&s, u).first->second;
    }
    // An HTML element, or an HTML element's attribute: its name test matches lowercased
    bool htmlNamed(const Node& n, NK k) const {
        if (k == NK::Element) return uri(n) == kXhtmlNs;
        if (k == NK::Attribute) {
            uint32_t p = parent[n.item];
            return p != kNoItem && uri({p, 0}) == kXhtmlNs;
        }
        return false;
    }
    static std::string asciiLower(const std::string& v) {
        std::string o = v;
        for (char& c : o) {
            if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + 0x20);
        }
        return o;
    }
    bool matches(const Step& s, const Node& n) {
        NK k = kind(n);
        if (k == NK::None) return false;
        NK principal = s.axis == Axis::Attribute   ? NK::Attribute
                       : s.axis == Axis::Namespace ? NK::Namespace
                                                   : NK::Element;
        switch (s.test) {
        case Test::Node:
            return true;
        case Test::Text:
            return k == NK::Text;
        case Test::Comment:
            return k == NK::Comment;
        case Test::PI:
            return k == NK::PI && (!s.piName || qname(n) == s.local);
        case Test::AnyName:
            return k == principal;
        case Test::NsAny:
            if (k != principal || k == NK::Namespace) return false;
            return uri(n) == resolve(s, s.prefix);
        case Test::Name: {
            if (k != principal) return false;
            if (k == NK::Namespace) return !s.hasPrefix && qname(n) == s.local;
            if (isHtml && htmlNamed(n, k)) {
                if (localName(n) != asciiLower(s.local)) return false;
            } else if (localName(n) != s.local) {
                return false;
            }
            const std::string& want = s.hasPrefix        ? resolve(s, s.prefix)
                                      : k == NK::Element ? defaultNs
                                                         : uris[0];
            return uri(n) == want;
        }
        }
        return false;
    }

    // ---- axes -------------------------------------------------------------------------------
    // A walk along an axis from a node, in the axis's order, a node a call
    struct Frame {
        std::vector<Node> kids;
        size_t k = 0;
    };
    struct Walk {
        Axis axis = Axis::Self;
        Node origin;
        std::vector<Node> list; // the axes worked out at once
        size_t at = 0;
        bool started = false;
        // descendant and following: a pre-order walk, a frame per container open
        std::vector<Frame> st;
        // following: the node whose later siblings come next, and those still to come (nearest
        // last)
        uint32_t climb = kNoItem;
        std::vector<Node> later;
    };
    void open(Walk& w, uint32_t container) {
        Frame f;
        children(container, f.kids);
        w.st.push_back(std::move(f));
    }

    void startWalk(Walk& w) {
        w.started = true;
        Node n = w.origin;
        NK k = kind(n);
        switch (w.axis) {
        case Axis::Self:
            w.list.push_back(n);
            break;
        case Axis::Child:
            if (k == NK::Root || k == NK::Element) children(n.item, w.list);
            break;
        case Axis::Attribute:
            if (k == NK::Element) {
                Item it = item(n.item);
                for (uint32_t a = 0; a < it.attrs; ++a) {
                    Item at = item(it.first + a);
                    if (!(at.style & record::style::kXmlNsDecl))
                        w.list.push_back({it.first + a, 0});
                }
            }
            break;
        case Axis::Namespace:
            if (k == NK::Element) {
                auto& v = namespacesOf(n.item);
                for (uint32_t i = 0; i < v.size(); ++i) w.list.push_back({n.item, i + 1});
            }
            break;
        case Axis::Parent: {
            Node p = parentOf(n);
            if (p.item != kNoItem) w.list.push_back(p);
            break;
        }
        case Axis::Ancestor:
        case Axis::AncestorOrSelf: {
            if (w.axis == Axis::AncestorOrSelf) w.list.push_back(n);
            for (Node p = parentOf(n); p.item != kNoItem; p = parentOf(p)) {
                tick();
                w.list.push_back(p);
            }
            break;
        }
        case Axis::FollowingSibling:
        case Axis::PrecedingSibling: {
            if (k == NK::Attribute || k == NK::Namespace || k == NK::Root) break;
            std::vector<Node> sib;
            Node p = parentOf(n);
            children(p.item, sib);
            auto me = std::find(sib.begin(), sib.end(), n);
            if (me == sib.end()) break;
            if (w.axis == Axis::FollowingSibling) {
                w.list.assign(me + 1, sib.end());
            } else {
                w.list.assign(std::make_reverse_iterator(me), sib.rend());
            }
            break;
        }
        case Axis::Descendant:
        case Axis::DescendantOrSelf:
            if (w.axis == Axis::DescendantOrSelf) w.list.push_back(n);
            if (k == NK::Root || k == NK::Element) open(w, n.item);
            break;
        case Axis::Following: {
            // An attribute's or a namespace's: its element's content first
            Node from = n;
            if (k == NK::Attribute || k == NK::Namespace) {
                from = parentOf(n);
                open(w, from.item);
            }
            w.climb = from.item;
            break;
        }
        case Axis::Preceding: {
            // Every node before it in document order but its ancestors, nearest first
            Node target = (k == NK::Attribute || k == NK::Namespace) ? parentOf(n) : n;
            std::vector<uint32_t> anc;
            for (Node p = target; p.item != kNoItem; p = parentOf(p)) anc.push_back(p.item);
            uint64_t stop = key(target);
            std::vector<Node> all;
            Walk d;
            open(d, root);
            Node c;
            while (descend(d, c)) {
                if (key(c) >= stop) break;
                tick();
                if (std::find(anc.begin(), anc.end(), c.item) == anc.end()) all.push_back(c);
                sized(all.size());
            }
            w.list.assign(all.rbegin(), all.rend());
            break;
        }
        }
        sized(w.list.size());
    }

    // The next node of a pre-order walk of the open frames' content
    bool descend(Walk& w, Node& out) {
        while (!w.st.empty()) {
            Frame& f = w.st.back();
            if (f.k >= f.kids.size()) {
                w.st.pop_back();
                continue;
            }
            Node c = f.kids[f.k++];
            if (kind(c) == NK::Element) open(w, c.item);
            out = c;
            return true;
        }
        return false;
    }

    // The next node; false at the walk's end
    bool next(Walk& w, Node& out) {
        if (!w.started) startWalk(w);
        if (w.at < w.list.size()) {
            out = w.list[w.at++];
            return true;
        }
        if (w.axis == Axis::Descendant || w.axis == Axis::DescendantOrSelf) return descend(w, out);
        if (w.axis != Axis::Following) return false;
        while (true) {
            // A sibling's descendants before the siblings after it
            if (descend(w, out)) return true;
            if (!w.later.empty()) {
                Node sb = w.later.back();
                w.later.pop_back();
                if (kind(sb) == NK::Element) open(w, sb.item);
                out = sb;
                return true;
            }
            // Climb: the later siblings of the node, then of its parent, ...
            if (w.climb == kNoItem || w.climb == root) return false;
            uint32_t c = w.climb;
            Node p = parentOf({c, 0});
            w.climb = p.item;
            if (p.item == kNoItem) return false;
            std::vector<Node> sib;
            children(p.item, sib);
            auto me = std::find_if(sib.begin(), sib.end(), [&](const Node& x) {
                return x.item == c || (kind(x) == NK::Text && x.item <= c && textEnd(x.item) > c);
            });
            if (me == sib.end()) continue;
            for (auto it = sib.rbegin(); it != std::make_reverse_iterator(me + 1); ++it)
                w.later.push_back(*it);
        }
    }

    // ---- evaluation (whole) -----------------------------------------------------------------
    struct Ctx {
        Node node;
        uint64_t pos = 1, size = 1;
    };

    std::unordered_map<const Expr*, Value> memo; // the outer paths, evaluated in steps

    Value eval(const Expr& e, const Ctx& c, bool top) {
        tick();
        if (top) {
            auto m = memo.find(&e);
            if (m != memo.end()) return m->second;
        }
        switch (e.k) {
        case EK::Or:
            return ofBool(boolean(eval(*e.kids[0], c, top)) || boolean(eval(*e.kids[1], c, top)));
        case EK::And:
            return ofBool(boolean(eval(*e.kids[0], c, top)) && boolean(eval(*e.kids[1], c, top)));
        case EK::Eq:
        case EK::Ne:
        case EK::Lt:
        case EK::Le:
        case EK::Gt:
        case EK::Ge:
            return ofBool(compare(e.k, eval(*e.kids[0], c, top), eval(*e.kids[1], c, top)));
        case EK::Add:
        case EK::Sub:
        case EK::Mul:
        case EK::Div:
        case EK::Mod: {
            double a = number(eval(*e.kids[0], c, top)), b = number(eval(*e.kids[1], c, top));
            switch (e.k) {
            case EK::Add:
                return ofNumber(a + b);
            case EK::Sub:
                return ofNumber(a - b);
            case EK::Mul:
                return ofNumber(a * b);
            case EK::Div:
                return ofNumber(a / b);
            default:
                return ofNumber(std::fmod(a, b));
            }
        }
        case EK::Neg:
            return ofNumber(-number(eval(*e.kids[0], c, top)));
        case EK::Union: {
            Value a = eval(*e.kids[0], c, top), b = eval(*e.kids[1], c, top);
            if (a.t != Type::NodeSet)
                throw XPathError{"xpathNotNodeSet", e.kids[0]->pos, {{"what", "`|`"}}};
            if (b.t != Type::NodeSet)
                throw XPathError{"xpathNotNodeSet", e.kids[1]->pos, {{"what", "`|`"}}};
            a.nodes.insert(a.nodes.end(), b.nodes.begin(), b.nodes.end());
            sized(a.nodes.size());
            sortUnique(a.nodes);
            return a;
        }
        case EK::Path: {
            PathRun p(*this, e, c, top);
            uint64_t inf = UINT64_MAX;
            p.run(inf);
            Value v;
            v.nodes = std::move(p.ctx);
            return v;
        }
        case EK::Filter: {
            Value v = eval(*e.kids[0], c, top);
            if (v.t != Type::NodeSet)
                throw XPathError{"xpathNotNodeSet", e.pos, {{"what", "a predicate"}}};
            for (auto& p : e.preds) v.nodes = filter(*p, v.nodes);
            return v;
        }
        case EK::Literal:
            return ofString(e.str);
        case EK::Number:
            return ofNumber(e.num);
        case EK::Func:
            return call(e, c, top);
        }
        return {};
    }

    // A predicate over nodes in their axis's order: positions 1.. in that order
    std::vector<Node> filter(const Expr& p, const std::vector<Node>& in) {
        std::vector<Node> out;
        for (size_t i = 0; i < in.size(); ++i) {
            if (test(p, {in[i], i + 1, in.size()})) out.push_back(in[i]);
        }
        return out;
    }
    bool test(const Expr& p, const Ctx& c) {
        Value v = eval(p, c, false);
        if (v.t == Type::Number) return v.n == static_cast<double>(c.pos);
        return boolean(v);
    }

    // ---- conversions (4.2 .. 4.4)
    // ----------------------------------------------------------------
    std::string string(const Value& v) const {
        switch (v.t) {
        case Type::NodeSet:
            return v.nodes.empty() ? std::string() : stringValue(v.nodes[0]);
        case Type::String:
            return v.s;
        case Type::Number:
            return numberToString(v.n);
        default:
            return v.b ? "true" : "false";
        }
    }
    double number(const Value& v) const {
        switch (v.t) {
        case Type::Number:
            return v.n;
        case Type::Boolean:
            return v.b ? 1 : 0;
        default:
            return stringToNumber(string(v));
        }
    }
    bool boolean(const Value& v) const {
        switch (v.t) {
        case Type::NodeSet:
            return !v.nodes.empty();
        case Type::String:
            return !v.s.empty();
        case Type::Number:
            return v.n != 0 && !std::isnan(v.n);
        default:
            return v.b;
        }
    }

    // 3.4: comparisons, node-sets by their nodes' string-values
    static bool cmpNum(EK k, double a, double b) {
        switch (k) {
        case EK::Eq:
            return a == b;
        case EK::Ne:
            return a != b;
        case EK::Lt:
            return a < b;
        case EK::Le:
            return a <= b;
        case EK::Gt:
            return a > b;
        default:
            return a >= b;
        }
    }
    static EK flip(EK k) {
        switch (k) {
        case EK::Lt:
            return EK::Gt;
        case EK::Le:
            return EK::Ge;
        case EK::Gt:
            return EK::Lt;
        case EK::Ge:
            return EK::Le;
        default:
            return k;
        }
    }
    bool compare(EK k, const Value& a, const Value& b) {
        bool eq = k == EK::Eq || k == EK::Ne;
        if (a.t == Type::NodeSet && b.t == Type::NodeSet) {
            std::vector<std::string> bs;
            for (const Node& n : b.nodes) bs.push_back(stringValue(n));
            for (const Node& n : a.nodes) {
                std::string as = stringValue(n);
                for (const std::string& s : bs) {
                    tick();
                    if (eq ? ((as == s) == (k == EK::Eq))
                           : cmpNum(k, stringToNumber(as), stringToNumber(s)))
                        return true;
                }
            }
            return false;
        }
        if (a.t == Type::NodeSet || b.t == Type::NodeSet) {
            const Value& ns = a.t == Type::NodeSet ? a : b;
            const Value& o = a.t == Type::NodeSet ? b : a;
            EK kk = a.t == Type::NodeSet ? k : flip(k);
            if (o.t == Type::Boolean) return cmpScalar(kk, ofBool(boolean(ns)), o);
            for (const Node& n : ns.nodes) {
                tick();
                std::string s = stringValue(n);
                if (o.t == Type::Number || !eq) {
                    if (cmpNum(kk, stringToNumber(s), number(o))) return true;
                } else if ((s == string(o)) == (kk == EK::Eq)) {
                    return true;
                }
            }
            return false;
        }
        return cmpScalar(k, a, b);
    }
    bool cmpScalar(EK k, const Value& a, const Value& b) const {
        if (k == EK::Eq || k == EK::Ne) {
            bool same;
            if (a.t == Type::Boolean || b.t == Type::Boolean)
                same = boolean(a) == boolean(b);
            else if (a.t == Type::Number || b.t == Type::Number)
                same = number(a) == number(b);
            else
                same = string(a) == string(b);
            return k == EK::Eq ? same : !same;
        }
        return cmpNum(k, number(a), number(b));
    }

    // ---- the functions (4)
    // ------------------------------------------------------------------------
    std::vector<Node> nodeArg(const Expr& e, size_t i, const Ctx& c, bool top) {
        Value v = eval(*e.kids[i], c, top);
        if (v.t != Type::NodeSet) {
            throw XPathError{"xpathNotNodeSet", e.kids[i]->pos, {{"what", "`" + e.str + "()`"}}};
        }
        return std::move(v.nodes);
    }
    std::string strArg(const Expr& e, size_t i, const Ctx& c, bool top) {
        return string(eval(*e.kids[i], c, top));
    }
    // The node a name function looks at: its argument's first, or the context node
    bool nameNode(const Expr& e, const Ctx& c, bool top, Node& n) {
        if (e.kids.empty()) {
            n = c.node;
            return true;
        }
        auto v = nodeArg(e, 0, c, top);
        if (v.empty()) return false;
        n = v[0];
        return true;
    }

    Value call(const Expr& e, const Ctx& c, bool top) {
        switch (e.fn) {
        case Fn::Last:
            return ofNumber(static_cast<double>(c.size));
        case Fn::Position:
            return ofNumber(static_cast<double>(c.pos));
        case Fn::Count:
            return ofNumber(static_cast<double>(nodeArg(e, 0, c, top).size()));
        case Fn::Id: {
            Value a = eval(*e.kids[0], c, top);
            std::vector<std::string> ids;
            auto split = [&](const std::string& s) {
                size_t i = 0;
                while (i < s.size()) {
                    while (i < s.size() && isSpace(s[i])) ++i;
                    size_t j = i;
                    while (j < s.size() && !isSpace(s[j])) ++j;
                    if (j > i) ids.push_back(s.substr(i, j - i));
                    i = j;
                }
            };
            if (a.t == Type::NodeSet) {
                for (const Node& n : a.nodes) split(stringValue(n));
            } else {
                split(string(a));
            }
            // The elements with an attribute the DTD declares as ID of that value
            Value v;
            if (ids.empty()) return v;
            for (uint32_t i = 0; i < count; ++i) {
                tick();
                Item it = item(i);
                if (it.kind != Kind::Attribute || !(it.style & record::style::kXmlId)) continue;
                std::string val = r.text(it);
                if (std::find(ids.begin(), ids.end(), val) != ids.end() && parent[i] != kNoItem) {
                    v.nodes.push_back({parent[i], 0});
                }
            }
            sortUnique(v.nodes);
            return v;
        }
        case Fn::LocalName: {
            Node n;
            if (!nameNode(e, c, top, n)) return ofString("");
            return ofString(localName(n));
        }
        case Fn::NamespaceUri: {
            Node n;
            if (!nameNode(e, c, top, n)) return ofString("");
            return ofString(uri(n));
        }
        case Fn::Name: {
            Node n;
            if (!nameNode(e, c, top, n)) return ofString("");
            return ofString(qname(n));
        }
        case Fn::String:
            if (e.kids.empty()) return ofString(stringValue(c.node));
            return ofString(strArg(e, 0, c, top));
        case Fn::Concat: {
            std::string s;
            for (size_t i = 0; i < e.kids.size(); ++i) s += strArg(e, i, c, top);
            return ofString(std::move(s));
        }
        case Fn::StartsWith: {
            std::string a = strArg(e, 0, c, top), b = strArg(e, 1, c, top);
            return ofBool(a.compare(0, b.size(), b) == 0 && a.size() >= b.size());
        }
        case Fn::Contains: {
            std::string a = strArg(e, 0, c, top), b = strArg(e, 1, c, top);
            return ofBool(a.find(b) != std::string::npos);
        }
        case Fn::SubstringBefore: {
            std::string a = strArg(e, 0, c, top), b = strArg(e, 1, c, top);
            size_t f = a.find(b);
            return ofString(f == std::string::npos ? "" : a.substr(0, f));
        }
        case Fn::SubstringAfter: {
            std::string a = strArg(e, 0, c, top), b = strArg(e, 1, c, top);
            size_t f = a.find(b);
            return ofString(f == std::string::npos ? "" : a.substr(f + b.size()));
        }
        case Fn::Substring: {
            std::string s = strArg(e, 0, c, top);
            double start = roundHalfUp(number(eval(*e.kids[1], c, top)));
            double len = e.kids.size() > 2 ? roundHalfUp(number(eval(*e.kids[2], c, top)))
                                           : std::numeric_limits<double>::infinity();
            // The characters at positions p with start <= p < start + len (4.2)
            auto cs = chars(s);
            std::string out;
            for (size_t i = 0; i < cs.size(); ++i) {
                double p = static_cast<double>(i + 1);
                if (p >= start && p < start + len) out += cs[i];
            }
            return ofString(std::move(out));
        }
        case Fn::StringLength: {
            std::string str = e.kids.empty() ? stringValue(c.node) : strArg(e, 0, c, top);
            return ofNumber(static_cast<double>(chars(str).size()));
        }
        case Fn::NormalizeSpace: {
            std::string s = e.kids.empty() ? stringValue(c.node) : strArg(e, 0, c, top);
            std::string out;
            for (char ch : s) {
                if (isSpace(ch)) {
                    if (!out.empty() && out.back() != ' ') out += ' ';
                } else {
                    out += ch;
                }
            }
            if (!out.empty() && out.back() == ' ') out.pop_back();
            return ofString(std::move(out));
        }
        case Fn::Translate: {
            // The views point into these strings, which live to the end
            std::string src = strArg(e, 0, c, top);
            std::string fromS = strArg(e, 1, c, top), toS = strArg(e, 2, c, top);
            auto s = chars(src);
            auto from = chars(fromS), to = chars(toS);
            std::string out;
            for (auto ch : s) {
                auto f = std::find(from.begin(), from.end(), ch);
                if (f == from.end()) {
                    out += ch;
                } else {
                    size_t i = static_cast<size_t>(f - from.begin());
                    if (i < to.size()) out += to[i];
                }
            }
            return ofString(std::move(out));
        }
        case Fn::Boolean:
            return ofBool(boolean(eval(*e.kids[0], c, top)));
        case Fn::Not:
            return ofBool(!boolean(eval(*e.kids[0], c, top)));
        case Fn::True:
            return ofBool(true);
        case Fn::False:
            return ofBool(false);
        case Fn::Lang: {
            std::string want = strArg(e, 0, c, top);
            // xml:lang on the context node or its nearest ancestor
            for (Node n = kind(c.node) == NK::Element ? c.node : parentOf(c.node);
                 n.item != kNoItem; n = parentOf(n)) {
                if (kind(n) != NK::Element) continue;
                Item it = item(n.item);
                for (uint32_t a = 0; a < it.attrs; ++a) {
                    Item at = item(it.first + a);
                    if (r.key(at) != "xml:lang") continue;
                    std::string l = r.text(at);
                    auto low = [](std::string s) {
                        for (char& ch : s) {
                            if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
                        }
                        return s;
                    };
                    std::string ll = low(l), ww = low(want);
                    return ofBool(ll == ww ||
                                  (ll.size() > ww.size() && ll.compare(0, ww.size(), ww) == 0 &&
                                   ll[ww.size()] == '-'));
                }
            }
            return ofBool(false);
        }
        case Fn::Number:
            if (e.kids.empty()) return ofNumber(stringToNumber(stringValue(c.node)));
            return ofNumber(number(eval(*e.kids[0], c, top)));
        case Fn::Sum: {
            double s = 0;
            for (const Node& n : nodeArg(e, 0, c, top)) s += stringToNumber(stringValue(n));
            return ofNumber(s);
        }
        case Fn::Floor:
            return ofNumber(std::floor(number(eval(*e.kids[0], c, top))));
        case Fn::Ceiling:
            return ofNumber(std::ceil(number(eval(*e.kids[0], c, top))));
        case Fn::Round:
            return ofNumber(roundHalfUp(number(eval(*e.kids[0], c, top))));
        }
        return {};
    }

    // ---- a path, in steps ---------------------------------------------------------------------
    struct PathRun {
        State& s;
        const Expr& e;
        Ctx start;
        bool top;
        bool headDone = false;
        std::vector<Node> ctx;
        size_t step = 0, ci = 0;
        bool walking = false;
        Walk walk;
        std::vector<Node> cand;
        size_t pi = 0, ki = 0;
        std::vector<Node> kept;
        std::vector<Node> out;
        bool filtering = false;

        PathRun(State& st, const Expr& ex, const Ctx& c, bool t) : s(st), e(ex), start(c), top(t) {}

        // True once done (ctx holds the result); `budget` counts down
        bool run(uint64_t& budget) {
            if (!headDone) {
                headDone = true;
                if (e.hasHead) {
                    Value v = s.eval(*e.kids[0], start, top);
                    if (v.t != Type::NodeSet) {
                        throw XPathError{
                            "xpathNotNodeSet", e.kids[0]->pos, {{"what", "a path's step"}}};
                    }
                    ctx = std::move(v.nodes);
                } else if (e.absolute) {
                    ctx = {{s.root, 0}};
                } else {
                    ctx = {start.node};
                }
            }
            while (step < e.steps.size()) {
                const Step& st = e.steps[step];
                // A prefix the document doesn't declare is an error, whether or not a node is
                // looked at (2.3)
                if (st.hasPrefix && st.axis != Axis::Namespace) s.resolve(st, st.prefix);
                while (ci < ctx.size()) {
                    if (!walking && !filtering) {
                        walk = Walk{};
                        walk.axis = st.axis;
                        walk.origin = ctx[ci];
                        cand.clear();
                        walking = true;
                    }
                    if (walking) {
                        Node n;
                        while (true) {
                            if (budget == 0) return false;
                            --budget;
                            if (!s.next(walk, n)) break;
                            s.tick();
                            if (s.matches(st, n)) {
                                cand.push_back(n);
                                s.sized(cand.size());
                            }
                        }
                        walking = false;
                        filtering = true;
                        pi = 0;
                        ki = 0;
                        kept.clear();
                    }
                    // The predicates, one after another, positions in the axis's order
                    while (pi < st.preds.size()) {
                        const Expr& p = *st.preds[pi];
                        while (ki < cand.size()) {
                            if (budget == 0) return false;
                            --budget;
                            if (s.test(p, {cand[ki], ki + 1, cand.size()}))
                                kept.push_back(cand[ki]);
                            ++ki;
                        }
                        cand.swap(kept);
                        kept.clear();
                        ki = 0;
                        ++pi;
                    }
                    filtering = false;
                    out.insert(out.end(), cand.begin(), cand.end());
                    s.sized(out.size());
                    ++ci;
                }
                s.sortUnique(out);
                ctx.swap(out);
                out.clear();
                ci = 0;
                ++step;
            }
            return true;
        }
    };

    // ---- the outer paths, in steps --------------------------------------------------------------
    std::vector<const Expr*> outer; // post-order: inner paths first
    size_t outerAt = 0;
    std::unique_ptr<PathRun> running;

    void collect(const Expr& e) {
        for (auto& k : e.kids) collect(*k);
        // A path's head and a union's sides are outer too; predicates aren't
        if (e.k == EK::Path) outer.push_back(&e);
    }
};

Evaluation::Evaluation(std::shared_ptr<const Expr> e, const record::Reader& r,
                       const EvalLimits& limits)
    : s_(std::make_unique<State>(r, limits)) {
    s_->expr = std::move(e);
    s_->collect(*s_->expr);
}

Evaluation::~Evaluation() = default;

bool Evaluation::step(uint64_t steps) {
    State& s = *s_;
    if (s.done) return true;
    uint64_t budget = std::max<uint64_t>(steps, 1);
    if (!s.built) {
        if (s.parent.empty()) s.begin();
        if (!s.build(budget)) return false;
        budget = std::max<uint64_t>(budget / 2, 1);
    }
    State::Ctx top{{s.root, 0}, 1, 1};
    while (s.outerAt < s.outer.size()) {
        const Expr* p = s.outer[s.outerAt];
        if (!s.running) s.running = std::make_unique<State::PathRun>(s, *p, top, true);
        if (!s.running->run(budget)) return false;
        Value v;
        v.nodes = std::move(s.running->ctx);
        s.memo[p] = std::move(v);
        s.running.reset();
        ++s.outerAt;
    }
    s.result = s.eval(*s.expr, top, true);
    s.memo.clear();
    s.done = true;
    return true;
}

bool Evaluation::done() const {
    return s_->done;
}
uint64_t Evaluation::steps() const {
    return s_->steps;
}
Type Evaluation::type() const {
    return s_->result.t;
}
const std::vector<Node>& Evaluation::nodes() const {
    return s_->result.nodes;
}
std::string Evaluation::string() const {
    return s_->string(s_->result);
}
double Evaluation::number() const {
    return s_->number(s_->result);
}
bool Evaluation::boolean() const {
    return s_->boolean(s_->result);
}
std::string Evaluation::stringValue(const Node& n) const {
    return s_->stringValue(n);
}

const char* Evaluation::kindName(const Node& n) const {
    switch (s_->kind(n)) {
    case NK::Root:
        return "root";
    case NK::Element:
        return "element";
    case NK::Attribute:
        return "attribute";
    case NK::Text:
        return "text";
    case NK::Comment:
        return "comment";
    case NK::PI:
        return "processing instruction";
    case NK::Namespace:
        return "namespace";
    default:
        return "?";
    }
}

record::Item Evaluation::matchItem(const Node& n, bool& declared) const {
    State& s = *s_;
    declared = true;
    if (n.ns) {
        const NsEntry& e = s.namespacesOf(n.item)[n.ns - 1];
        if (e.decl == kNoItem) {
            declared = false;
            return {};
        }
        return s.item(e.decl);
    }
    if (n.item == s.root && s.virtualRoot) return s.item(s.recordRoot);
    Item it = s.item(n.item);
    if (s.kind(n) == NK::Text) {
        uint32_t e = s.textEnd(n.item);
        // HTML (task 129): a text node of several items (characters the parser joined from places
        // apart: foster parenting, a NUL it dropped, a CDATA section) is written as its first item
        if (s.isHtml && e > n.item + 1) {
            for (uint32_t i = n.item + 1; i < e; ++i) {
                Item a = s.item(i - 1), b = s.item(i);
                if (a.kind != Kind::Text || b.kind != Kind::Text ||
                    b.offset != a.offset + a.length ||
                    ((a.style ^ b.style) & record::style::kHtmlRaw)) {
                    e = n.item + 1;
                    break;
                }
            }
        }
        if (e > n.item + 1) {
            Item last = s.item(e - 1);
            it.kind = Kind::Text;
            it.length = last.offset + last.length - it.offset;
            it.style = static_cast<uint16_t>(it.style | record::style::kXmlMixed);
            it.flags = static_cast<uint8_t>(it.flags | record::kValueEscapes);
            for (uint32_t i = n.item; i < e; ++i) {
                if (!(s.item(i).style & record::style::kXmlSpace))
                    it.style &= ~record::style::kXmlSpace;
            }
        }
    }
    return it;
}

std::string Evaluation::pathOf(const Node& n) const {
    State& s = *s_;
    if (n.item == s.root && !n.ns) return "/";
    std::vector<std::string> parts;
    Node x = n;
    while (x.item != kNoItem && !(x.item == s.root && !x.ns)) {
        NK k = s.kind(x);
        Node p = s.parentOf(x);
        std::string part;
        auto nth = [&](auto same) {
            std::vector<Node> sib;
            s.children(p.item, sib);
            size_t idx = 0, total = 0;
            for (const Node& y : sib) {
                if (!same(y)) continue;
                ++total;
                if (y == x) idx = total;
            }
            return total > 1 ? "[" + std::to_string(idx) + "]" : std::string();
        };
        if (k == NK::Element) {
            std::string local = s.localName(x);
            const std::string& u = s.uri(x);
            std::string test;
            if (u == s.defaultNs) {
                test = local;
            } else {
                std::string prefix;
                for (auto& [pf, pu] : s.prefixes) {
                    if (pu == u && (prefix.empty() || pf < prefix)) prefix = pf;
                }
                test = prefix.empty() ? "*[local-name()='" + local + "']" : prefix + ":" + local;
            }
            part = test + nth([&](const Node& y) {
                       return s.kind(y) == NK::Element && s.localName(y) == local && s.uri(y) == u;
                   });
        } else if (k == NK::Attribute) {
            part = "@" + s.qname(x);
        } else if (k == NK::Text) {
            part = "text()" + nth([&](const Node& y) { return s.kind(y) == NK::Text; });
        } else if (k == NK::Comment) {
            part = "comment()" + nth([&](const Node& y) { return s.kind(y) == NK::Comment; });
        } else if (k == NK::PI) {
            std::string t = s.qname(x);
            part = "processing-instruction('" + t + "')" +
                   nth([&](const Node& y) { return s.kind(y) == NK::PI && s.qname(y) == t; });
        } else if (k == NK::Namespace) {
            part = "namespace::" +
                   (s.qname(x).empty() ? std::string("*[not(local-name())]") : s.qname(x));
        }
        parts.push_back(part);
        x = p;
    }
    std::string out;
    for (auto it = parts.rbegin(); it != parts.rend(); ++it) out += "/" + *it;
    return out;
}

std::string Evaluation::indexPath(const Node& n) const {
    State& s = *s_;
    if (n.item == s.root && !n.ns) return "/";
    std::vector<std::string> parts;
    Node x = n;
    while (x.item != kNoItem && !(x.item == s.root && !x.ns)) {
        NK k = s.kind(x);
        Node p = s.parentOf(x);
        if (k == NK::Attribute) {
            parts.push_back("@" + s.qname(x));
        } else if (k == NK::Namespace) {
            parts.push_back("#ns:" + s.qname(x));
        } else {
            std::vector<Node> sib;
            s.children(p.item, sib);
            auto f = std::find(sib.begin(), sib.end(), x);
            parts.push_back(std::to_string(f - sib.begin() + 1));
        }
        x = p;
    }
    std::string out;
    for (auto it = parts.rbegin(); it != parts.rend(); ++it) out += "/" + *it;
    return out;
}

std::unique_ptr<Evaluation> evaluate(std::shared_ptr<const Expr> e, const record::Reader& r,
                                     const EvalLimits& limits) {
    auto ev = std::make_unique<Evaluation>(std::move(e), r, limits);
    while (!ev->step(UINT64_MAX)) {
    }
    return ev;
}

} // namespace bineye::xpath
