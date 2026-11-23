// Regular expressions (task 132): regex.h says what's here.
#include "text/regex.h"

#include <re2/re2.h>

#include <algorithm>
#include <cstdio>

namespace bm::regex {
namespace {

// The 1-based character (code point) where byte `b` of s is
uint64_t charAt(std::string_view s, size_t b) {
    return codePointCount(s.substr(0, std::min(b, s.size()))) + 1;
}

// Backreferences and lookaround, which RE2 refuses: where the first one is (outside a character
// class and past escapes), or npos
struct Unsupported {
    size_t at = std::string::npos;
    size_t length = 0;
    bool lookaround = false;
};
Unsupported findUnsupported(std::string_view p) {
    bool cls = false;
    for (size_t i = 0; i < p.size(); ++i) {
        char c = p[i];
        if (c == '\\' && i + 1 < p.size()) {
            char e = p[i + 1];
            if (!cls && e >= '1' && e <= '9') {
                size_t j = i + 2;
                while (j < p.size() && p[j] >= '0' && p[j] <= '9') ++j;
                return {i, j - i, false};
            }
            if (!cls && e == 'k' && i + 2 < p.size() &&
                (p[i + 2] == '<' || p[i + 2] == '{' || p[i + 2] == '\'')) {
                size_t j = p.find_first_of(">}'", i + 3);
                return {i, (j == std::string::npos ? p.size() : j + 1) - i, false};
            }
            ++i;
            continue;
        }
        if (cls) {
            if (c == ']') cls = false;
            continue;
        }
        if (c == '[') {
            cls = true;
            // A ] right after [ or [^ is a literal
            if (i + 1 < p.size() && p[i + 1] == '^') ++i;
            if (i + 1 < p.size() && p[i + 1] == ']') ++i;
            continue;
        }
        if (c == '(' && p.substr(i, 3) == "(?=") return {i, 3, true};
        if (c == '(' && p.substr(i, 3) == "(?!") return {i, 3, true};
        if (c == '(' && p.substr(i, 4) == "(?<=") return {i, 4, true};
        if (c == '(' && p.substr(i, 4) == "(?<!") return {i, 4, true};
    }
    return {};
}

const char* nameOf(RE2::ErrorCode code) {
    switch (code) {
    case RE2::ErrorBadEscape:
        return "badEscape";
    case RE2::ErrorBadCharClass:
        return "badCharClass";
    case RE2::ErrorBadCharRange:
        return "badCharRange";
    case RE2::ErrorMissingBracket:
        return "missingBracket";
    case RE2::ErrorMissingParen:
        return "missingParen";
    case RE2::ErrorUnexpectedParen:
        return "unexpectedParen";
    case RE2::ErrorTrailingBackslash:
        return "trailingBackslash";
    case RE2::ErrorRepeatArgument:
        return "repeatArgument";
    case RE2::ErrorRepeatSize:
        return "repeatSize";
    case RE2::ErrorRepeatOp:
        return "repeatOp";
    case RE2::ErrorBadPerlOp:
        return "badPerlOp";
    case RE2::ErrorBadUTF8:
        return "badUtf8";
    case RE2::ErrorBadNamedCapture:
        return "badNamedCapture";
    case RE2::ErrorPatternTooLarge:
        return "patternTooLarge";
    default:
        return "regexInternal";
    }
}

} // namespace

std::vector<ErrorValue> RegexError::values() const {
    // Only what there is: an empty pattern has no character, a trailing backslash no fragment
    std::vector<ErrorValue> v;
    if (at) v.push_back({"at", std::to_string(at)});
    if (!fragment.empty()) v.push_back({"fragment", fragment});
    return v;
}

namespace {

// The parenthesis RE2 complains about: the first ) that closes no group, or the last ( that's
// never closed (RE2 names the pattern from there, not the parenthesis); npos when there's none
size_t badParen(std::string_view p, bool closing) {
    std::vector<size_t> open;
    bool cls = false;
    for (size_t i = 0; i < p.size(); ++i) {
        char c = p[i];
        if (c == '\\') {
            ++i;
            continue;
        }
        if (cls) {
            if (c == ']') cls = false;
            continue;
        }
        if (c == '[') {
            cls = true;
            if (i + 1 < p.size() && p[i + 1] == '^') ++i;
            if (i + 1 < p.size() && p[i + 1] == ']') ++i;
        } else if (c == '(') {
            open.push_back(i);
        } else if (c == ')') {
            if (open.empty()) {
                if (closing) return i;
            } else {
                open.pop_back();
            }
        }
    }
    return !closing && !open.empty() ? open.back() : std::string_view::npos;
}

} // namespace

Regex::Regex(const std::string& pattern, Flags flags) {
    if (pattern.empty()) throw RegexError{"patternEmpty", 0, ""};
    RE2::Options o;
    o.set_encoding(RE2::Options::EncodingUTF8);
    o.set_log_errors(false);
    o.set_case_sensitive(!flags.ignoreCase);
    o.set_dot_nl(flags.dotAll);
    // RE2's syntax (Perl's classes, \b, non-greedy repeats), never POSIX's
    o.set_posix_syntax(false);
    o.set_longest_match(false);
    std::string full = flags.multiLine ? "(?m)" + pattern : pattern;
    re_ = std::make_unique<RE2>(full, o);
    if (!re_->ok()) {
        Unsupported u = findUnsupported(pattern);
        if (u.at != std::string::npos) {
            throw RegexError{u.lookaround ? "lookaround" : "backreference", charAt(pattern, u.at),
                             pattern.substr(u.at, u.length)};
        }
        std::string arg = re_->error_arg();
        size_t b = arg.empty() ? std::string::npos : pattern.find(arg);
        RegexError e{nameOf(re_->error_code()), 0, arg};
        if (re_->error_code() == RE2::ErrorMissingParen ||
            re_->error_code() == RE2::ErrorUnexpectedParen) {
            size_t p = badParen(pattern, re_->error_code() == RE2::ErrorUnexpectedParen);
            if (p != std::string::npos) {
                e.at = charAt(pattern, p);
                e.fragment = pattern.substr(p, 1);
                throw e;
            }
        }
        if (re_->error_code() == RE2::ErrorTrailingBackslash) e.fragment.clear();
        if (b != std::string::npos) {
            e.at = charAt(pattern, b);
        } else if (re_->error_code() == RE2::ErrorTrailingBackslash) {
            e.at = codePointCount(pattern);
        }
        throw e;
    }
    groups_ = re_->NumberOfCapturingGroups();
    names_.assign(static_cast<size_t>(groups_) + 1, "");
    for (auto& [n, name] : re_->CapturingGroupNames()) {
        if (n >= 0 && n <= groups_) names_[static_cast<size_t>(n)] = name;
        named_[name] = n;
    }
}

Regex::~Regex() = default;

int Regex::groupNamed(const std::string& name) const {
    auto it = named_.find(name);
    return it == named_.end() ? -1 : it->second;
}

bool Matcher::next(std::vector<Span>& m) {
    if (done_) return false;
    size_t n = static_cast<size_t>(re_.groups()) + 1;
    sub_.assign(n, std::string_view());
    size_t from = pos_;
    if (lastEmpty_) {
        // Past the empty match: one character on
        if (from >= text_.size()) {
            done_ = true;
            return false;
        }
        size_t step = 1;
        auto b = static_cast<uint8_t>(text_[from]);
        if (b >= 0xF0)
            step = 4;
        else if (b >= 0xE0)
            step = 3;
        else if (b >= 0xC0)
            step = 2;
        while (step > 1 && (from + step > text_.size() ||
                            (static_cast<uint8_t>(text_[from + step - 1]) & 0xC0) != 0x80))
            --step;
        from += step;
    }
    if (from > text_.size() || !re_.re().Match(text_, from, text_.size(), RE2::UNANCHORED,
                                               sub_.data(), static_cast<int>(n))) {
        done_ = true;
        return false;
    }
    m.assign(n, Span{});
    for (size_t i = 0; i < n; ++i) {
        if (sub_[i].data() == nullptr) continue;
        m[i].begin = static_cast<size_t>(sub_[i].data() - text_.data());
        m[i].end = m[i].begin + sub_[i].size();
    }
    pos_ = m[0].end;
    lastEmpty_ = m[0].begin == m[0].end;
    return true;
}

Contiguous::Contiguous(const Value& v) : v_(v) {
    // Never a null view: RE2 gives a group that took no part as a null one
    view_ = std::string_view("", 0);
    ready_ = v.size() == 0;
    if (ready_) return;
    pin_ = v.span(0);
    if (pin_.start() == 0 && pin_.size() >= v.size()) {
        view_ = std::string_view(reinterpret_cast<const char*>(pin_.data()),
                                 static_cast<size_t>(v.size()));
        ready_ = true;
        return;
    }
    pin_ = SpanPin();
    // Not zeroed: every byte is read into it
    copy_.reset(new char[static_cast<size_t>(v.size())]);
}

bool Contiguous::fill(uint64_t bytes) {
    if (ready_) return true;
    uint64_t size = v_.size();
    uint64_t n = std::min<uint64_t>(std::max<uint64_t>(bytes, 1u << 20), size - filled_);
    filled_ +=
        v_.read(filled_, static_cast<size_t>(n), reinterpret_cast<uint8_t*>(copy_.get() + filled_));
    if (filled_ < size) return false;
    view_ = std::string_view(copy_.get(), static_cast<size_t>(size));
    ready_ = true;
    return true;
}

uint64_t codePointCount(std::string_view s) {
    uint64_t n = 0;
    for (char c : s)
        if ((static_cast<uint8_t>(c) & 0xC0) != 0x80) ++n;
    return n;
}

Template::Template(const std::string& text, const Regex& re) {
    std::string lit;
    auto flush = [&] {
        if (!lit.empty()) pieces_.push_back({std::move(lit), -1});
        lit.clear();
    };
    auto group = [&](int g) {
        flush();
        pieces_.push_back({"", g});
    };
    for (size_t i = 0; i < text.size(); ++i) {
        if (text[i] != '$') {
            lit.push_back(text[i]);
            continue;
        }
        uint64_t at = charAt(text, i);
        if (i + 1 >= text.size()) throw TemplateError{"replacementDollar", at, "$"};
        char c = text[i + 1];
        if (c == '$') {
            lit.push_back('$');
            ++i;
        } else if (c == '&') {
            group(0);
            ++i;
        } else if (c >= '0' && c <= '9') {
            // At most two digits: $12 is group 12 when there is one, else group 1 then "2"
            size_t j = i + 1;
            int g = c - '0';
            if (j + 1 < text.size() && text[j + 1] >= '0' && text[j + 1] <= '9' &&
                g * 10 + (text[j + 1] - '0') <= re.groups()) {
                g = g * 10 + (text[j + 1] - '0');
                ++j;
            }
            if (g > re.groups())
                throw TemplateError{"replacementGroup", at, text.substr(i, j + 1 - i)};
            group(g);
            i = j;
        } else if (c == '{') {
            size_t close = text.find('}', i + 2);
            if (close == std::string::npos)
                throw TemplateError{"replacementDollar", at, text.substr(i, 2)};
            std::string name = text.substr(i + 2, close - i - 2);
            int g = -1;
            if (!name.empty() && std::all_of(name.begin(), name.end(),
                                             [](char d) { return d >= '0' && d <= '9'; })) {
                g = name.size() <= 3 ? std::stoi(name) : -1;
                if (g > re.groups()) g = -1;
            } else {
                g = re.groupNamed(name);
            }
            if (g < 0) throw TemplateError{"replacementGroup", at, text.substr(i, close + 1 - i)};
            group(g);
            i = close;
        } else {
            // The $ and the whole character after it
            size_t j = i + 2;
            while (j < text.size() && (static_cast<uint8_t>(text[j]) & 0xC0) == 0x80) ++j;
            throw TemplateError{"replacementDollar", at, text.substr(i, j - i)};
        }
    }
    flush();
}

namespace {

// RFC 9485's grammar (its Figure 1), read and written again in RE2's syntax
class IRegexp {
public:
    explicit IRegexp(std::string_view s) : s_(s) {}

