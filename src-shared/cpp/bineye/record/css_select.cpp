#include "css_select.h"

#include "html_text.h"

#include <algorithm>
#include <cctype>
#include <cstring>
#include <unordered_map>

namespace bineye::css {

namespace {

using record::Item;
using record::Kind;

constexpr uint32_t kNo = UINT32_MAX;
constexpr int kMaxNesting = 32;

// ---- the selector's form ------------------------------------------------------------------------

enum class Comb : uint8_t { None, Descendant, Child, Next, Subsequent };
enum class AttrOp : uint8_t { Exists, Equals, Includes, Dash, Prefix, Suffix, Substring };
enum class Pseudo : uint8_t {
    Root,
    Empty,
    FirstChild,
    LastChild,
    OnlyChild,
    NthChild,
    NthLastChild,
    FirstOfType,
    LastOfType,
    OnlyOfType,
    NthOfType,
    NthLastOfType,
    Not,
    Is,
    Where,
    Has,
    Scope,
    Lang,
    Link,
    Always,
    Never,
};

struct Complex;

struct Simple {
    enum class K : uint8_t { Type, Universal, Id, Class, Attr, Pseudo } kind = K::Universal;
    std::string name;  // a type's, an attribute's, an id, a class, :lang()'s range
    std::string value; // an attribute selector's
    AttrOp op = AttrOp::Exists;
    char flag = 0; // 'i', 's' or 0
    Pseudo pseudo = Pseudo::Root;
    int64_t a = 0, b = 0;      // An+B
    std::vector<Complex> list; // :not(), :is(), :where(), :has(), :nth-child(... of S)
};

struct Compound {
    std::vector<Simple> parts;
    Comb comb = Comb::None; // how it joins the compound before it (to its left)
    bool scope = false;     // a :has() argument's anchor: the element :has() is tested on
};

// Compounds left to right; compounds[0].comb is None (or, in :has(), its leading combinator on a
// scope anchor)
struct Complex {
    std::vector<Compound> compounds;
};

bool isWs(char c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f';
}
bool nameStart(unsigned char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c >= 0x80;
}
bool nameChar(unsigned char c) {
    return nameStart(c) || (c >= '0' && c <= '9') || c == '-';
}
bool hexDigit(char c) {
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}
std::string lower(std::string_view s) {
    std::string o(s);
    for (char& c : o) {
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + 0x20);
    }
    return o;
}
bool ieq(std::string_view a, std::string_view b) {
    if (a.size() != b.size()) return false;
    for (size_t i = 0; i < a.size(); ++i) {
        char x = a[i], y = b[i];
        if (x >= 'A' && x <= 'Z') x = static_cast<char>(x + 0x20);
        if (y >= 'A' && y <= 'Z') y = static_cast<char>(y + 0x20);
        if (x != y) return false;
    }
    return true;
}

// The pseudo-classes that depend on a browser's state (or its rendering, its history, the
// user): refused with that reason
const char* const kStatePseudos[] = {
    "active",
    "any-link",
    "autofill",
    "blank",
    "buffering",
    "checked",
    "closed",
    "current",
    "default",
    "defined",
    "dir",
    "disabled",
    "enabled",
    "focus",
    "focus-visible",
    "focus-within",
    "fullscreen",
    "future",
    "has-slotted",
    "host",
    "host-context",
    "hover",
    "in-range",
    "indeterminate",
    "invalid",
    "link",
    "local-link",
    "modal",
    "muted",
    "open",
    "optional",
    "out-of-range",
    "past",
    "paused",
    "picture-in-picture",
    "placeholder-shown",
    "playing",
    "popover-open",
    "read-only",
    "read-write",
    "required",
    "seeking",
    "stalled",
    "state",
    "target",
    "target-within",
    "user-invalid",
    "user-valid",
    "valid",
    "visited",
    "volume-locked",
    "xr-overlay",
};
// Pseudo-elements written with one colon for CSS 2's sake
const char* const kLegacyPseudoElements[] = {"before", "after", "first-line", "first-letter"};
// The others. One that isn't known makes its whole list invalid
const char* const kPseudoElements[] = {
    "backdrop",  "cue",           "file-selector-button", "grammar-error", "highlight",
    "marker",    "part",          "placeholder",          "selection",     "slotted",
    "cue-region", "spelling-error", "target-text",
};

// ---- the parser ---------------------------------------------------------------------------------

class Parser {
public:
    explicit Parser(std::string_view s, bool still) : s_(s), still_(still) {}

    std::vector<Complex> list(bool relative, int depth) {
        if (depth > kMaxNesting) fail("cssTooDeep", i_, {{"limit", std::to_string(kMaxNesting)}});
        std::vector<Complex> out;
        for (;;) {
            skipWs();
            out.push_back(complex(relative, depth));
            skipWs();
            if (i_ < s_.size() && s_[i_] == ',') {
                ++i_;
                skipWs();
                if (i_ >= s_.size() || s_[i_] == ')') expected("a selector after `,`");
                continue;
            }
            return out;
        }
    }

    void end() {
        skipWs();
        if (i_ < s_.size())
            expected(s_[i_] == ')' ? "no `)` here: it closes nothing"
                                   : "a combinator, `,` or the end");
    }

