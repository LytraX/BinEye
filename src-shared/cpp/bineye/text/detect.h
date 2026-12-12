#pragma once
// Detect encoding (ENGINE.md, "Detect encoding"): which of the table's encodings a
// text's bytes are in, from at most their first 64 KiB, with every candidate's reason in words.
// Own code, explainable, no trained model:
// 1. a BOM decides (UTF-8, UTF-16 LE/BE, UTF-32 LE/BE);
// 2. bytes that are valid UTF-8 with non-ASCII in them are UTF-8; ASCII only is reported as UTF-8,
//    "ASCII only: any ASCII-compatible encoding reads it the same";
// 3. UTF-32 and UTF-16 without a BOM by their zero bytes: nearly all at one place of each unit;
// 4. the rest: each encoding that decodes the bytes without an error is a candidate, scored by
//    what its text looks like, its characters outside ASCII (all of them in UTF-16 and UTF-32)
//    weighed by their bytes:
//    - a letter of the text's main script +1, of another script -0.5; a Han character +1 when
//      Unihan lists it as common, else +0.1; a Hangul syllable +1 when it's one of KS X 1001's,
//      else +0.1; half-width katakana +0.2;
//    - a mark, a decimal digit, a space, common punctuation +0.5; a currency sign and the rest of
//      punctuation 0; another symbol or number -0.5; a control, private use, unassigned -1;
//    - a case break (a lower case letter right before an upper case one) -1 more.
//    The score is 50 x (1 + the mean), 0 to 100. Equal texts from two encodings are one reading:
//    the first in the preference order (preferred()) leads, the others named in its reason.
// The best is a tie when the next has the same score, weak when its score is under 60 or the next
// is within 2: its reason says so.
#include "text/encodings.h"

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace bineye::text::detect {

// At most this much of the input is read
inline constexpr size_t kWindow = 64 * 1024;

// A nonempty UTF-8 sample with no controls except tab, carriage return and line feed.
// A character cut at the end of a truncated sample is checked by the full text reader.
bool isPlainUtf8(const uint8_t* bytes, size_t size, bool truncated);

struct Candidate {
    const Encoding* encoding = nullptr;
    int score = 0; // 0 to 100
    uint64_t errors = 0;
    std::string why; // in words: "no errors; 96 % letters, all Han; 81 % of them common"
};

struct Result {
    // Best first; never empty for a non-empty input (the first is the best)
    std::vector<Candidate> candidates;
    bool tie = false, weak = false;
};

// `bytes` is the input's start (at most kWindow); `truncated` says there's more after it, so a
// character cut at the window's end is no error
Result detect(const uint8_t* bytes, size_t n, bool truncated);

// The order a tie is broken in: UTF-8 first, then the pages text is most often in
int preferred(const Encoding& e);

} // namespace bineye::text::detect
