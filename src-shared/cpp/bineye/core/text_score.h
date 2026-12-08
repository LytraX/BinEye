#pragma once
// The text-likeness score (ENGINE.md, "Index of Coincidence, Chi Square and the score"): how much
// a byte string looks like English text, lower being more text-like. The brute-force ops rank
// candidates by it; Chi Square's letter statistic is its first term. Every byte counts:
//
//   score = Σ over A..Z of (O − L·p)² / (L·p)          the letters' chi-squared
//         + Σ over the 3 classes of (C − n·q)² / (n·q)   the classes' chi-squared
//         + 4 · B  +  K / 1024                           the costs
//
// O is a letter's count (case-folded to A–Z), L the letters' total and p the letter's share of all
// letters (kLetterFreq). The classes split all n bytes into letters of either case, spaces and
// everything else, C a class's count and q its share of English text (kClassWeight). B counts the
// bytes that are neither printable ASCII (0x20 to 0x7E) nor tab, line feed or carriage return, and
// K the capitals.
//
// The letter term alone says nothing about a candidate with few letters (it is 0 for none), so the
// class term is what makes punctuation or digits in place of letters and spaces cost. The penalty
// keeps control bytes dearer than punctuation. A capital costs only a tie-breaker's 1/1024 of a
// point: case changes no other term, so it decides between candidates whose other terms (nearly)
// tie — such as a lowercase text and its case-flipped twin — and then prefers lowercase, while text
// in capitals still beats its case-flipped twin, whose spaces turn into control bytes at 4 points
// each. ROT47's twin 32 shifts away is more than a case flip: it also turns some punctuation into
// letters and back, which moves the other terms by more than any capital's cost, so on a short
// mixed-case sentence that twin can win (ENGINE.md lists it among the score's limits).
//
// The letter term's products are each divided before they are added; the class term is exact in
// integers until one square and one division; the costs are one integer count of 1/1024ths,
// divided once by a power of two (exact). No double is ever a * b + c, so no fused multiply-add
// can form and every platform gives the same bits. scripts/bitsmixer/analysis-oracle.py computes
// it the same way in Python.
#include <cstddef>
#include <cstdint>
#include <string>