    bool translate(std::string& out) {
        regexp();
        if (ok_ && i_ != s_.size()) ok_ = false; // a ) with no ( before it
        out = std::move(out_);
        return ok_;
    }

private:
    bool end() const { return i_ >= s_.size(); }
    char peek() const { return s_[i_]; }

    void regexp() {
        branch();
        while (ok_ && !end() && peek() == '|') {
            out_ += '|';
            ++i_;
            branch();
        }
    }

    void branch() {
        while (ok_ && !end() && peek() != '|' && peek() != ')') piece();
    }

    void piece() {
        atom();
        if (!ok_ || end()) return;
        char c = peek();
        if (c == '*' || c == '+' || c == '?') {
            out_ += c;
            ++i_;
        } else if (c == '{') {
            quantifier();
        }
    }

    // "{" QuantExact [ "," [ QuantExact ] ] "}"
    void quantifier() {
        size_t b = i_++;
        auto digits = [&] {
            size_t d = i_;
            while (!end() && peek() >= '0' && peek() <= '9') ++i_;
            return i_ > d;
        };
        if (!digits()) return fail();
        if (!end() && peek() == ',') {
            ++i_;
            digits();
        }
        if (end() || peek() != '}') return fail();
        ++i_;
        out_.append(s_.substr(b, i_ - b));
    }