    [[noreturn]] void fail(const std::string& name, size_t at,
                           std::vector<std::pair<std::string, std::string>> v = {}) const {
        throw CssError{name, at, std::move(v)};
    }

private:
    [[noreturn]] void expected(const std::string& what) const {
        fail("cssExpected", i_, {{"expected", what}, {"found", found()}});
    }
    std::string found() const {
        if (i_ >= s_.size()) return "the end";
        unsigned char c = static_cast<unsigned char>(s_[i_]);
        if (c == ' ') return "a space";
        if (c >= 0x21 && c <= 0x7E) return std::string("`") + static_cast<char>(c) + "`";
        size_t n = c < 0x80 ? 1 : c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : 2;
        return "`" + std::string(s_.substr(i_, n)) + "`";
    }
    void skipWs() {
        for (;;) {
            while (i_ < s_.size() && isWs(s_[i_])) ++i_;
            if (i_ + 1 < s_.size() && s_[i_] == '/' && s_[i_ + 1] == '*') {
                size_t e = s_.find("*/", i_ + 2);
                if (e == std::string_view::npos) fail("cssUnclosedComment", i_);
                i_ = e + 2;
                continue;
            }
            return;
        }
    }
    bool peekWs() const { return i_ < s_.size() && (isWs(s_[i_]) || s_.substr(i_, 2) == "/*"); }

    // An escape at s_[i_] == '\\' (CSS Syntax 4.3.7): its code point appended
    void escape(std::string& out) {
        ++i_;
        if (i_ >= s_.size()) {
            out += "\xEF\xBF\xBD";
            return;
        }
        if (hexDigit(s_[i_])) {
            uint32_t v = 0;
            size_t n = 0;
            while (i_ < s_.size() && n < 6 && hexDigit(s_[i_])) {
                char c = s_[i_];
                v = v * 16 + static_cast<uint32_t>(c <= '9' ? c - '0' : (c | 0x20) - 'a' + 10);
                ++i_;
                ++n;
            }
            if (i_ < s_.size() && isWs(s_[i_])) {
                if (s_[i_] == '\r' && i_ + 1 < s_.size() && s_[i_ + 1] == '\n') ++i_;
                ++i_;
            }
            if (v == 0 || (v >= 0xD800 && v <= 0xDFFF) || v > 0x10FFFF) v = 0xFFFD;
            html::appendUtf8(out, v);
            return;
        }
        if (s_[i_] == '\n' || s_[i_] == '\r' || s_[i_] == '\f') fail("cssBadEscape", i_ - 1);
        size_t n = 1;
        unsigned char c = static_cast<unsigned char>(s_[i_]);
        if (c >= 0x80) n = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : 2;
        n = std::min(n, s_.size() - i_); // a sequence cut short by the end
        out.append(s_.substr(i_, n));
        i_ += n;
    }
    bool identStarts(size_t k) const {
        if (k >= s_.size()) return false;
        unsigned char c = static_cast<unsigned char>(s_[k]);
        if (nameStart(c) || c == '\\') return true;
        if (c == '-') {
            if (k + 1 >= s_.size()) return false;
            unsigned char d = static_cast<unsigned char>(s_[k + 1]);
            return nameStart(d) || d == '-' || d == '\\';
        }
        return false;
    }
    std::string ident(const char* what) {
        if (!identStarts(i_)) expected(what);
        std::string out;
        while (i_ < s_.size()) {
            unsigned char c = static_cast<unsigned char>(s_[i_]);
            if (c == '\\') {
                escape(out);
            } else if (nameChar(c)) {
                out += static_cast<char>(c);
                ++i_;
            } else {
                break;
            }
        }
        return out;
    }
    // A hash's name may start with a digit (#1 is no id selector in CSS: its name must be an ident)
    std::string string() {
        char q = s_[i_];
        size_t start = i_;
        ++i_;
        std::string out;
        while (i_ < s_.size() && s_[i_] != q) {
            if (s_[i_] == '\\') {
                if (i_ + 1 < s_.size() && (s_[i_ + 1] == '\n' || s_[i_ + 1] == '\f')) {
                    i_ += 2;
                    continue;
                }
                escape(out);
                continue;
            }
            if (s_[i_] == '\n') fail("cssUnclosedString", start);
            out += s_[i_++];
        }
        if (i_ >= s_.size()) fail("cssUnclosedString", start);
        ++i_;
        return out;
    }

    Complex complex(bool relative, int depth) {
        Complex c;
        Comb lead = Comb::None;
        if (relative) {
            // :has()'s relative selector: a combinator may lead (descendant when none)
            lead = combinator();
            if (lead == Comb::None) lead = Comb::Descendant;
            Compound anchor;
            anchor.scope = true;
            c.compounds.push_back(std::move(anchor));
        } else if (i_ < s_.size() && (s_[i_] == '>' || s_[i_] == '+' || s_[i_] == '~')) {
            expected("a selector (a combinator can't start one)");
        }
        Compound first = compound(depth);
        first.comb = relative ? lead : Comb::None;
        c.compounds.push_back(std::move(first));
        for (;;) {
            size_t before = i_;
            bool ws = peekWs();
            skipWs();
            if (i_ >= s_.size() || s_[i_] == ',' || s_[i_] == ')') {
                i_ = before;
                return c;
            }
            Comb k = combinator();
            if (k == Comb::None) {
                if (!ws) {
                    i_ = before;
                    return c;
                }
                k = Comb::Descendant;
            }
            skipWs();
            Compound next = compound(depth);
            next.comb = k;
            c.compounds.push_back(std::move(next));
        }
    }