namespace bineye::text_score {

// English letter frequencies: each letter's share of all letters, A to Z. Robert Lewand,
// Cryptological Mathematics (Mathematical Association of America, 2000), p. 36, as tabulated by
// Wikipedia's "Letter frequency" (from Pavel Mička's table). They sum to 0.99999.
inline constexpr double kLetterFreq[26] = {
    0.08167, 0.01492, 0.02782, 0.04253, 0.12702, 0.02228, 0.02015, 0.06094, 0.06966,
    0.00153, 0.00772, 0.04025, 0.02406, 0.06749, 0.07507, 0.01929, 0.00095, 0.05987,
    0.06327, 0.09056, 0.02758, 0.00978, 0.02360, 0.00150, 0.01974, 0.00074};

// The byte classes of the class term
enum Class : int { kLetter = 0, kSpace = 1, kOther = 2 };

// Each class's share of English text, as bytes per 100 words: a word is 4.79 letters on average
// (Peter Norvig, "English Letter Frequency Counts: Mayzner Revisited", 2013, over the Google Books
// corpus), 479; one space after each word, 100; and about one other byte every five words
// (punctuation, digits, line ends), 20. Rounded estimates of ordinary prose, not fitted to any test
// text: the oracle's recovery holds with any one of them halved or doubled, except letters halved
// and other doubled (ENGINE.md says which cases those lose)
inline constexpr int64_t kClassWeight[3] = {479, 100, 20};
inline constexpr int64_t kClassTotal = 599;

// The costs' unit, 1/1024 of a point, and each cost in units: a byte that isn't text 4 points, a
// capital 1/1024 of one
inline constexpr uint64_t kCostUnit = 1024;
inline constexpr uint64_t kPenaltyUnits = 4 * kCostUnit;
inline constexpr uint64_t kCapitalUnits = 1;

// Whether a byte is text for the score: printable ASCII (0x20 to 0x7E) or common white space
// (tab, line feed, carriage return)
inline constexpr bool isTextByte(uint8_t b) {
    return (b >= 0x20 && b <= 0x7E) || b == 0x09 || b == 0x0A || b == 0x0D;
}

// A byte's class: a letter of either case, a space or any other byte
inline constexpr int classOf(uint8_t b) {
    if ((b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')) return kLetter;
    if (b == ' ') return kSpace;
    return kOther;
}

// The letter chi-squared statistic of a letter histogram: the sum over A..Z of (O − L·p)² / (L·p),
// in the letters' order. 0 for no letters. This is Chi Square against letters' statistic, and the
// letter term of the score
inline double chiSquared(const uint64_t counts[26], uint64_t letters) {
    if (letters == 0) return 0.0;
    double n = static_cast<double>(letters);
    double total = 0.0;
    for (int i = 0; i < 26; ++i) {
        double e = n * kLetterFreq[i];
        double d = static_cast<double>(counts[i]) - e;
        total += d * d / e;
    }
    return total;
}

// The class chi-squared of all n bytes: the sum over the classes of (C − n·q)² / (n·q), q being
// kClassWeight / kClassTotal. Multiplied through by kClassTotal it is (T·C − n·w)² / (T·n·w), so
// the difference is an exact integer (|T·C − n·w| stays far below 2^63 for any input), squared and
// divided once. 0 for no bytes
inline double classChiSquared(const uint64_t classes[3], uint64_t n) {
    if (n == 0) return 0.0;
    double total = 0.0;
    for (int k = 0; k < 3; ++k) {
        int64_t d = kClassTotal * static_cast<int64_t>(classes[k]) -
                    static_cast<int64_t>(n) * kClassWeight[k];
        double dd = static_cast<double>(d);
        double e = static_cast<double>(kClassTotal * static_cast<int64_t>(n) * kClassWeight[k]);
        total += dd * dd / e;
    }
    return total;
}

// The counts the score reads, added byte by byte or a histogram bin at a time
struct Tally {
    uint64_t letters[26] = {};
    uint64_t classes[3] = {};
    uint64_t total = 0, nonText = 0, capitals = 0;

    // `times` bytes of value b
    void add(uint8_t b, uint64_t times = 1) {
        total += times;
        classes[classOf(b)] += times;
        if (!isTextByte(b)) nonText += times;
        if (b >= 'A' && b <= 'Z') capitals += times;
        uint8_t l = static_cast<uint8_t>(b | 0x20);
        if (l >= 'a' && l <= 'z') letters[l - 'a'] += times;
    }

    // The score: the letters' chi-squared, then the classes', then the costs, added in that order
    double score() const {
        uint64_t n = 0;
        for (int i = 0; i < 26; ++i) n += letters[i];
        double chi = chiSquared(letters, n);
        double cls = classChiSquared(classes, total);
        // The costs as one integer count of units, turned into a double once and divided by a
        // power of two: exact, and no double multiply
        uint64_t units = kPenaltyUnits * nonText + kCapitalUnits * capitals;
        double costs = static_cast<double>(units) / static_cast<double>(kCostUnit);
        return chi + cls + costs;
    }
};

// The score of the bytes whose histogram is `hist` after each is XORed with `x` (0 for the bytes
// themselves): the same counts as adding every byte, a bin at a time
inline double scoreHistogram(const uint64_t hist[256], uint8_t x) {
    Tally t;
    for (int b = 0; b < 256; ++b)
        if (hist[b] != 0) t.add(static_cast<uint8_t>(b ^ x), hist[b]);
    return t.score();
}

// A candidate's preview for a record's string: its first `maxBytes` bytes, every valid UTF-8
// sequence kept as it is and every other byte one U+FFFD (EF BF BD), scanning on after it (a
// sequence cut by the limit is not one, and its bytes are each a U+FFFD). The rule is record.h's
// validUtf8's decoder's: a lead byte 0xC2 to 0xDF takes one continuation, 0xE0 to 0xEF two (no
// overlongs, no surrogates), 0xF0 to 0xF4 three (none past U+10FFFF); a byte that can't start or
// continue a valid sequence is not one. A string written to a record must be valid UTF-8, and a
// decryption is not, so this is what the previews are made of.
inline std::string preview(const uint8_t* data, size_t n, size_t maxBytes) {
    static const char kReplacement[] = "\xEF\xBF\xBD";
    if (n > maxBytes) n = maxBytes;
    std::string out;
    out.reserve(n);
    size_t i = 0;
    while (i < n) {
        uint8_t c = data[i];
        size_t len = 0;
        uint32_t cp = 0;
        if (c < 0x80) {
            len = 1;
        } else if (c >= 0xC2 && c <= 0xDF) {
            len = 2;
            cp = c & 0x1F;
        } else if (c >= 0xE0 && c <= 0xEF) {
            len = 3;
            cp = c & 0x0F;
        } else if (c >= 0xF0 && c <= 0xF4) {
            len = 4;
            cp = c & 0x07;
        }
        bool ok = len != 0 && n - i >= len;
        for (size_t k = 1; ok && k < len; ++k) {
            uint8_t d = data[i + k];
            if ((d & 0xC0) != 0x80) {
                ok = false;
                break;
            }
            cp = (cp << 6) | (d & 0x3F);
        }
        if (ok && ((len == 3 && (cp < 0x800 || (cp >= 0xD800 && cp <= 0xDFFF))) ||
                   (len == 4 && (cp < 0x10000 || cp > 0x10FFFF))))
            ok = false;
        if (ok) {
            out.append(reinterpret_cast<const char*>(data + i), len);
            i += len;
        } else {
            out.append(kReplacement, 3);
            ++i;
        }
    }
    return out;
}

} // namespace bineye::text_score