    void atom() {
        char c = peek();
        switch (c) {
        case '(':
            ++i_;
            out_ += "(?:";
            regexp();
            if (!ok_ || end() || peek() != ')') return fail();
            ++i_;
            out_ += ')';
            return;
        case '.':
            ++i_;
            out_ += "[^\\n\\r]";
            return;
        case '[':
            charClass();
            return;
        case '\\':
            escape(false);
            return;
        case '*':
        case '+':
        case '?':
        case '{':
        case '}':
        case ']':
        case ')':
        case '|':
            return fail();
        default:
            break;
        }
        uint32_t cp = 0;
        if (!character(cp)) return fail();
        // NormalChar. A ^ or $ is a character in XSD, but section 5's mapping leaves it as it is,
        // so in RE2 it's an anchor (redundant at the ends), as the JSONPath suite expects
        if (cp < 0x80)
            out_ += static_cast<char>(cp);
        else
            hex(cp);
    }

    // One code point (well-formed UTF-8, never a surrogate)
    bool character(uint32_t& cp) {
        size_t n = s_.size() - i_;
        auto b = static_cast<uint8_t>(s_[i_]);
        int len = b < 0x80 ? 1 : b >= 0xF0 ? 4 : b >= 0xE0 ? 3 : 2;
        if (static_cast<size_t>(len) > n) return false;
        uint32_t c = len == 1 ? b : b & (0x7F >> len);
        for (int k = 1; k < len; ++k) {
            auto x = static_cast<uint8_t>(s_[i_ + static_cast<size_t>(k)]);
            if ((x & 0xC0) != 0x80) return false;
            c = (c << 6) | (x & 0x3F);
        }
        static const uint32_t mins[] = {0, 0, 0x80, 0x800, 0x10000};
        if (c < mins[len] || c > 0x10FFFF || (c >= 0xD800 && c <= 0xDFFF)) return false;
        cp = c;
        i_ += static_cast<size_t>(len);
        return true;
    }