    Comb combinator() {
        if (i_ >= s_.size()) return Comb::None;
        char c = s_[i_];
        Comb k = c == '>'   ? Comb::Child
                 : c == '+' ? Comb::Next
                 : c == '~' ? Comb::Subsequent
                            : Comb::None;
        if (k != Comb::None) {
            ++i_;
            skipWs();
        }
        return k;
    }

    Compound compound(int depth) {
        Compound cp;
        size_t start = i_;
        // A type or universal selector first, with a namespace prefix refused
        if (i_ < s_.size() && (identStarts(i_) || s_[i_] == '*' || s_[i_] == '|')) {
            Simple t;
            size_t at = i_;
            if (s_[i_] == '*') {
                ++i_;
                t.kind = Simple::K::Universal;
            } else if (s_[i_] != '|') {
                t.kind = Simple::K::Type;
                t.name = ident("a name");
            }
            if (i_ < s_.size() && s_[i_] == '|' && (i_ + 1 >= s_.size() || s_[i_ + 1] != '=')) {
                fail("cssNamespace", at);
            }
            cp.parts.push_back(std::move(t));
        }
        for (;;) {
            if (i_ >= s_.size()) break;
            char c = s_[i_];
            if (c == '#') {
                size_t at = i_;
                ++i_;
                Simple s;
                s.kind = Simple::K::Id;
                if (i_ >= s_.size() ||
                    !(nameChar(static_cast<unsigned char>(s_[i_])) || s_[i_] == '\\'))
                    expected("an id's name after `#`");
                if (!identStarts(i_)) {
                    i_ = at + 1;
                    fail("cssExpected", i_,
                         {{"expected", "an id's name (a letter, `_`, `-` or an escape first)"},
                          {"found", found()}});
                }
                s.name = ident("an id's name");
                cp.parts.push_back(std::move(s));
            } else if (c == '.') {
                ++i_;
                Simple s;
                s.kind = Simple::K::Class;
                s.name = ident("a class name after `.`");
                cp.parts.push_back(std::move(s));
            } else if (c == '[') {
                cp.parts.push_back(attribute());
            } else if (c == ':') {
                cp.parts.push_back(pseudo(depth));
            } else {
                break;
            }
        }
        if (cp.parts.empty()) {
            i_ = start;
            expected("a selector (a name, `*`, `#id`, `.class`, `[attribute]` or `:pseudo-class`)");
        }
        return cp;
    }

    Simple attribute() {
        ++i_; // [
        skipWs();
        Simple s;
        s.kind = Simple::K::Attr;
        size_t at = i_;
        if (i_ < s_.size() &&
            (s_[i_] == '|' || (s_[i_] == '*' && i_ + 1 < s_.size() && s_[i_ + 1] == '|')))
            fail("cssNamespace", at);
        s.name = ident("an attribute's name");
        if (i_ < s_.size() && s_[i_] == '|' && (i_ + 1 >= s_.size() || s_[i_ + 1] != '='))
            fail("cssNamespace", at);
        skipWs();
        if (i_ < s_.size() && s_[i_] == ']') {
            ++i_;
            return s;
        }
        if (i_ >= s_.size()) expected("`]` or an operator (=, ~=, |=, ^=, $=, *=)");
        char c = s_[i_];
        if (c == '=') {
            s.op = AttrOp::Equals;
            ++i_;
        } else if ((c == '~' || c == '|' || c == '^' || c == '$' || c == '*') &&
                   i_ + 1 < s_.size() && s_[i_ + 1] == '=') {
            s.op = c == '~'   ? AttrOp::Includes
                   : c == '|' ? AttrOp::Dash
                   : c == '^' ? AttrOp::Prefix
                   : c == '$' ? AttrOp::Suffix
                              : AttrOp::Substring;
            i_ += 2;
        } else {
            expected("`]` or an operator (=, ~=, |=, ^=, $=, *=)");
        }
        skipWs();
        if (i_ < s_.size() && (s_[i_] == '"' || s_[i_] == '\'')) {
            s.value = string();
        } else if (identStarts(i_)) {
            s.value = ident("a value");
        } else {
            expected("a value: a name, or a string in quotes");
        }
        skipWs();
        if (i_ < s_.size() && (s_[i_] == 'i' || s_[i_] == 'I' || s_[i_] == 's' || s_[i_] == 'S') &&
            (i_ + 1 >= s_.size() || !nameChar(static_cast<unsigned char>(s_[i_ + 1])))) {
            s.flag = static_cast<char>(s_[i_] | 0x20);
            ++i_;
            skipWs();
        }
        if (i_ >= s_.size() || s_[i_] != ']') expected("`]` (or the flag i or s)");
        ++i_;
        return s;
    }

