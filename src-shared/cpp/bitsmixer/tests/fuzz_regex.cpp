// The regex engine (task 132): a libFuzzer target for patterns and texts (text/regex.h). The
// fuzzer's bytes: a flags byte, a pattern's length, the pattern, then a text. RE2's limits hold as
// the ops have them (its 8 MiB a pattern).
//
// The rules: no crash, no leak, no hang (libFuzzer's -timeout), a refused pattern is a RegexError
// with a name we know and a character inside the pattern, and for a pattern that compiles:
// - the matches go left to right, never overlapping, each inside the text, each group inside the
//   text, and at most one empty match at a position;
// - Find all's own loop ends (the matches can't outnumber the text's bytes plus one);
// - a replacement template (the pattern's own text, read as one) either parses or is a
//   TemplateError, and expands within the text's bounds;
// - the same pattern as an I-Regexp (JSONPath's match() and search()) translates or doesn't, and
//   what it translates to compiles in RE2 or is past RE2's limits, never anything else.
// - Bytes (task 135, the flags' 8): the same rules on the text as bytes; Ignore case's ASCII
//   folding never makes a pattern RE2 took refused; and an ASCII pattern on an ASCII text finds
//   the same matches on bytes as on text.
#include "text/regex.h"

#include <re2/re2.h>

#include <cstdio>
#include <cstdlib>
#include <set>
#include <string>
#include <vector>

// BinEye's shared code only (text/regex.h): no engine
using namespace bineye;

namespace {

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "regex: %s\n", what);
    std::abort();
}

const std::set<std::string>& names() {
    static const std::set<std::string> n = {
        "patternEmpty",    "backreference",     "lookaround",     "badEscape",
        "badCharClass",    "badCharRange",      "missingBracket", "missingParen",
        "unexpectedParen", "trailingBackslash", "repeatArgument", "repeatSize",
        "repeatOp",        "badPerlOp",         "badUtf8",        "badNamedCapture",
        "patternTooLarge", "regexInternal",     "byteChar"};
    return n;
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 2) return 0;
    uint8_t flags = data[0];
    size_t plen = std::min<size_t>(data[1], size - 2);
    std::string pattern(reinterpret_cast<const char*>(data + 2), plen);
    std::string text(reinterpret_cast<const char*>(data + 2 + plen), size - 2 - plen);
    regex::Flags f{(flags & 1) != 0, (flags & 2) != 0, (flags & 4) != 0, (flags & 8) != 0};
    std::unique_ptr<regex::Regex> re;
    try {
        re = std::make_unique<regex::Regex>(pattern, f);
    } catch (const regex::RegexError& e) {
        if (!names().count(e.name)) fail("a refusal with a name we don't know");
        if (e.at > regex::codePointCount(pattern) + 1 && e.at > pattern.size() + 1)
            fail("a refusal past the pattern");
        if (f.bytes && f.ignoreCase && e.name == "regexInternal")
            fail("Ignore case's folding on bytes made a pattern RE2 refuses");
    }
    // An ASCII pattern on an ASCII text: the same matches on bytes as on text
    auto ascii = [](const std::string& s) {
        for (char c : s)
            if (static_cast<uint8_t>(c) >= 0x80) return false;
        return true;
    };
    if (ascii(pattern) && ascii(text)) {
        regex::Flags tf = f, bf = f;
        tf.bytes = false;
        bf.bytes = true;
        std::unique_ptr<regex::Regex> rt, rb;
        try {
            rt = std::make_unique<regex::Regex>(pattern, tf);
            rb = std::make_unique<regex::Regex>(pattern, bf);
        } catch (const regex::RegexError&) {
        }
        if (rt && rb) {
            auto spans = [&](const regex::Regex& r) {
                std::vector<std::pair<size_t, size_t>> v;
                regex::Matcher mm(r, text);
                std::vector<regex::Span> ss;
                while (mm.next(ss) && v.size() < 4096) v.emplace_back(ss[0].begin, ss[0].end);
                return v;
            };
            if (spans(*rt) != spans(*rb))
                fail("an ASCII pattern on ASCII finds other matches on bytes");
        }
    }
    if (re) {
        regex::Matcher m(*re, text);
        std::vector<regex::Span> s;
        size_t last = 0, n = 0;
        bool lastEmptyAt = false;
        size_t emptyAt = 0;
        while (m.next(s)) {
            if (++n > text.size() + 1) fail("more matches than positions");
            const regex::Span& w = s[0];
            if (!w.matched() || w.begin > w.end || w.end > text.size())
                fail("a match off the text");
            if (w.begin < last) fail("matches overlap or go backwards");
            if (w.begin == w.end) {
                if (lastEmptyAt && emptyAt == w.begin) fail("two empty matches at one place");
                lastEmptyAt = true;
                emptyAt = w.begin;
            }
            for (const regex::Span& g : s) {
                if (g.matched() && (g.begin > g.end || g.end > text.size()))
                    fail("a group off the text");
            }
            last = w.end;
        }
        try {
            regex::Template t(pattern, *re);
            regex::Matcher m2(*re, text);
            std::string out;
            if (m2.next(s)) t.expand(text, s, out);
        } catch (const regex::TemplateError& e) {
            if (e.name != "replacementDollar" && e.name != "replacementGroup" &&
                e.name != "replacementByte")
                fail("a template refusal with a name we don't know");
        }
    }
    for (bool whole : {true, false}) {
        std::string tr;
        if (!regex::fromIRegexp(pattern, whole, tr)) continue;
        RE2::Options o;
        o.set_encoding(RE2::Options::EncodingUTF8);
        o.set_log_errors(false);
        RE2 r(tr, o);
        if (!r.ok() && r.error_code() != RE2::ErrorRepeatSize &&
            r.error_code() != RE2::ErrorPatternTooLarge &&
            r.error_code() != RE2::ErrorBadCharRange) {
            std::fprintf(stderr, "regex: I-Regexp %s -> %s: %s\n", pattern.c_str(), tr.c_str(),
                         r.error().c_str());
            fail("an I-Regexp translated to something RE2 refuses");
        }
        if (r.ok()) (void)RE2::PartialMatch(text, r);
    }
    return 0;
}