    void hex(uint32_t cp) {
        char buf[16];
        std::snprintf(buf, sizeof buf, "\\x{%X}", cp);
        out_ += buf;
    }

    // \p{X} or \P{X}: X one of RFC 9485's IsCategory names
    bool property(bool inClass, bool negated) {
        if (end() || peek() != '{') return false;
        size_t close = s_.find('}', i_);
        if (close == std::string_view::npos) return false;
        std::string name(s_.substr(i_ + 1, close - i_ - 1));
        static const char* names[] = {"L",  "Lu", "Ll", "Lt", "Lm", "Lo", "M",  "Mn", "Mc",
                                      "Me", "N",  "Nd", "Nl", "No", "P",  "Pc", "Pd", "Ps",
                                      "Pe", "Pi", "Pf", "Po", "Z",  "Zs", "Zl", "Zp", "S",
                                      "Sm", "Sc", "Sk", "So", "C",  "Cc", "Cf", "Co", "Cn"};
        bool known = false;
        for (const char* n : names) known = known || name == n;
        if (!known) return false;
        i_ = close + 1;
        if (name == "C" || name == "Cn") {
            // RE2's tables hold the assigned code points only: unassigned ones are what no other
            // category holds. Inside a class that can't be written, so it's refused there
            if (inClass) return false;
            std::string assigned = "\\p{L}\\p{M}\\p{N}\\p{P}\\p{S}\\p{Z}";
            if (name == "Cn") assigned += "\\p{Cc}\\p{Cf}\\p{Co}\\p{Cs}";
            out_ += negated ? "[" + assigned + "]" : "[^" + assigned + "]";
            return true;
        }
        out_ += negated ? "\\P{" : "\\p{";
        out_ += name;
        out_ += '}';
        return true;
    }

