#pragma once
// What a text is made of (task 135; ENGINE.md, "Detect encoding" and "Fix mojibake"): each code
// point's class (its general category, folded), its script (by blocks), and whether a Han
// character or a Hangul syllable is a common one. The tables are generated
// (scripts/bitsmixer/gen-text-stats.py: text/text_stats.inc) from the UCD's UnicodeData.txt,
// Unihan's commonness fields (kHanyuPinlu, kJoyoKanji, kJinmeiyoKanji, kGradeLevel) and KS X 1001's
// syllables (WHATWG's index-euc-kr.txt).
#include <cstddef>
#include <cstdint>

namespace bineye::text::stats {

// The order is the generator's (gen-text-stats.py's CLASSES)
enum class Cls : uint8_t {
    Unassigned,
    Letter,
    Mark,
    Number,
    Space,
    Punct,
    Symbol,
    Control,
    Format,
    Private,
    Surrogate,
};
Cls classOf(uint32_t cp);

// Scripts by their blocks, as coarse as the scores need: Kana is Hiragana and Katakana (half-width
// too), Han the CJK ideographs and their radicals
enum class Script : uint8_t {
    Other,
    Latin,
    Greek,
    Cyrillic,
    Armenian,
    Hebrew,
    Arabic,
    Thai,
    Han,
    Kana,
    Hangul,
    Count,
};
Script scriptOf(uint32_t cp);
const char* scriptName(Script s); // "Latin", "Han" ... for the words

// A common Han character (Unihan's lists) and a common Hangul syllable (KS X 1001's 2,350)
bool commonHan(uint32_t cp);
bool commonHangul(uint32_t cp);

// Upper and lower case among the letters the scores look at (Latin, Greek, Cyrillic, Armenian):
// the case a letter's block gives it; Neither for the others
enum class Case : uint8_t { Neither, Upper, Lower };
Case caseOf(uint32_t cp);

// All three at once, remembered for the code points seen last (a small cache per thread): a score
// asks them of every character of every reading
struct Attr {
    Cls cls;
    Script script;
    Case kase;
};
Attr attrOf(uint32_t cp);

} // namespace bineye::text::stats