    // An+B (CSS Syntax 6), at i_; with `of S` for :nth-child and :nth-last-child
    void nth(Simple& s) {
        skipWs();
        size_t at = i_;
        auto bad = [&] { fail("cssBadNth", at); };
        std::string word;
        size_t k = i_;
        while (k < s_.size() &&
               (std::isalnum(static_cast<unsigned char>(s_[k])) || s_[k] == '+' || s_[k] == '-'))
            ++k;
        word = lower(s_.substr(i_, k - i_));
        if (word == "odd") {
            s.a = 2;
            s.b = 1;
            i_ = k;
            return;
        }
        if (word == "even") {
            s.a = 2;
            s.b = 0;
            i_ = k;
            return;
        }
        // [+-]? digits? n ...  or [+-]? digits
        int sign = 1;
        if (i_ < s_.size() && (s_[i_] == '+' || s_[i_] == '-')) {
            sign = s_[i_] == '-' ? -1 : 1;
            ++i_;
        }
        size_t d0 = i_;
        int64_t num = 0;
        while (i_ < s_.size() && std::isdigit(static_cast<unsigned char>(s_[i_]))) {
            num = std::min<int64_t>(num * 10 + (s_[i_] - '0'), 1LL << 40);
            ++i_;
        }
        bool digits = i_ > d0;
        if (i_ < s_.size() && (s_[i_] == 'n' || s_[i_] == 'N')) {
            ++i_;
            s.a = sign * (digits ? num : 1);
            skipWs();
            if (i_ < s_.size() && (s_[i_] == '+' || s_[i_] == '-')) {
                int bs = s_[i_] == '-' ? -1 : 1;
                ++i_;
                skipWs();
                size_t b0 = i_;
                int64_t bn = 0;
                while (i_ < s_.size() && std::isdigit(static_cast<unsigned char>(s_[i_]))) {
                    bn = std::min<int64_t>(bn * 10 + (s_[i_] - '0'), 1LL << 40);
                    ++i_;
                }
                if (i_ == b0) bad();
                s.b = bs * bn;
            }
            return;
        }
        if (!digits) bad();
        s.a = 0;
        s.b = sign * num;
    }

    // What a pseudo-class or a pseudo-element matches where nothing moves, past its arguments
    Simple still(Pseudo p) {
        Simple s;
        s.kind = Simple::K::Pseudo;
        s.pseudo = p;
        if (i_ >= s_.size() || s_[i_] != '(') return s;
        int open = 0;
        do {
            if (i_ >= s_.size()) expected("`)`");
            if (s_[i_] == '"' || s_[i_] == '\'') {
                string();
                continue;
            }
            open += s_[i_] == '(' ? 1 : s_[i_] == ')' ? -1 : 0;
            ++i_;
        } while (open);
        return s;
    }

    Simple pseudo(int depth) {
        size_t at = i_;
        ++i_; // :
        if (i_ < s_.size() && s_[i_] == ':') {
            ++i_;
            std::string n = identStarts(i_) ? ident("a name") : std::string();
            if (still_) {
                const std::string known = lower(n);
                const auto is = [&](const char* e) { return known == e; };
                if (std::ranges::any_of(kLegacyPseudoElements, is) ||
                    std::ranges::any_of(kPseudoElements, is) || known.starts_with("-webkit-"))
                    return still(Pseudo::Never);
            }
            fail("cssPseudoElement", at, {{"name", "::" + n}});
        }
        std::string n = lower(ident("a pseudo-class's name after `:`"));
        for (const char* e : kLegacyPseudoElements) {
            if (n == e && still_) return still(Pseudo::Never);
            if (n == e) fail("cssPseudoElement", at, {{"name", ":" + n}});
        }
        bool fn = i_ < s_.size() && s_[i_] == '(';
        Simple s;
        s.kind = Simple::K::Pseudo;
        static const std::unordered_map<std::string, Pseudo> plain = {
            {"root", Pseudo::Root},
            {"empty", Pseudo::Empty},
            {"first-child", Pseudo::FirstChild},
            {"last-child", Pseudo::LastChild},
            {"only-child", Pseudo::OnlyChild},
            {"first-of-type", Pseudo::FirstOfType},
            {"last-of-type", Pseudo::LastOfType},
            {"only-of-type", Pseudo::OnlyOfType},
            {"scope", Pseudo::Scope},
        };
        static const std::unordered_map<std::string, Pseudo> fns = {
            {"nth-child", Pseudo::NthChild},
            {"nth-last-child", Pseudo::NthLastChild},
            {"nth-of-type", Pseudo::NthOfType},
            {"nth-last-of-type", Pseudo::NthLastOfType},
            {"not", Pseudo::Not},
            {"is", Pseudo::Is},
            {"where", Pseudo::Where},
            {"has", Pseudo::Has},
            {"lang", Pseudo::Lang},
            {"matches", Pseudo::Is},
        };
        if (!fn) {
            auto f = plain.find(n);
            if (f != plain.end()) {
                s.pseudo = f->second;
                return s;
            }
        } else {
            auto f = fns.find(n);
            if (f != fns.end()) {
                s.pseudo = f->second;
                ++i_; // (
                switch (s.pseudo) {
                case Pseudo::NthChild:
                case Pseudo::NthLastChild:
                case Pseudo::NthOfType:
                case Pseudo::NthLastOfType: {
                    nth(s);
                    skipWs();
                    bool ofAllowed =
                        s.pseudo == Pseudo::NthChild || s.pseudo == Pseudo::NthLastChild;
                    if (ofAllowed && i_ + 2 <= s_.size() && ieq(s_.substr(i_, 2), "of") &&
                        (i_ + 2 >= s_.size() || isWs(s_[i_ + 2]))) {
                        i_ += 2;
                        skipWs();
                        s.list = list(false, depth + 1);
                    }
                    break;
                }
                case Pseudo::Lang: {
                    skipWs();
                    if (i_ < s_.size() && (s_[i_] == '"' || s_[i_] == '\'')) {
                        s.name = string();
                    } else {
                        s.name = ident("a language (en, \"fr-CA\")");
                    }
                    break;
                }
                case Pseudo::Has:
                    s.list = list(true, depth + 1);
                    break;
                default:
                    s.list = list(false, depth + 1);
                    break;
                }
                skipWs();
                if (i_ >= s_.size() || s_[i_] != ')') expected("`)` to close :" + n + "(");
                ++i_;
                return s;
            }
        }
        for (const char* st : kStatePseudos) {
            // `:dir()` depends on the text, not on a state
            if (n == st && still_ && n != "dir")
                return still(n == "link" || n == "any-link"          ? Pseudo::Link
                             : n == "defined" || n == "read-only" ? Pseudo::Always
                                                                     : Pseudo::Never);
            if (n == st) fail("cssStatePseudo", at, {{"name", ":" + n}});
        }
        fail("cssUnknownPseudo", at, {{"name", ":" + n + (fn ? "()" : "")}});
    }

