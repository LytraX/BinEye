#pragma once
// Fix mojibake (task 135; ENGINE.md, "Fix mojibake"): text that was bytes in one encoding (UTF-8,
// mostly) read with another is read back: the text is encoded with the wrong encoding and decoded
// with the right one. A step is taken only when that decodes without errors and the text comes out
// less mojibake-like (badness, below); it repeats while it improves (double mojibake), at most 4
// times. The whole text is one unit.
//
// Badness, own code: what mojibake leaves and clean text rarely has, each counted:
// - U+FFFD (4), a C1 control (3), private use or unassigned (2);
// - a pair: a character Auto's single-byte pages give a UTF-8 lead byte (C2 to F4) right before
//   one they give a continuation byte (80 to BF) that isn't a Greek, Cyrillic... letter, as Ã©
//   or â€ (2); a box drawing or block (1), what the DOS pages make of UTF-8;
// - a letter of another script next to a Latin letter in one word (2: caf茅, manhรฃ), a Han
//   character outside Unihan's common lists (1), half-width katakana (1): what a CJK or a Thai
//   page makes of UTF-8;
// - a case break, a lower case letter right before an upper case one (1): two Cyrillic pages read
//   for each other swap the cases.
#include "text/encodings.h"

#include <cstdint>
#include <string>
#include <vector>

namespace bm::text::mojibake {

uint64_t badness(const std::vector<uint32_t>& cps);

// Auto's wrong encodings, in the order they're tried (the first wins a tie): Windows-1252,
// ISO-8859-1, the other Windows pages, the DOS pages, Shift_JIS, GBK, Big5
const std::vector<const Encoding*>& autoWrong();

struct Fixed {
    std::vector<uint32_t> cps;          // the text, fixed or as it was
    std::vector<const Encoding*> steps; // each step's wrong encoding
    uint64_t before = 0, after = 0;     // the badness before and after
};

// "UTF-8 read as Windows-1252, twice", "UTF-8 read as Windows-1252, then as Shift_JIS", or
// "nothing to fix"; an encoding by the name in its name's parentheses (Windows-1252), or its name
std::string describe(const Fixed& f, const Encoding& right);

// The name the words use: "Windows-1252" for "Western (Windows-1252)", "UTF-8" for "UTF-8"
std::string shortName(const Encoding& e);

// One step: the text encoded with `wrong` (false when it can't hold a character) and decoded with
// `right` (false on an error unit, or when nothing changes). fix() takes `wrong` empty for Auto's
// list, and checks `cancel` between candidates (it may throw)
bool step(const std::vector<uint32_t>& cps, const Encoding& wrong, const Encoding& right,
          std::vector<uint32_t>& out);

// The steps for a text: at most 4, each the one that lowers the badness most (the first of the
// list on a tie); when no step lowers it, two steps whose second does (a double mojibake whose
// middle text looks worse: UTF-8 read as DOS 866 twice)
template <class Cancel>
std::vector<const Encoding*> search(std::vector<uint32_t> cur,
                                    const std::vector<const Encoding*>& list, const Encoding& right,
                                    Cancel& cancel) {
    std::vector<const Encoding*> steps;
    uint64_t score = badness(cur);
    std::vector<uint32_t> next, next2, best;
    while (steps.size() < 4 && score > 0) {
        const Encoding* took = nullptr;
        const Encoding* took2 = nullptr;
        uint64_t bestScore = score;
        for (const Encoding* w : list) {
            cancel();
            if (!step(cur, *w, right, next)) continue;
            uint64_t s = badness(next);
            if (s < bestScore) {
                bestScore = s;
                took = w;
                best = next;
            }
        }
        if (!took && steps.size() + 2 <= 4) {
            for (const Encoding* w : list) {
                cancel();
                if (!step(cur, *w, right, next)) continue;
                for (const Encoding* w2 : list) {
                    if (!step(next, *w2, right, next2)) continue;
                    uint64_t s = badness(next2);
                    if (s < bestScore) {
                        bestScore = s;
                        took = w;
                        took2 = w2;
                        best = next2;
                    }
                }
            }
        }
        if (!took) break;
        steps.push_back(took);
        if (took2) steps.push_back(took2);
        cur.swap(best);
        score = bestScore;
    }
    return steps;
}

// The text's first part the steps are chosen on: about kSample characters, cut after a space or a
// line break (a cut inside a word could split what one character became)
inline constexpr size_t kSample = 64 * 1024;

template <class Cancel>
Fixed fix(const std::vector<uint32_t>& cps, const std::vector<const Encoding*>& wrong,
          const Encoding& right, Cancel&& cancel) {
    Fixed f;
    f.cps = cps;
    f.before = f.after = badness(cps);
    if (f.before == 0) return f;
    const std::vector<const Encoding*>& list = wrong.empty() ? autoWrong() : wrong;
    // A long text: the steps chosen on its start, then taken on the whole
    std::vector<const Encoding*> steps;
    bool chosen = false;
    if (cps.size() > kSample) {
        size_t cut = kSample;
        while (cut > 0 && cps[cut - 1] != ' ' && cps[cut - 1] != '\n') --cut;
        if (cut > kSample / 2) {
            steps = search(std::vector<uint32_t>(cps.begin(), cps.begin() + static_cast<long>(cut)),
                           list, right, cancel);
            std::vector<uint32_t> cur = cps, next;
            bool ok = true;
            for (const Encoding* w : steps) {
                cancel();
                if (!step(cur, *w, right, next)) {
                    ok = false;
                    break;
                }
                cur.swap(next);
            }
            if (ok && !steps.empty() && badness(cur) < f.before) {
                f.cps.swap(cur);
                chosen = true;
            }
        }
    }
    if (!chosen) {
        steps = search(cps, list, right, cancel);
        std::vector<uint32_t> next;
        for (const Encoding* w : steps) {
            step(f.cps, *w, right, next);
            f.cps.swap(next);
        }
    }
    f.steps = steps;
    f.after = badness(f.cps);
    return f;
}

} // namespace bm::text::mojibake
