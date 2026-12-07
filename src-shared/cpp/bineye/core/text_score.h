#pragma once
// The text-likeness score (ENGINE.md, "Index of Coincidence, Chi Square and the score"): how much
// a byte string looks like English text, lower being more text-like. The brute-force ops and Chi
// Square rank candidates by it. It's the letter chi-squared against the published English
// frequencies plus a penalty for the bytes that aren't text:
//
//   score = Σ over A..Z of (O − L·p)² / (L·p)  +  kPenalty · B
//
// O is a letter's count (letters case-folded to A–Z), L the letters' total, p the letter's share
// of all letters (kLetterFreq), and B the count of the bytes that are neither printable ASCII
// (0x20 to 0x7E) nor common white space (tab, line feed, carriage return). The letter term is 0
// for no letters; each non-text byte adds kPenalty, enough that a column whose key byte is wrong
// (about three bytes in five of it not text) never beats the right one at the sample sizes the
// search uses, while letters alone decide between candidates that are all text (ROT's shifts).
//
// The arithmetic is FMA-free by construction — no double is ever written as a * b + c, the
// penalty being an integer count added once — so every platform gives the same bits, and
// scripts/bitsmixer/analysis-oracle.py computes it the same way in Python.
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

// What each byte that isn't text adds to the score
inline constexpr int kPenalty = 4;

// Whether a byte is text for the score: printable ASCII (0x20 to 0x7E) or common white space
// (tab, line feed, carriage return)
inline constexpr bool isTextByte(uint8_t b) {
    return (b >= 0x20 && b <= 0x7E) || b == 0x09 || b == 0x0A || b == 0x0D;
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

// The score of a byte string from its counts: the letter chi-squared plus kPenalty for each byte
// that isn't text. Lower is more text-like
inline double score(const uint64_t counts[26], uint64_t letters, uint64_t nonText) {
    double chi = chiSquared(counts, letters);
    // The penalty as an integer count turned into a double once: no double multiply, so no fused
    // multiply-add can change the bits (the comment above)
    double pen = static_cast<double>(kPenalty * nonText);
    return chi + pen;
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