    std::string_view s_;
    bool still_;
    size_t i_ = 0;
};

// HTML's attributes whose values match ignoring ASCII case on HTML elements (the HTML Standard's
// "case-sensitivity of selectors")
bool caseInsensitiveValue(std::string_view n) {
    static const char* const names[] = {
        "accept",     "accept-charset", "align",     "alink",    "axis",     "bgcolor", "charset",
        "checked",    "clear",          "codetype",  "color",    "compact",  "declare", "defer",
        "dir",        "direction",      "disabled",  "enctype",  "face",     "frame",   "hreflang",
        "http-equiv", "lang",           "language",  "link",     "media",    "method",  "multiple",
        "nohref",     "noresize",       "noshade",   "nowrap",   "readonly", "rel",     "rev",
        "rules",      "scope",          "scrolling", "selected", "shape",    "target",  "text",
        "type",       "valign",         "valuetype", "vlink",
    };
    for (const char* x : names) {
        if (n == x) return true;
    }
    return false;
}

} // namespace

struct SelectorList {
    std::vector<Complex> list;
};

std::shared_ptr<const SelectorList> parse(std::string_view text, bool still) {
    Parser p(text, still);
    auto out = std::make_shared<SelectorList>();
    out->list = p.list(false, 0);
    p.end();
    return out;
}

bool isXPath(std::string_view t) {
    size_t i = 0;
    while (i < t.size() && isWs(t[i])) ++i;
    if (i >= t.size()) return true; // empty: the root, `/`
    if (t[i] == '/' || t[i] == '(') return true;
    // A function call: a name, then `(` (CSS has none: a pseudo-class's starts with `:`)
    size_t k = i;
    while (k < t.size() &&
           (std::isalnum(static_cast<unsigned char>(t[k])) || t[k] == '-' || t[k] == '_'))
        ++k;
    if (k == i) return false;
    while (k < t.size() && isWs(t[k])) ++k;
    return k < t.size() && t[k] == '(';
}

// ---- the evaluation -----------------------------------------------------------------------------

struct El {
    uint32_t item = 0;
    uint32_t parent = kNo, prev = kNo, next = kNo, first = kNo, last = kNo;
    uint32_t end = 0; // the index after its last descendant
    // Its place among its parent's elements and among those of its type, 1-based, and how many
    // there are: :nth-child and the -of-type ones without walking the siblings each time
    uint32_t pos = 1, count = 1, typePos = 1, typeCount = 1;
    uint8_t ns = 0;
    std::string name;
};

struct Evaluation::State {
    std::shared_ptr<const SelectorList> sel;
    const record::Reader& r;
    EvalLimits lim;
    bool quirks = false, markup = false; // HTML's rules, not XML's
    std::vector<El> els;
    std::vector<uint32_t> items, matches;
    std::vector<uint8_t> seen;
    // Building the model: a stack of (item, its element's index, next child)
    struct Frame {
        uint32_t item;
        uint32_t el;
        uint32_t k;
    };
    std::vector<Frame> stack;
    bool built = false, finished = false;
    uint32_t placed = 0; // the elements whose children have their places
    uint32_t next = 0;   // the next element to test
    uint64_t steps = 0;
    // On an XML record, what has() said of each element: 0 when it wasn't asked. The selectors
    // are a style sheet's, and stay
    std::unordered_map<const std::vector<Complex>*, std::vector<uint8_t>> asked;
    size_t held = 0;

    State(std::shared_ptr<const SelectorList> s, const record::Reader& rd, const EvalLimits& l)
        : sel(std::move(s)), r(rd), lim(l) {
        markup = r.trailer().format == record::kFormatHtml;
        quirks = markup && (r.trailer().flags & record::kTrailerQuirks) != 0;
        seen.assign(r.itemCount(), 0);
        uint32_t root = static_cast<uint32_t>(r.trailer().root);
        stack.push_back({root, kNo, 0});
        Item rt = r.rawItem(root);
        if (rt.kind == Kind::Element) {
            stack.clear();
            addElement(root, kNo);
        }
    }

    void tick(uint64_t n = 1) {
        steps += n;
        if (steps > lim.maxSteps) throw CssError{"cssTooMany", 0, {}};
        if (lim.check && (steps & 4095) < n) lim.check(lim.checkArg);
    }

    uint32_t addElement(uint32_t item, uint32_t parent) {
        Item it = r.rawItem(item);
        El e;
        e.item = item;
        e.parent = parent;
        e.ns = record::style::htmlNs(it.style);
        e.name = r.key(it);
        if (!markup) e.name.erase(0, e.name.find(':') + 1);
        auto idx = static_cast<uint32_t>(els.size());
        if (parent != kNo) {
            El& p = els[parent];
            if (p.last != kNo) {
                els[p.last].next = idx;
                e.prev = p.last;
            } else {
                p.first = idx;
            }
            p.last = idx;
        }
        els.push_back(std::move(e));
        items.push_back(item);
        if (els.size() > (64u << 20)) throw CssError{"cssTooMany", 0, {}};
        stack.push_back({item, idx, it.attrs});
        return idx;
    }