    // A backslash: SingleCharEsc, or \p{..} and \P{..}
    void escape(bool inClass) {
        ++i_;
        if (end()) return fail();
        char c = peek();
        if (c == 'p' || c == 'P') {
            ++i_;
            if (!property(inClass, c == 'P')) fail();
            return;
        }
        static const std::string_view single = "()*+-.?[\\]^{|}";
        ++i_;
        if (c == 'n') {
            out_ += "\\n";
        } else if (c == 'r') {
            out_ += "\\r";
        } else if (c == 't') {
            out_ += "\\t";
        } else if (single.find(c) != std::string_view::npos) {
            out_ += '\\';
            out_ += c;
        } else {
            fail(); // \d, \s, \w, \u and the others aren't I-Regexp
        }
    }

    // charClassExpr = "[" [ "^" ] ( "-" / CCE1 ) *CCE1 [ "-" ] "]"
    void charClass() {
        ++i_;
        out_ += '[';
        if (!end() && peek() == '^') {
            out_ += '^';
            ++i_;
        }
        size_t items = 0;
        if (!end() && peek() == '-') {
            out_ += "\\-";
            ++i_;
            ++items;
        }
        while (ok_ && !end() && peek() != ']') {
            // A - before the ] ends the class: a literal
            if (peek() == '-') {
                if (i_ + 1 < s_.size() && s_[i_ + 1] == ']' && items > 0) {
                    out_ += "\\-";
                    ++i_;
                    continue;
                }
                return fail();
            }
            if (peek() == '\\' && i_ + 1 < s_.size() && (s_[i_ + 1] == 'p' || s_[i_ + 1] == 'P')) {
                escape(true);
                ++items;
                continue;
            }
            uint32_t lo = 0;
            if (!classChar(lo)) return fail();
            hex(lo);
            if (!end() && peek() == '-' && i_ + 1 < s_.size() && s_[i_ + 1] != ']') {
                ++i_;
                uint32_t hi = 0;
                if (!classChar(hi) || hi < lo) return fail();
                out_ += '-';
                hex(hi);
            }
            ++items;
        }
        // [] and [^] (which the grammar would read as a class of ^) are refused
        if (!ok_ || end() || items == 0) return fail();
        ++i_;
        out_ += ']';
    }

    // CCchar: any character but - [ \ ], or a SingleCharEsc
    bool classChar(uint32_t& cp) {
        char c = peek();
        if (c == '\\') {
            ++i_;
            if (end()) return false;
            char e = peek();
            ++i_;
            static const std::string_view single = "()*+-.?[\\]^{|}";
            if (e == 'n')
                cp = '\n';
            else if (e == 'r')
                cp = '\r';
            else if (e == 't')
                cp = '\t';
            else if (single.find(e) != std::string_view::npos)
                cp = static_cast<uint8_t>(e);
            else
                return false;
            return true;
        }
        if (c == '-' || c == '[' || c == ']') return false;
        return character(cp);
    }

    void fail() { ok_ = false; }

    std::string_view s_;
    size_t i_ = 0;
    bool ok_ = true;
    std::string out_;
};

} // namespace

bool fromIRegexp(std::string_view pattern, bool whole, std::string& out) {
    std::string body;
    if (!IRegexp(pattern).translate(body)) return false;
    out = whole ? "\\A(?:" + body + ")\\z" : "(?:" + body + ")";
    return true;
}

void Template::expand(std::string_view text, const std::vector<Span>& m, std::string& out) const {
    for (const Piece& p : pieces_) {
        if (p.group < 0) {
            out += p.literal;
        } else if (static_cast<size_t>(p.group) < m.size() && m[p.group].matched()) {
            const Span& s = m[static_cast<size_t>(p.group)];
            out.append(text.substr(s.begin, s.end - s.begin));
        }
    }
}

} // namespace bm::regex
