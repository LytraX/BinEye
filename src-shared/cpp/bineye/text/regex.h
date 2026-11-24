#pragma once
// Regular expressions for the regex ops and JSONPath (task 132; ENGINE.md, "Regex (RE2)"): RE2,
// whose matching is linear in the text's length whatever the pattern, so a pattern can't run
// forever. The price: no backreferences and no lookaround, which RE2 refuses.
//
// - The syntax is RE2's, UTF-8 throughout (a text is UTF-8 inside). Flags: Ignore case,
//   Multi-line (^ and $ at each line, (?m)), Dot matches newline (dot_nl).
// - A pattern RE2 refuses is a RegexError: our name for RE2's reason, the character it points at
//   (1-based, in code points) and the part of the pattern RE2 names. Backreferences and lookaround
//   get their own names (RE2 calls them a bad escape or bad syntax).
// - The limits: RE2's memory per pattern (its default 8 MiB: the program and its DFA's cache); a
//   pattern whose program is past it is refused (patternTooLarge).
// - Bytes (task 135): RE2's Latin-1 mode, each byte one character. The pattern's characters are
//   bytes: U+0000 to U+00FF is that byte (\xNN, or the character), anything past it is refused
//   (byteChar). . is any byte but \n (any with Dot matches newline); \d, \w, \s and \b are
//   ASCII, as always. Ignore case is ASCII only, as Python's re on bytes: the pattern's ASCII
//   letters are given both cases here, and RE2's own folding (which would fold Latin-1's letters
//   too) stays off. After an empty match the next search starts one byte on.
// - Matches go left to right, never overlapping. After an empty match the next search starts one
//   character later, and an empty match right after a non-empty one counts, as JavaScript's and
//   Python's do (x* in "abxd": "", "", "x", "", "").
#include "core/chunk_sink.h"
#include "core/value.h"

#include <map>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace re2 {
class RE2;
}

namespace bineye::regex {

struct Flags {
    bool ignoreCase = false;
    bool multiLine = false;
    bool dotAll = false;
    bool bytes = false; // the text is bytes: RE2's Latin-1 mode (task 135)
};

struct RegexError {
    // patternEmpty, backreference, lookaround, badEscape, badCharClass, badCharRange,
    // missingBracket, missingParen, unexpectedParen, trailingBackslash, repeatArgument,
    // repeatSize, repeatOp, badPerlOp, badUtf8, badNamedCapture, patternTooLarge, byteChar,
    // regexInternal
    std::string name;
    uint64_t at = 0;      // the character, 1-based in code points (0: none)
    std::string fragment; // the part of the pattern RE2 names
    // The error's values for an op's message ({{at}}, {{fragment}})
    std::vector<ErrorValue> values() const;
};

class Regex {
public:
    // Throws RegexError
    Regex(const std::string& pattern, Flags flags);
    ~Regex();
    Regex(const Regex&) = delete;
    Regex& operator=(const Regex&) = delete;

    const re2::RE2& re() const { return *re_; }
    // It runs on bytes (Flags::bytes)
    bool bytes() const { return bytes_; }
    // Capture groups, not counting the whole match
    int groups() const { return groups_; }
    // A named group's number, or -1
    int groupNamed(const std::string& name) const;
    // Each group's name ("" for an unnamed one), by number (index 0 is the whole match)
    const std::vector<std::string>& names() const { return names_; }

private:
    std::unique_ptr<re2::RE2> re_;
    bool bytes_ = false;
    int groups_ = 0;
    std::vector<std::string> names_;
    std::map<std::string, int> named_;
};

// One match: the whole match (0) and the groups, as offsets into the text; a group that took no
// part has begin = npos
struct Span {
    static constexpr size_t npos = static_cast<size_t>(-1);
    size_t begin = npos, end = npos;
    bool matched() const { return begin != npos; }
};

// The matches of a regex in a text, left to right
class Matcher {
public:
    Matcher(const Regex& re, std::string_view text) : re_(re), text_(text) {}
    // The next match, from where the last one ended; false when there's none
    bool next(std::vector<Span>& m);
    // Where the next search starts (the last match's end)
    size_t position() const { return pos_; }

private:
    const Regex& re_;
    std::string_view text_;
    size_t pos_ = 0;
    bool lastEmpty_ = false, done_ = false;
    std::vector<std::string_view> sub_;
};

// A value's bytes in one piece: the value's own run when it's one, else a copy, made in steps
// (fill) so a slice never copies a large value whole
class Contiguous {
public:
    explicit Contiguous(const Value& v);
    // Copies about `bytes` more (UINT64_MAX: all of it); true once the view is the whole value
    bool fill(uint64_t bytes);
    // The whole value, once fill() said so
    std::string_view view() const { return view_; }

private:
    const Value& v_;
    SpanPin pin_;
    std::unique_ptr<char[]> copy_;
    uint64_t filled_ = 0;
    bool ready_ = false;
    std::string_view view_;
};

// The length of a UTF-8 text in code points (a byte that isn't UTF-8 counts as one)
uint64_t codePointCount(std::string_view s);

// A text whose characters are all U+0000 to U+00FF as those bytes (the bytes view of a pattern or
// a replacement); false, with the 0-based index of the first one past U+00FF, when there's one
bool toLatin1(std::string_view utf8, std::string& out, size_t& badChar);

// The ASCII letters of a Latin-1 pattern given both cases (Ignore case on bytes): a literal `a`
// becomes [aA], a class gains the other case of its letters and ranges; escapes, classes like \d,
// \pL and [:alpha:], group names and inline flags are left as they are
std::string foldAsciiLetters(std::string_view pattern);

// A replacement template (Replace by regex): $1 .. $99 and ${1}, ${name} for a group, $0 or $& for
// the whole match, $$ for a dollar; anything else after a $ is refused. Parsed once
struct TemplateError {
    std::string name; // replacementDollar, replacementGroup
    uint64_t at = 0;  // 1-based, in code points
    std::string fragment;
};
class Template {
public:
    // Throws TemplateError. On bytes (the regex's), the text's characters are bytes as the
    // pattern's are: U+0000 to U+00FF that byte, anything past it refused (replacementByte)
    Template(const std::string& text, const Regex& re);
    // The replacement for one match
    void expand(std::string_view text, const std::vector<Span>& m, std::string& out) const;

private:
    struct Piece {
        std::string literal;
        int group = -1;
    };
    std::vector<Piece> pieces_;
};

// I-Regexp (RFC 9485) for JSONPath's match() and search() (RFC 9535 2.4.6, 2.4.7): checks the
// pattern against RFC 9485's grammar and gives it in RE2's syntax, as its section 5.4 maps it: an
// unescaped dot outside a class is [^\n\r], a ^ or $ is left as it is (an anchor in RE2, as
// the JSONPath suite expects, though XSD reads it as a character), and the whole is wrapped in
// \A(?:…)\z for match(), (?:…) for search(). \p{Cn} and \p{C} (which RE2's tables don't hold as
// unassigned) are the complement of the assigned categories. False when the pattern isn't an
// I-Regexp (the function is then false, RFC 9535 2.4.6).
bool fromIRegexp(std::string_view pattern, bool whole, std::string& out);

} // namespace bineye::regex