    bool build(uint64_t n) {
        while (!stack.empty()) {
            if (n-- == 0) return false;
            tick();
            Frame& f = stack.back();
            Item it = r.rawItem(f.item);
            if (!it.container() || f.k >= it.count) {
                if (f.el != kNo) els[f.el].end = static_cast<uint32_t>(els.size());
                stack.pop_back();
                continue;
            }
            uint32_t c = it.first + f.k++;
            uint32_t parentEl = f.el;
            if (c < seen.size()) {
                if (seen[c]) continue; // an item under two of a query's matches
                seen[c] = 1;
            }
            Item ci = r.rawItem(c);
            if (ci.kind == Kind::Element) {
                addElement(c, parentEl);
            } else if (ci.container()) {
                stack.push_back({c, kNo, 0});
            }
        }
        // The places among the siblings, a parent's children at a time
        std::unordered_map<std::string, uint32_t> types;
        while (placed < els.size()) {
            if (n-- == 0) return false;
            uint32_t p = placed++;
            if (els[p].first == kNo) continue;
            types.clear();
            uint32_t k = 0;
            for (uint32_t c = els[p].first; c != kNo; c = els[c].next) {
                tick();
                els[c].pos = ++k;
                els[c].typePos = ++types[static_cast<char>('0' + els[c].ns) + els[c].name];
            }
            for (uint32_t c = els[p].first; c != kNo; c = els[c].next) {
                els[c].count = k;
                els[c].typeCount = types[static_cast<char>('0' + els[c].ns) + els[c].name];
            }
        }
        built = true;
        return true;
    }

    // ---- matching ---------------------------------------------------------------------------
    bool html(uint32_t e) const { return markup && els[e].ns == html::kNsHtml; }

    // The attribute `name` in no namespace (an HTML element's matched ignoring case)
    bool attr(uint32_t e, const std::string& name, std::string& value) {
        Item it = r.rawItem(els[e].item);
        std::string want = html(e) ? lower(name) : name;
        for (uint32_t k = 0; k < it.attrs; ++k) {
            Item a = r.rawItem(uint64_t{it.first} + k);
            if (!markup) tick(1 + a.length / 64);
            if (record::style::htmlNs(a.style) != html::kNsNone) continue;
            std::string n = r.key(a);
            if ((html(e) ? lower(n) : n) == want) {
                value = r.text(a);
                return true;
            }
        }
        return false;
    }

    bool textual(uint32_t e) {
        Item it = r.rawItem(els[e].item);
        for (uint32_t k = it.attrs; k < it.count; ++k) {
            if (!markup) tick();
            Item c = r.rawItem(uint64_t{it.first} + k);
            if ((c.kind == Kind::Text || c.kind == Kind::CData) && c.length) return true;
            if (c.kind == Kind::Element) return true;
        }
        return false;
    }

    static bool nthMatches(int64_t a, int64_t b, int64_t index) {
        // index = a*n + b for some n >= 0
        if (a == 0) return index == b;
        int64_t d = index - b;
        if (d % a != 0) return false;
        return d / a >= 0;
    }

    bool matchSimple(const Simple& s, uint32_t e, uint32_t scope) {
        switch (s.kind) {
        case Simple::K::Universal:
            return true;
        case Simple::K::Type:
            return html(e) ? lower(s.name) == els[e].name : s.name == els[e].name;
        case Simple::K::Id: {
            std::string v;
            if (!attr(e, "id", v)) return false;
            return quirks ? ieq(v, s.name) : v == s.name;
        }
        case Simple::K::Class: {
            std::string v;
            if (!attr(e, "class", v)) return false;
            size_t i = 0;
            while (i < v.size()) {
                while (i < v.size() && isWs(v[i])) ++i;
                size_t j = i;
                while (j < v.size() && !isWs(v[j])) ++j;
                if (j > i) {
                    std::string_view c(v.data() + i, j - i);
                    if (quirks ? ieq(c, s.name) : c == s.name) return true;
                }
                i = j;
            }
            return false;
        }
        case Simple::K::Attr: {
            std::string v;
            if (!attr(e, s.name, v)) return false;
            if (s.op == AttrOp::Exists) return true;
            bool ci =
                s.flag == 'i' || (s.flag != 's' && html(e) && caseInsensitiveValue(lower(s.name)));
            std::string val = ci ? lower(v) : v;
            std::string want = ci ? lower(s.value) : s.value;
            switch (s.op) {
            case AttrOp::Equals:
                return val == want;
            case AttrOp::Includes: {
                if (want.empty()) return false;
                for (char c : want) {
                    if (isWs(c)) return false;
                }
                size_t i = 0;
                while (i < val.size()) {
                    while (i < val.size() && isWs(val[i])) ++i;
                    size_t j = i;
                    while (j < val.size() && !isWs(val[j])) ++j;
                    if (j > i && val.compare(i, j - i, want) == 0 && j - i == want.size())
                        return true;
                    i = j;
                }
                return false;
            }
            case AttrOp::Dash:
                return val == want ||
                       (val.size() > want.size() && val.compare(0, want.size(), want) == 0 &&
                        val[want.size()] == '-');
            case AttrOp::Prefix:
                return !want.empty() && val.compare(0, want.size(), want) == 0 &&
                       val.size() >= want.size();
            case AttrOp::Suffix:
                return !want.empty() && val.size() >= want.size() &&
                       val.compare(val.size() - want.size(), want.size(), want) == 0;
            case AttrOp::Substring:
                return !want.empty() && val.find(want) != std::string::npos;
            default:
                return false;
            }
        }
        case Simple::K::Pseudo:
            return matchPseudo(s, e, scope);
        }
        return false;
    }

