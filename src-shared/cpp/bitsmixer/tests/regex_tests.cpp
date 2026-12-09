// The regex engine's own tests (text/regex.h):
// - the templates (src-shared/regex/templates.json, the page's menu): every template compiled with
//   its flags, its match texts' spans (marked « » by hand) found exactly, in order and no others,
//   and nothing found in its noMatch texts. scripts/bitsmixer/regex-oracle.py checks the same
//   texts with Python's re;
// - I-Regexp (RFC 9485): its grammar's edges and its section 5's mapping, RFC 9485's examples (its
//   Table 1) and RFC 9535's (2.4.6, 2.4.7), each as match() and search();
// - the replacement templates' parsing, and the empty matches' rule.
// - bytes: every template but a text-only one finds the same byte spans on its texts'
//   UTF-8 bytes as on the texts; Ignore case's ASCII folding (foldAsciiLetters) on its own.
// Each template is a report line (op "regex-template"), compared between native and WebAssembly.
#include "check.h"
#include "text/regex.h"

#include <nlohmann/json.hpp>
#include <re2/re2.h>

#include <fstream>
#include <sstream>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

// A text with « » marks: the text without them, and the marked spans in code points
std::string unmark(const std::string& s, std::vector<std::pair<uint64_t, uint64_t>>& spans) {
    static const std::string open = "\xC2\xAB", close = "\xC2\xBB";
    std::string out;
    uint64_t chars = 0, at = 0;
    for (size_t i = 0; i < s.size();) {
        if (s.compare(i, 2, open) == 0) {
            at = chars;
            i += 2;
        } else if (s.compare(i, 2, close) == 0) {
            spans.emplace_back(at, chars);
            i += 2;
        } else {
            if ((static_cast<uint8_t>(s[i]) & 0xC0) != 0x80) ++chars;
            out.push_back(s[i++]);
        }
    }
    return out;
}

std::vector<std::pair<uint64_t, uint64_t>> spansOf(const regex::Regex& re, const std::string& t) {
    std::vector<std::pair<uint64_t, uint64_t>> got;
    regex::Matcher m(re, t);
    std::vector<regex::Span> s;
    while (m.next(s)) {
        uint64_t b = regex::codePointCount(std::string_view(t).substr(0, s[0].begin));
        got.emplace_back(b, b + regex::codePointCount(
                                    std::string_view(t).substr(s[0].begin, s[0].end - s[0].begin)));
    }
    return got;
}

// The matches as byte offsets
std::vector<std::pair<uint64_t, uint64_t>> byteSpansOf(const regex::Regex& re,
                                                       const std::string& t) {
    std::vector<std::pair<uint64_t, uint64_t>> got;
    regex::Matcher m(re, t);
    std::vector<regex::Span> s;
    while (m.next(s)) got.emplace_back(s[0].begin, s[0].end);
    return got;
}

std::string show(const std::vector<std::pair<uint64_t, uint64_t>>& v) {
    std::string s = "[";
    for (auto& [a, b] : v) s += "(" + std::to_string(a) + "," + std::to_string(b) + ")";
    return s + "]";
}

// match() or search() of an I-Regexp on a string, as JSONPath runs them
int iregexp(const std::string& pattern, bool whole, const std::string& text) {
    std::string re2;
    if (!regex::fromIRegexp(pattern, whole, re2)) return -1;
    RE2::Options o;
    o.set_encoding(RE2::Options::EncodingUTF8);
    o.set_log_errors(false);
    RE2 re(re2, o);
    if (!re.ok()) return -2;
    return RE2::PartialMatch(text, re) ? 1 : 0;
}

} // namespace

