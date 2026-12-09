// Regular expressions: regex.h says what's here.
#include "text/regex.h"

#include <re2/re2.h>

#include <algorithm>
#include <cstdio>

namespace bineye::regex {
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

Regex::Regex(const std::string& utf8Pattern, Flags flags) : bytes_(flags.bytes) {
    if (utf8Pattern.empty()) throw RegexError{"patternEmpty", 0, ""};
    RE2::Options o;
    o.set_encoding(flags.bytes ? RE2::Options::EncodingLatin1 : RE2::Options::EncodingUTF8);
    o.set_log_errors(false);
    // On bytes, Ignore case is done here, ASCII only (foldAsciiLetters): RE2 folds Latin-1 too
    o.set_case_sensitive(flags.bytes || !flags.ignoreCase);
    o.set_dot_nl(flags.dotAll);
    // RE2's syntax (Perl's classes, \b, non-greedy repeats), never POSIX's
    o.set_posix_syntax(false);
    o.set_longest_match(false);
    // On bytes: the pattern as the bytes its characters are (one byte a character, so a position
    // in it is a character's)
    std::string latin;
    if (flags.bytes) {
        size_t bad = 0;
        if (!toLatin1(utf8Pattern, latin, bad)) {
            std::string ch;
            std::string_view rest(utf8Pattern);
            // The character itself, for the message
            size_t b = 0;
            for (size_t i = 0; i < bad; ++i) {
                auto c = static_cast<uint8_t>(rest[b]);
                b += c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4;
            }
            auto c = static_cast<uint8_t>(rest[b]);
            size_t len = c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4;
            throw RegexError{"byteChar", bad + 1, std::string(rest.substr(b, len))};
        }
    }
    const std::string& pattern = flags.bytes ? latin : utf8Pattern;
    // A character's position in the pattern (1-based): on bytes, the byte's
    auto at = [&](size_t b) -> uint64_t { return flags.bytes ? b + 1 : charAt(pattern, b); };
    // A part of the pattern as text again (on bytes, each byte the character it stands for)
    auto shown = [&](std::string_view part) -> std::string {
        if (!flags.bytes) return std::string(part);
        std::string s;
        for (char ch : part) {
            auto u = static_cast<uint8_t>(ch);
            if (u < 0x80) {
                s.push_back(ch);
            } else {
                s.push_back(static_cast<char>(0xC0 | (u >> 6)));
                s.push_back(static_cast<char>(0x80 | (u & 0x3F)));
            }
        }
        return s;
    };
    std::string full = flags.multiLine ? "(?m)" + pattern : pattern;
    re_ = std::make_unique<RE2>(full, o);
    if (re_->ok() && flags.bytes && flags.ignoreCase) {
        // Read as it was typed (its errors at its own characters), then with its letters folded
        std::string folded = foldAsciiLetters(pattern);
        re_ = std::make_unique<RE2>(flags.multiLine ? "(?m)" + folded : folded, o);
        if (!re_->ok()) throw RegexError{"regexInternal", 0, re_->error()};
    }
    if (!re_->ok()) {
        Unsupported u = findUnsupported(pattern);
        if (u.at != std::string::npos) {
            throw RegexError{u.lookaround ? "lookaround" : "backreference", at(u.at),
                             shown(pattern.substr(u.at, u.length))};
        }
        std::string arg = re_->error_arg();
        size_t b = arg.empty() ? std::string::npos : pattern.find(arg);
        RegexError e{nameOf(re_->error_code()), 0, shown(arg)};
        if (re_->error_code() == RE2::ErrorMissingParen ||
            re_->error_code() == RE2::ErrorUnexpectedParen) {
            size_t p = badParen(pattern, re_->error_code() == RE2::ErrorUnexpectedParen);
            if (p != std::string::npos) {
                e.at = at(p);
                e.fragment = pattern.substr(p, 1);
                throw e;
            }
        }
        if (re_->error_code() == RE2::ErrorTrailingBackslash) e.fragment.clear();
        if (b != std::string::npos) {
            e.at = at(b);
        } else if (re_->error_code() == RE2::ErrorTrailingBackslash) {
            e.at = flags.bytes ? pattern.size() : codePointCount(pattern);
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
        // Past the empty match: one character on (a byte, on bytes)
        if (from >= text_.size()) {
            done_ = true;
            return false;
        }
        size_t step = 1;
        auto b = static_cast<uint8_t>(text_[from]);
        if (re_.bytes())
            step = 1;
        else if (b >= 0xF0)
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
    if (re.bytes()) {
        // On bytes, its characters are bytes as the pattern's are: none past U+00FF
        std::string bytes;
        size_t bad = 0;
        if (!toLatin1(text, bytes, bad)) {
            size_t b = 0;
            for (size_t k = 0; k < bad; ++k) {
                auto c = static_cast<uint8_t>(text[b]);
                b += c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4;
            }
            auto c = static_cast<uint8_t>(text[b]);
            size_t len = c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4;
            throw TemplateError{"replacementByte", bad + 1, text.substr(b, len)};
        }
    }
    std::string lit;
    auto flush = [&] {
        if (!lit.empty() && re.bytes()) {
            std::string bytes;
            size_t bad = 0;
            toLatin1(lit, bytes, bad); // checked above
            lit = std::move(bytes);
        }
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

bool toLatin1(std::string_view s, std::string& out, size_t& badChar) {
    out.clear();
    size_t chars = 0;
    for (size_t i = 0; i < s.size(); ++chars) {
        auto c = static_cast<uint8_t>(s[i]);
        uint32_t cp;
        size_t n;
        if (c < 0x80) {
            cp = c;
            n = 1;
        } else if ((c == 0xC2 || c == 0xC3) && i + 1 < s.size() &&
                   (static_cast<uint8_t>(s[i + 1]) & 0xC0) == 0x80) {
            cp = ((c & 0x1Fu) << 6) | (static_cast<uint8_t>(s[i + 1]) & 0x3Fu);
            n = 2;
        } else {
            // Past U+00FF (or not UTF-8: a parameter is, but say where anyway)
            badChar = chars;
            return false;
        }
        out.push_back(static_cast<char>(cp));
        i += n;
    }
    return true;
}

namespace {

bool isAsciiLetter(uint32_t c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
}

uint32_t otherCase(uint32_t c) {
    return c >= 'a' ? c - 32 : c + 32;
}

int hexDigit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

// A byte as an escape RE2 reads in a class or out of one
std::string escaped(uint32_t b) {
    // b is a byte; the mask tells gcc so (-Wformat-truncation)
    char buf[8];
    std::snprintf(buf, sizeof buf, "\\x%02X", static_cast<unsigned>(b & 0xFF));
    return buf;
}

// The value of a \x or octal escape at p[i] (p[i] is the backslash), and its length; -1 when it
// isn't one
long escapeValue(std::string_view p, size_t i, size_t& len) {
    if (i + 1 >= p.size()) return -1;
    char e = p[i + 1];
    if (e == 'x') {
        if (i + 2 < p.size() && p[i + 2] == '{') {
            size_t j = p.find('}', i + 3);
            if (j == std::string_view::npos) return -1;
            long v = 0;
            for (size_t k = i + 3; k < j; ++k) {
                int d = hexDigit(p[k]);
                if (d < 0) return -1;
                v = v * 16 + d;
            }
            len = j + 1 - i;
            return v;
        }
        if (i + 3 < p.size() && hexDigit(p[i + 2]) >= 0 && hexDigit(p[i + 3]) >= 0) {
            len = 4;
            return hexDigit(p[i + 2]) * 16 + hexDigit(p[i + 3]);
        }
        return -1;
    }
    if (e >= '0' && e <= '7') {
        // RE2's octal: \0 to \377 (\1 to \9 alone are backreferences, refused before this)
        size_t j = i + 1;
        long v = 0;
        while (j < p.size() && j < i + 4 && p[j] >= '0' && p[j] <= '7') v = v * 8 + (p[j++] - '0');
        len = j - i;
        return v;
    }
    return -1;
}

} // namespace

std::string foldAsciiLetters(std::string_view p) {
    std::string out;
    size_t i = 0;
    auto both = [&](uint32_t c) {
        out += '[';
        out += static_cast<char>(c);
        out += static_cast<char>(otherCase(c));
        out += ']';
    };
    while (i < p.size()) {
        char c = p[i];
        if (c == '\\' && i + 1 < p.size()) {
            char e = p[i + 1];
            if (e == 'Q') {
                // \Q...\E: each character a literal
                size_t end = p.find("\\E", i + 2);
                std::string_view lit =
                    p.substr(i + 2, (end == std::string_view::npos ? p.size() : end) - (i + 2));
                for (char l : lit) {
                    auto u = static_cast<uint8_t>(l);
                    if (isAsciiLetter(u))
                        both(u);
                    else
                        out += escaped(u);
                }
                i = end == std::string_view::npos ? p.size() : end + 2;
                continue;
            }
            size_t len = 0;
            long v = escapeValue(p, i, len);
            if (v >= 0 && isAsciiLetter(static_cast<uint32_t>(v))) {
                both(static_cast<uint32_t>(v));
                i += len;
                continue;
            }
            if (v >= 0) {
                out.append(p.substr(i, len));
                i += len;
                continue;
            }
            if ((e == 'p' || e == 'P') && i + 2 < p.size()) {
                // \pL or \p{Name}: as it is
                size_t end = p[i + 2] == '{' ? p.find('}', i + 3) : i + 2;
                if (end == std::string_view::npos) end = p.size() - 1;
                out.append(p.substr(i, end + 1 - i));
                i = end + 1;
                continue;
            }
            // \d, \w, \b, \n, an escaped punctuation: as it is
            out.append(p.substr(i, 2));
            i += 2;
            continue;
        }
        if (c == '(' && i + 1 < p.size() && p[i + 1] == '?') {
            // A group's head: (?:, (?i), (?P<name>, (?<name>: its letters are no characters
            size_t end = p.find_first_of(":)>", i + 2);
            if (end == std::string_view::npos) end = p.size() - 1;
            out.append(p.substr(i, end + 1 - i));
            i = end + 1;
            continue;
        }
        if (c == '[') {
            // A class: its items as they are, then the other case of its letters
            size_t j = i + 1;
            out += '[';
            if (j < p.size() && p[j] == '^') {
                out += '^';
                ++j;
            }
            std::vector<std::pair<uint32_t, uint32_t>> ranges;
            bool firstItem = true, lastDash = false;
            std::string extra;
            while (j < p.size() && (firstItem || p[j] != ']')) {
                firstItem = false;
                // [:name:] (RE2 takes it only when a :] follows somewhere: without one, the [ is
                // a character of the class, as below; taken for a name, it would end the class
                // early and RE2 would refuse what the fold made)
                size_t close = std::string_view::npos;
                if (p[j] == '[' && j + 1 < p.size() && p[j + 1] == ':') close = p.find(":]", j + 2);
                if (close != std::string_view::npos) {
                    size_t end = close;
                    std::string_view name = p.substr(j + 2, end - (j + 2));
                    if (name == "^upper" || name == "^lower") {
                        // RE2 folds the name, then negates it: no ASCII letter at all
                        out += "[:^alpha:]";
                    } else {
                        out.append(p.substr(j, end + 2 - j));
                        // The other case as a range of escapes, never a name: a [: before it
                        // with no :] of its own would join a name's [: into a bad class name
                        if (name == "upper") ranges.emplace_back('A', 'Z');
                        if (name == "lower") ranges.emplace_back('a', 'z');
                    }
                    lastDash = false;
                    j = end + 2;
                    continue;
                }
                // One end of an item: a character or an escape
                auto end = [&](size_t& k, long& val) {
                    if (p[k] == '\\' && k + 1 < p.size()) {
                        size_t len = 0;
                        long v = escapeValue(p, k, len);
                        if (v >= 0) {
                            val = v;
                            k += len;
                            return;
                        }
                        if ((p[k + 1] == 'p' || p[k + 1] == 'P') && k + 2 < p.size()) {
                            size_t e2 = p[k + 2] == '{' ? p.find('}', k + 3) : k + 2;
                            if (e2 == std::string_view::npos) e2 = p.size() - 1;
                            val = -1;
                            k = e2 + 1;
                            return;
                        }
                        char e = p[k + 1];
                        // \d, \w, \s and the like are classes; \n, \t, \] are characters
                        static const std::string classes = "dDwWsS";
                        val = classes.find(e) != std::string::npos ? -1
                              : e == 'n'                           ? '\n'
                              : e == 't'                           ? '\t'
                              : e == 'r'                           ? '\r'
                              : e == 'f'                           ? '\f'
                              : e == 'v'                           ? '\v'
                              : e == 'a'                           ? '\a'
                                                                   : static_cast<uint8_t>(e);
                        k += 2;
                        return;
                    }
                    val = static_cast<uint8_t>(p[k]);
                    ++k;
                };
                size_t k = j;
                long lo = -1, hi = -1;
                end(k, lo);
                hi = lo;
                if (lo >= 0 && k + 1 < p.size() && p[k] == '-' && p[k + 1] != ']') {
                    size_t k2 = k + 1;
                    long h = -1;
                    end(k2, h);
                    if (h >= 0) {
                        hi = h;
                        k = k2;
                    }
                }
                out.append(p.substr(j, k - j));
                if (lo >= 0)
                    ranges.emplace_back(static_cast<uint32_t>(lo), static_cast<uint32_t>(hi));
                // A lone - as typed, not a range's end and not \-, read from the item itself: the
                // text before it can't tell (\\- is a backslash, then a lone -)
                lastDash = k == j + 1 && p[j] == '-';
                j = k;
            }
            // The other case of the letters in each item, as ranges
            for (auto [lo, hi] : ranges) {
                for (auto [a, z] : {std::pair<uint32_t, uint32_t>{'A', 'Z'}, {'a', 'z'}}) {
                    uint32_t from = std::max(lo, a), to = std::min(hi, z);
                    if (from > to) continue;
                    // As escapes: nothing next to them reads as a range's end
                    extra += escaped(otherCase(from));
                    if (to > from) {
                        extra += '-';
                        extra += escaped(otherCase(to));
                    }
                }
            }
            // Before a last lone - (else it and the first added letter would be a range); after
            // anything else, a range ending in - included (before its - they'd widen the range)
            if (lastDash)
                out.insert(out.size() - 1, extra);
            else
                out += extra;
            if (j < p.size()) {
                out += ']';
                ++j;
            }
            i = j;
            continue;
        }
        auto u = static_cast<uint8_t>(c);
        if (isAsciiLetter(u))
            both(u);
        else
            out += c;
        ++i;
    }
    return out;
}

} // namespace bineye::regex