    bool matchPseudo(const Simple& s, uint32_t e, uint32_t scope) {
        const El& x = els[e];
        switch (s.pseudo) {
        case Pseudo::Root:
        case Pseudo::Scope:
            return x.parent == kNo;
        case Pseudo::Empty:
            return !textual(e);
        case Pseudo::FirstChild:
            return x.prev == kNo;
        case Pseudo::LastChild:
            return x.next == kNo;
        case Pseudo::OnlyChild:
            return x.prev == kNo && x.next == kNo;
        case Pseudo::FirstOfType:
            return x.typePos == 1;
        case Pseudo::LastOfType:
            return x.typePos == x.typeCount;
        case Pseudo::OnlyOfType:
            return x.typeCount == 1;
        case Pseudo::NthChild:
        case Pseudo::NthLastChild: {
            bool last = s.pseudo == Pseudo::NthLastChild;
            if (s.list.empty()) {
                return nthMatches(s.a, s.b, last ? int64_t{x.count} - x.pos + 1 : x.pos);
            }
            // `of S`: the siblings S matches, counted
            if (!anyOf(s.list, e, scope)) return false;
            int64_t index = 1;
            for (uint32_t p = last ? x.next : x.prev; p != kNo;
                 p = last ? els[p].next : els[p].prev) {
                tick();
                if (anyOf(s.list, p, scope)) ++index;
            }
            return nthMatches(s.a, s.b, index);
        }
        case Pseudo::NthOfType:
        case Pseudo::NthLastOfType: {
            bool last = s.pseudo == Pseudo::NthLastOfType;
            return nthMatches(s.a, s.b, last ? int64_t{x.typeCount} - x.typePos + 1 : x.typePos);
        }
        case Pseudo::Not:
            return !anyOf(s.list, e, scope);
        case Pseudo::Is:
        case Pseudo::Where:
            return anyOf(s.list, e, scope);
        case Pseudo::Has:
            return markup ? has(s.list, e) : hasOnce(s.list, e);
        case Pseudo::Link: {
            if (x.name != "a") return false;
            const Item it = r.rawItem(x.item);
            for (uint32_t k = 0; k < it.attrs; ++k) {
                const std::string n = r.key(r.rawItem(uint64_t{it.first} + k));
                if (n == "href" || n.ends_with(":href")) return true;
            }
            return false;
        }
        case Pseudo::Always:
            return true;
        case Pseudo::Never:
            return false;
        case Pseudo::Lang: {
            // The element's language: its own lang (or xml:lang), else its ancestors'
            for (uint32_t a = e; a != kNo; a = els[a].parent) {
                tick();
                std::string v;
                Item it = r.rawItem(els[a].item);
                bool found = false;
                for (uint32_t k = 0; k < it.attrs && !found; ++k) {
                    Item at = r.rawItem(uint64_t{it.first} + k);
                    std::string n = r.key(at);
                    uint8_t ns = record::style::htmlNs(at.style);
                    if ((ns == html::kNsNone && lower(n) == "lang") ||
                        (ns == html::kNsXml && n == "xml:lang")) {
                        v = r.text(at);
                        found = true;
                    }
                }
                if (!found) continue;
                std::string want = lower(s.name);
                std::string have = lower(v);
                return have == want ||
                       (have.size() > want.size() && have.compare(0, want.size(), want) == 0 &&
                        have[want.size()] == '-') ||
                       want == "*";
            }
            return false;
        }
        }
        return false;
    }

    bool anyOf(const std::vector<Complex>& list, uint32_t e, uint32_t scope) {
        for (const Complex& c : list) {
            if (matchComplex(c, static_cast<int>(c.compounds.size()) - 1, e, scope)) return true;
        }
        return false;
    }

    bool matchCompound(const Compound& cp, uint32_t e, uint32_t scope) {
        tick();
        if (cp.scope) return e == scope;
        for (const Simple& s : cp.parts) {
            if (!matchSimple(s, e, scope)) return false;
        }
        return true;
    }

    // Compounds [0, k] of c, with compound k matching e
    bool matchComplex(const Complex& c, int k, uint32_t e, uint32_t scope) {
        if (!matchCompound(c.compounds[k], e, scope)) return false;
        if (k == 0) return true;
        switch (c.compounds[k].comb) {
        case Comb::Child:
            return els[e].parent != kNo && matchComplex(c, k - 1, els[e].parent, scope);
        case Comb::Descendant:
            for (uint32_t a = els[e].parent; a != kNo; a = els[a].parent) {
                if (matchComplex(c, k - 1, a, scope)) return true;
            }
            return false;
        case Comb::Next:
            return els[e].prev != kNo && matchComplex(c, k - 1, els[e].prev, scope);
        case Comb::Subsequent:
            for (uint32_t p = els[e].prev; p != kNo; p = els[p].prev) {
                if (matchComplex(c, k - 1, p, scope)) return true;
            }
            return false;
        default:
            return false;
        }
    }