void runRegexTests(Tally& t, const std::string& opsDir, std::ofstream* report) {
    // ---- the templates
    // ---------------------------------------------------------------------------
    std::string path = opsDir + "/../regex/templates.json";
    std::ifstream f(path, std::ios::binary);
    if (t.check(f.good(), "regex: the templates are there (" + path + ")")) {
        std::stringstream ss;
        ss << f.rdbuf();
        json doc = json::parse(ss.str());
        int templates = 0, texts = 0, failed = 0;
        for (const json& tp : doc["templates"]) {
            ++templates;
            std::string id = tp["id"];
            regex::Flags fl;
            fl.ignoreCase = tp["flags"].value("ignoreCase", false);
            fl.multiLine = tp["flags"].value("multiLine", false);
            fl.dotAll = tp["flags"].value("dotAll", false);
            std::unique_ptr<regex::Regex> re;
            try {
                re = std::make_unique<regex::Regex>(tp["pattern"].get<std::string>(), fl);
            } catch (const regex::RegexError& e) {
                t.check(false, "regex template " + id + ": RE2 refuses it (" + e.name + ")");
                ++failed;
                continue;
            }
            std::string all;
            for (const json& m : tp["match"]) {
                std::vector<std::pair<uint64_t, uint64_t>> want;
                std::string text = unmark(m.get<std::string>(), want);
                auto got = spansOf(*re, text);
                ++texts;
                if (!t.check(got == want, "regex template " + id + ": " + text + ": found " +
                                              show(got) + ", marked " + show(want)))
                    ++failed;
                all += show(got);
            }
            for (const json& n : tp["noMatch"]) {
                std::string text = n.get<std::string>();
                auto got = spansOf(*re, text);
                ++texts;
                if (!t.check(got.empty(), "regex template " + id + ": " + text +
                                              " must find nothing, found " + show(got)))
                    ++failed;
                all += show(got);
            }
            t.check(tp["match"].size() >= 10 && tp["noMatch"].size() >= 10,
                    "regex template " + id + ": 10 texts of each");
            // On bytes: the same byte spans on the texts' UTF-8, but a text-only one
            if (!tp.value("textOnly", false)) {
                regex::Flags bf = fl;
                bf.bytes = true;
                std::unique_ptr<regex::Regex> rb;
                try {
                    rb = std::make_unique<regex::Regex>(tp["pattern"].get<std::string>(), bf);
                } catch (const regex::RegexError& e) {
                    t.check(false, "regex template " + id + ": refused on bytes (" + e.name + ")");
                    continue;
                }
                for (const char* key : {"match", "noMatch"}) {
                    for (const json& m : tp[key]) {
                        std::vector<std::pair<uint64_t, uint64_t>> marks;
                        std::string text = unmark(m.get<std::string>(), marks);
                        t.check(byteSpansOf(*rb, text) == byteSpansOf(*re, text),
                                "regex template " + id + " on bytes: " + text);
                    }
                }
            }
            if (report && report->is_open()) {
                *report << json{{"op", "regex-template"}, {"case", id}, {"spans", all}}.dump()
                        << "\n";
            }
        }
        std::printf("regex templates: %d templates, %d texts, %d failed\n", templates, texts,
                    failed);
    }

    // ---- Ignore case on bytes: ASCII only ------------------------------------------------------
    {
        struct Fold {
            const char* in;
            const char* out;
        };
        static const Fold folds[] = {
            {"ab", "[aA][bB]"},
            {"a1-", "[aA]1-"},
            {"[a-c]", "[a-c\\x41-\\x43]"},
            {"[^x]", "[^x\\x58]"},
            {"[0-z]", "[0-z\\x61-\\x7A\\x41-\\x5A]"},
            // A last literal - stays last (before the added letters, x-X would be a reversed
            // range)
            {"[-x-]", "[-x\\x58-]"},
            {"[a-]", "[a\\x41-]"},
            {"[a\\-]", "[a\\-\\x41]"},
            // \\- is a backslash, then a lone -: the letters go before the -
            {"[a\\\\-]", "[a\\\\\\x41-]"},
            {"[a\\\\\\\\-]", "[a\\\\\\\\\\x41-]"},
            {"[^a\\\\-]", "[^a\\\\\\x41-]"},
            {"[[:upper:]\\\\-]", "[[:upper:]\\\\\\x61-\\x7A-]"},
            // \\\- is a backslash, then \-; \-- is \-, then a lone -
            {"[a\\\\\\-]", "[a\\\\\\-\\x41]"},
            {"[a\\--]", "[a\\-\\x41-]"},
            // A range ending in -: the letters go after it, the range stays as it is
            {"[a+--]", "[a+--\\x41]"},
            {"[a!--]", "[a!--\\x41]"},
            {"\\x41\\x{62}", "[Aa][bB]"},
            {"\\101", "[Aa]"},
            {"\\d\\w\\bq", "\\d\\w\\b[qQ]"},
            {"(?P<name>n)", "(?P<name>[nN])"},
            {"(?i:x)", "(?i:[xX])"},
            {"\\Qa.\\E", "[aA]\\x2E"},
            {"\\pL\\p{Greek}k", "\\pL\\p{Greek}[kK]"},
            // POSIX names: the other case as escapes, never a name a stray [: before it could
            // join; a negated name with Ignore case holds no ASCII letter (RE2 folds, then
            // negates)
            {"[[:upper:]]", "[[:upper:]\\x61-\\x7A]"},
            {"[[:lower:]]", "[[:lower:]\\x41-\\x5A]"},
            {"[^[:upper:]]", "[^[:upper:]\\x61-\\x7A]"},
            {"[[:upper:][:-]", "[[:upper:][:\\x61-\\x7A-]"},
            {"[[:upper:][:]", "[[:upper:][:\\x61-\\x7A]"},
            {"[[:^upper:]]", "[[:^alpha:]]"},
            {"[[:^lower:]]", "[[:^alpha:]]"},
            {"[[:^upper:]x]", "[[:^alpha:]x\\x58]"},
            {"[\\x41-\\x43]", "[\\x41-\\x43\\x61-\\x63]"},
        };
        for (const Fold& fd : folds) {
            std::string got = regex::foldAsciiLetters(fd.in);
            t.check(got == fd.out, std::string("regex: Ignore case on bytes folds ") + fd.in +
                                       " as " + fd.out + " (got " + got + ")");
        }
        // Through the ops' path: \x{62} folds; E9 isn't C9; a class's Latin-1 letters stay
        auto spans = [&](const char* pat, const std::string& text) {
            regex::Flags fl;
            fl.ignoreCase = true;
            fl.bytes = true;
            regex::Regex re(pat, fl);
            return show(byteSpansOf(re, text));
        };
        t.check(spans("\\x41\\x{62}", "ab AB aB") == "[(0,2)(3,5)(6,8)]",
                "regex: Ignore case on bytes, an escape's letter");
        t.check(spans("\xC3\xA9", "\xE9\xC9") == "[(0,1)]",
                "regex: Ignore case on bytes, U+00E9 is byte E9 and doesn't fold to C9");
        t.check(spans("[\xC3\xA0"
                      "b]+",
                      "\xE0\xC0"
                      "Bb") == "[(0,1)(2,4)]",
                "regex: Ignore case on bytes, a class's Latin-1 letter stays as it is");
        // A class's last - after \\, after \-, and as a range's end; POSIX names after a stray [:
        // and negated: with Ignore case, the text with its ASCII letters in the other case gives
        // the matches the text gives without it
        {
            auto swapCase = [](std::string s) {
                for (char& c : s)
                    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) c ^= 0x20;
                return s;
            };
            struct Same {
                const char* pat;
                const char* text;
                const char* want;
            };
            static const Same same[] = {
                {"[a\\\\-]+", "xa\\-ya", "[(1,4)(5,6)]"},
                {"[a\\\\\\\\-]+", "xa\\-ya", "[(1,4)(5,6)]"},
                {"[^a\\\\-]+", "a\\-xy-", "[(3,5)]"},
                {"[[:upper:]\\\\-]+", "AB\\-!", "[(0,4)]"},
                {"[a\\\\\\-]+", "xa\\-ya", "[(1,4)(5,6)]"},
                {"[a\\--]+", "xa-ya", "[(1,3)(4,5)]"},
                {"[a+--]+", "a+,-./@Z", "[(0,4)]"},
                {"[a!--]+", "a!#-./@", "[(0,4)]"},
                {"[[:upper:][:-]+", "AB[:-!", "[(0,5)]"},
                {"[[:upper:][:]+", "AB[:!", "[(0,4)]"},
                {"[[:^upper:]]+", "1!A", "[(0,2)]"},
                {"[[:^lower:]]+", "1!a", "[(0,2)]"},
            };
            for (const Same& s : same) {
                regex::Flags plain;
                plain.bytes = true;
                regex::Regex re(s.pat, plain);
                std::string without = show(byteSpansOf(re, s.text));
                std::string with = "refused";
                try {
                    with = spans(s.pat, swapCase(s.text));
                } catch (const regex::RegexError& e) {
                    with = "refused: " + e.name;
                }
                t.check(without == s.want && with == without,
                        std::string("regex: Ignore case on bytes, ") + s.pat + " on " +
                            swapCase(s.text) + " as without it on " + s.text + " (want " + s.want +
                            ", got " + with + " and " + without + ")");
            }
        }
        // Classes with POSIX names, a last - and ranges: byte by byte over 00 to 7F, the fold's
        // matches are RE2's own case-insensitive Latin-1 ones (they differ only past 7F)
        {
            std::string ascii;
            for (int b = 0; b < 0x80; ++b) ascii.push_back(static_cast<char>(b));
            static const char* const classes[] = {
                "[[:upper:]]",   "[[:lower:]]",   "[[:^upper:]]",  "[[:^lower:]]",
                "[^[:upper:]]",  "[^[:lower:]]",  "[^[:^upper:]]", "[[:upper:][:-]",
                "[[:upper:][:]", "[[:^upper:]x]", "[[:alpha:]]",   "[[:^alpha:]]",
                "[a\\\\-]",      "[a+--]",        "[^a\\\\-]",     "[[:lower:]\\\\-]",
            };
            RE2::Options o;
            o.set_encoding(RE2::Options::EncodingLatin1);
            o.set_case_sensitive(false);
            o.set_log_errors(false);
            for (const char* c : classes) {
                std::string got;
                try {
                    got = spans(c, ascii);
                } catch (const regex::RegexError& e) {
                    got = "refused: " + e.name;
                }
                RE2 ref(c, o);
                std::vector<std::pair<uint64_t, uint64_t>> want;
                for (size_t b = 0; ref.ok() && b < ascii.size(); ++b)
                    if (RE2::FullMatch(re2::StringPiece(ascii.data() + b, 1), ref))
                        want.emplace_back(b, b + 1);
                t.check(ref.ok() && got == show(want),
                        std::string("regex: Ignore case on bytes, ") + c +
                            " matches RE2's own Ignore case over 00 to 7F (got " + got +
                            ", RE2's " + show(want) + ")");
            }
        }
        // In a class, a [: with no :] anywhere after it is a [ (RE2's own rule); taken for a
        // [:name:], it would end the class early and RE2 would refuse the folded pattern. With
        // Ignore case, Multi-line, on bytes, its matches are RE2's own case-insensitive Latin-1
        // ones (the text has no byte past 7F, where the two differ)
        {
            const std::string pat(
                "-[[:|A-Z\\\x09"
                "(.\\[0-a-\x00"
                "[[A[A-Za-z-Za-z]-Za-z]:|A-Za-",
                48);
            const std::string text(
                "[A-Za-z-]-z(d\x01"
                "@\x00"
                "'\x00"
                "'-zZAa\\-]:\\|\x00\x00\x00\x00\x00"
                "|:\x00\x00\x00\x00\x00"
                "-Za-z]:|\x00\x00"
                "\\\x00\x00\x0f\x00\x00\x00\x00"
                "\\\x00",
                62);
            regex::Flags fl;
            fl.ignoreCase = true;
            fl.multiLine = true;
            fl.bytes = true;
            std::string got = "refused";
            try {
                regex::Regex re(pat, fl);
                got = show(byteSpansOf(re, text));
            } catch (const regex::RegexError& e) {
                got = "refused: " + e.name;
            }
            RE2::Options o;
            o.set_encoding(RE2::Options::EncodingLatin1);
            o.set_case_sensitive(false);
            o.set_log_errors(false);
            RE2 ref("(?m)" + pat, o);
            std::vector<std::pair<uint64_t, uint64_t>> want;
            for (size_t pos = 0; ref.ok() && pos <= text.size();) {
                re2::StringPiece m;
                if (!ref.Match(text, pos, text.size(), RE2::UNANCHORED, &m, 1)) break;
                size_t b = static_cast<size_t>(m.data() - text.data());
                want.emplace_back(b, b + m.size());
                pos = b + (m.empty() ? 1 : m.size());
            }
            t.check(ref.ok() && got == show(want) && !want.empty(),
                    "regex: Ignore case on bytes, a [: with no :] after it is a character, among "
                    "every flag on; got " +
                        got + ", RE2's " + show(want) + ")");
            t.check(regex::foldAsciiLetters("[[:a]") == "[[:a\\x41]",
                    "regex: Ignore case on bytes folds [[:a] as [[:a\\x41]");
        }
        // Every flag on: a class ending in \\-, with octal escapes and runs
        // of \\ around it. Its matches are RE2's own case-insensitive Latin-1 ones (no byte of
        // the text has a Latin-1 case partner RE2 would fold to)
        {
            const std::string pat(
                "^a\x04\\\\\\\\\\\\\\b|^a\x04\\\\\\\\\\\\]-[o[on'b^\\12\x00"
                "repeatArgumenb\\11 \x00\x00\x00\\\\-]\\\\\x1c\\\\\\\\\\333333%"
                "33333%3333\\33\\33\x01",
                92);
            const std::string text(
                "__\\\\^a\x04\\\\\\\\\\\\\\b|\\\\\\33333%33333"
                "\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff"
                "3\\333",
                48);
            regex::Flags fl;
            fl.ignoreCase = true;
            fl.multiLine = true;
            fl.dotAll = true;
            fl.bytes = true;
            std::string got = "refused";
            try {
                regex::Regex re(pat, fl);
                got = show(byteSpansOf(re, text));
            } catch (const regex::RegexError& e) {
                got = "refused: " + e.name;
            }
            RE2::Options o;
            o.set_encoding(RE2::Options::EncodingLatin1);
            o.set_case_sensitive(false);
            o.set_dot_nl(true);
            o.set_log_errors(false);
            RE2 ref("(?m)" + pat, o);
            std::vector<std::pair<uint64_t, uint64_t>> want;
            for (size_t pos = 0; ref.ok() && pos <= text.size();) {
                re2::StringPiece m;
                if (!ref.Match(text, pos, text.size(), RE2::UNANCHORED, &m, 1)) break;
                size_t b = static_cast<size_t>(m.data() - text.data());
                want.emplace_back(b, b + m.size());
                pos = b + (m.empty() ? 1 : m.size());
            }
            t.check(ref.ok() && got == show(want),
                    "regex: Ignore case on bytes, a class ending in \\\\- (every flag on; "
                    "got " +
                        got + ", RE2's " + show(want) + ")");
        }
        // A character past U+00FF in a pattern on bytes: byteChar, at it
        try {
            regex::Flags fl;
            fl.bytes = true;
            regex::Regex re("a\xCE\xA9", fl);
            t.check(false, "regex: a pattern on bytes with U+03A9 is refused");
        } catch (const regex::RegexError& e) {
            t.check(e.name == "byteChar" && e.at == 2 && e.fragment == "\xCE\xA9",
                    "regex: a pattern on bytes with U+03A9 is refused (byteChar, at 2)");
        }
    }

    // ---- I-Regexp ------------------------------------------------------------------------------
    struct IR {
        const char* pattern;
        const char* text;
        int match, search; // 1 true, 0 false, -1 not an I-Regexp
    };
    static const IR cases[] = {
        // RFC 9485's Table 1: the substitutes for \S, [\S ] and \d
        {"[^ \\t\\n\\r]+", "abc", 1, 1},
        {"[^ \\t\\n\\r]+", "a b", 0, 1},
        {"[^\\t\\n\\r]+", "a b", 1, 1},
        {"[0-9]+", "2026", 1, 1},
        {"[0-9]+", "\xD9\xA3", 0, 0}, // ٣ isn't [0-9]
        {"\\p{Nd}+", "\xD9\xA3\xD9\xA4", 1, 1},
        // 5.3: a dot is [^\n\r]
        {"a.c", "abc", 1, 1},
        {"a.c", "a\nc", 0, 0},
        {"a.c", "a\rc", 0, 0},
        {"a.c",
         "a\xF0\x9F\x98\x80"
         "c",
         1, 1},
        {"[.]", "x", 0, 0},
        // RFC 9535 2.4.6 and 2.4.7's examples
        {"1974-05-..", "1974-05-01", 1, 1},
        {"1974-05-..", "1974-05-011", 0, 1},
        {"[BR]ob", "Bob Dylan", 0, 1},
        {"[BR]ob", "Rob", 1, 1},
        // ^ and $: section 5's mapping leaves them, so they're anchors (the JSONPath suite's
        // "explicit caret" and "explicit dollar")
        {"^a$", "a", 1, 1},
        {"^a$", "^a$", 0, 0},
        {"^ab.*", "xab", 0, 0},
        // Properties
        {"\\p{Lu}\\p{Ll}*", "\xCE\x95\xCE\xBB\xCE\xAD\xCE\xBD\xCE\xB7", 1, 1}, // Ελένη
        {"\\P{L}", "1", 1, 1},
        {"\\P{L}", "a", 0, 0},
        {"\\p{Cn}", "\xCD\xB8", 1, 1}, // U+0378, unassigned
        {"\\p{Cn}", "a", 0, 0},
        {"\\p{C}", "\x01", 1, 1},
        {"[\\p{L}\\p{Nd}]+", "a1\xCE\xB2", 1, 1},
        {"[^\\p{L}]", "1", 1, 1},
        // Classes and their edges
        {"[a-c-]", "-", 1, 1},
        {"[-a]", "-", 1, 1},
        {"[\\-\\]]", "]", 1, 1},
        {"[a^]", "^", 1, 1},
        {"(ab|cd)+", "abcd", 1, 1},
        {"x{2}", "xx", 1, 1},
        {"x{2,}", "xxx", 1, 1},
        {"x{0,1}", "", 1, 1},
        {"\\.", ".", 1, 1},
        {"\\(\\)", "()", 1, 1},
        {"", "", 1, 1},
        {"", "a", 0, 1},
        {"b", "abc", 0, 1},
        // Not I-Regexp
        {"[^]", "x", -1, -1},
        {"[]", "x", -1, -1},
        {"\\d", "1", -1, -1},
        {"\\w", "a", -1, -1},
        {"\\s", " ", -1, -1},
        {"\\p{IsBasicLatin}", "a", -1, -1},
        {"\\p{Xx}", "a", -1, -1},
        {"(a", "a", -1, -1},
        {"a)", "a", -1, -1},
        {"*a", "a", -1, -1},
        {"a{,2}", "a", -1, -1},
        {"[a-]b]", "a", -1, -1},
        {"[z-a]", "a", -1, -1},
        {"a\\", "a", -1, -1},
        {"(?:a)", "a", -1, -1},
        {"[a[b]", "a", -1, -1},
    };
    int irCases = 0;
    for (const IR& c : cases) {
        for (int whole = 1; whole >= 0; --whole) {
            int want = whole ? c.match : c.search;
            int got = iregexp(c.pattern, whole == 1, c.text);
            ++irCases;
            t.check(got == want, std::string("i-regexp ") + (whole ? "match" : "search") + " " +
                                     c.pattern + " on \"" + c.text + "\": got " +
                                     std::to_string(got) + ", want " + std::to_string(want));
        }
    }
    std::printf("i-regexp: %d cases (RFC 9485's grammar and examples, RFC 9535's)\n", irCases);

    // ---- replacement templates -----------------------------------------------------------------
    regex::Regex re("(?P<a>x)(y)?", {});
    auto expand = [&](const std::string& tmpl, const std::string& text) {
        regex::Template tp(tmpl, re);
        regex::Matcher m(re, text);
        std::vector<regex::Span> s;
        std::string out;
        if (m.next(s)) tp.expand(text, s, out);
        return out;
    };
    t.check(expand("[$1|$2|$0|$&|$$|${a}|${2}]", "xy") == "[x|y|xy|xy|$|x|y]",
            "regex template: every form");
    t.check(expand("<$2>", "x") == "<>", "regex template: a group that took no part");
    t.check(expand("$12", "xy") == "x2", "regex template: $12 is group 1 then 2 with 2 groups");
    for (const char* bad : {"$", "$x", "${", "${b}", "$3", "${3}"}) {
        bool refused = false;
        try {
            regex::Template tp(bad, re);
        } catch (const regex::TemplateError&) {
            refused = true;
        }
        t.check(refused, std::string("regex template: ") + bad + " is refused");
    }

    // ---- the empty matches' rule (JavaScript's and Python's)
    // ----------------------------------------
    regex::Regex star("x*", {});
    t.check(show(spansOf(star, "abxd")) == "[(0,0)(1,1)(2,3)(3,3)(4,4)]",
            "regex: x* in abxd: empty, empty, x, empty, empty");
    t.check(show(spansOf(star, "\xF0\x9F\x98\x80")) == "[(0,0)(1,1)]",
            "regex: after an empty match, one code point on");
}

} // namespace bineye::bitsmixer::test