    // Asked again for each element inside e, by a selector that goes on from it
    bool hasOnce(const std::vector<Complex>& list, uint32_t e) {
        constexpr size_t kMostHeld = 32u << 20;
        auto f = asked.find(&list);
        if (f == asked.end()) {
            if (els.size() > kMostHeld - held) return has(list, e);
            held += els.size();
            f = asked.emplace(&list, std::vector<uint8_t>(els.size())).first;
        }
        uint8_t& known = f->second[e];
        if (!known) known = has(list, e) ? 2 : 1;
        return known == 2;
    }

    // :has(): an element after e (its descendants, then its following siblings' trees) that the
    // relative selector reaches from e
    bool has(const std::vector<Complex>& list, uint32_t e) {
        uint32_t limit =
            els[e].parent != kNo ? els[els[e].parent].end : static_cast<uint32_t>(els.size());
        bool sibling = false;
        for (const Complex& c : list) {
            for (const Compound& cp : c.compounds) {
                sibling = sibling || cp.comb == Comb::Next || cp.comb == Comb::Subsequent;
            }
        }
        uint32_t stop = sibling ? limit : els[e].end;
        for (uint32_t k = e + 1; k < stop; ++k) {
            for (const Complex& c : list) {
                if (matchComplex(c, static_cast<int>(c.compounds.size()) - 1, k, e)) return true;
            }
        }
        return false;
    }

    bool run(uint64_t n) {
        while (next < els.size()) {
            if (n-- == 0) return false;
            uint32_t e = next++;
            if (anyOf(sel->list, e, kNo)) {
                matches.push_back(els[e].item);
                if (matches.size() > lim.maxMatches) throw CssError{"cssMaxResults", 0, {}};
            }
        }
        finished = true;
        return true;
    }
};

Evaluation::Evaluation(std::shared_ptr<const SelectorList> s, const record::Reader& r,
                       const EvalLimits& limits)
    : s_(std::make_unique<State>(std::move(s), r, limits)) {}

Evaluation::~Evaluation() = default;

bool Evaluation::step(uint64_t steps) {
    State& s = *s_;
    if (!s.built) {
        uint64_t before = s.steps;
        if (!s.build(steps)) return false;
        uint64_t used = s.steps - before;
        steps = used >= steps ? 1 : steps - used;
    }
    return s.finished || s.run(steps);
}

bool Evaluation::done() const {
    return s_->finished;
}
uint64_t Evaluation::steps() const {
    return s_->steps;
}
const std::vector<uint32_t>& Evaluation::matches() const {
    return s_->matches;
}
const std::vector<uint32_t>& Evaluation::elements() const {
    return s_->items;
}

namespace {
uint32_t specificity(const std::vector<Simple>& parts);
uint32_t specificity(const Complex& c) {
    uint32_t sum = 0;
    for (const Compound& cp : c.compounds) sum += specificity(cp.parts);
    return sum;
}
uint32_t specificity(const std::vector<Simple>& parts) {
    constexpr uint32_t kType = 1, kClass = 1 << 10, kId = 1 << 20;
    uint32_t sum = 0;
    for (const Simple& s : parts) {
        if (s.kind == Simple::K::Type) sum += kType;
        if (s.kind == Simple::K::Class || s.kind == Simple::K::Attr) sum += kClass;
        if (s.kind == Simple::K::Id) sum += kId;
        if (s.kind != Simple::K::Pseudo || s.pseudo == Pseudo::Where) continue;
        uint32_t most = 0;
        for (const Complex& c : s.list) most = std::max(most, specificity(c));
        const bool own =
            s.pseudo != Pseudo::Not && s.pseudo != Pseudo::Is && s.pseudo != Pseudo::Has;
        sum += most + (own ? kClass : 0);
    }
    return sum;
}
} // namespace

std::vector<Weight> weigh(const SelectorList& s) {
    std::vector<Weight> out;
    for (const Complex& c : s.list) {
        Weight w;
        w.specificity = specificity(c);
        w.compounds = c.compounds.size();
        for (const Simple& p : c.compounds.back().parts) {
            const char kind = p.kind == Simple::K::Id      ? '#'
                              : p.kind == Simple::K::Class ? '.'
                              : p.kind == Simple::K::Type  ? 'e'
                                                           : '\0';
            // The rarest: '#' < '.' < 'e'
            if (!kind || (w.kind && w.kind <= kind)) continue;
            w.kind = kind;
            w.name = p.name;
        }
        out.push_back(std::move(w));
    }
    return out;
}

Matcher::Matcher(const record::Reader& r, const EvalLimits& limits)
    : s_(std::make_unique<Evaluation::State>(nullptr, r, limits)) {}
Matcher::~Matcher() = default;

bool Matcher::step(uint64_t steps) {
    return s_->built || s_->build(steps);
}

uint64_t Matcher::steps() const {
    return s_->steps;
}
void Matcher::allow(uint64_t steps) {
    s_->lim.maxSteps = s_->steps + steps;
}

bool Matcher::matches(const SelectorList& s, size_t which, uint32_t element) {
    const Complex& c = s.list[which];
    return s_->matchComplex(c, static_cast<int>(c.compounds.size()) - 1, element, kNo);
}

std::unique_ptr<Evaluation> evaluate(std::shared_ptr<const SelectorList> s, const record::Reader& r,
                                     const EvalLimits& limits) {
    auto e = std::make_unique<Evaluation>(std::move(s), r, limits);
    while (!e->step(UINT64_MAX)) {
    }
    return e;
}

} // namespace bineye::css
