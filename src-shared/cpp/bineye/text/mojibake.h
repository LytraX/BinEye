#pragma once
// Fix mojibake (task 135; ENGINE.md, "Fix mojibake"): text that was bytes in one encoding (UTF-8,
// mostly) read with another is read back: the text is encoded with the wrong encoding and decoded
// with the right one. A step fixes every stretch that comes back cleanly and leaves a stretch that
// doesn't exactly as it was, character for character (fix 1: a byte lost on the way, often the
// U+009D of a "”" copied from a web page, no longer stops the rest; it's never completed or
// guessed). A stretch ends where a character's bytes and the right encoding's units end together;
// a character the wrong encoding can't hold is a stretch of its own, left as it was. A step is
// taken only when the whole text comes out less mojibake-like (badness, below); it repeats while
// it improves (double mojibake), at most 4 times. A Wrong encoding chosen (not Auto: task 159) is
// one step, taken when the whole text reads back cleanly whatever its badness, else by the rule
// above; when neither, the words say what stopped it.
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
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace bineye::text::mojibake {

// `cancel`, when given, is called every 64 K characters (it may throw)
uint64_t badness(const std::vector<uint32_t>& cps, const std::function<void()>& cancel = {});
// The badness of the characters [from, to) of the text (each counted with its neighbours, so the
// parts of a text add up to its whole): for counting in steps
uint64_t badnessRange(const std::vector<uint32_t>& cps, size_t from, size_t to);

// Auto's wrong encodings, in the order they're tried (the first wins a tie): Windows-1252,
// ISO-8859-1, the other Windows pages, the DOS pages, Shift_JIS, GBK, Big5
const std::vector<const Encoding*>& autoWrong();

struct Fixed {
    std::vector<uint32_t> cps;          // the text, fixed or as it was
    std::vector<const Encoding*> steps; // each step's wrong encoding
    uint64_t before = 0, after = 0;     // the badness before and after
    size_t left = 0;                    // the places the last step left as they were (fix 1)
    // Task 159: the Wrong encoding was chosen (its words: "read as ISO-8859-1, now Windows-1253"),
    // and, when nothing was fixed, why its clean reading failed ("" when there was nothing to read)
    bool chosen = false;
    std::string why;
};

// "UTF-8 read as Windows-1252, twice", "UTF-8 read as Windows-1252, then as Shift_JIS", or
// "nothing to fix"; an encoding by the name in its name's parentheses (Windows-1252), or its name.
// Places left: "; 1 place left as it was", "; 2 places left as they were". A chosen Wrong
// encoding (task 159): "read as ISO-8859-1, now Windows-1253", or "nothing fixed: " and why
std::string describe(const Fixed& f, const Encoding& right);

// Task 159: why the text doesn't read back cleanly from `wrong` to `right`, its first broken spot
// in words ("character 3, “Ω” (U+03A9), isn't in ISO-8859-1"); "" when it does, or when it's only
// ASCII. `cancel` is called every 64 K characters (it may throw)
std::string whyNotClean(const std::vector<uint32_t>& cps, const Encoding& wrong,
                        const Encoding& right, const std::function<void()>& cancel = {});

// The name the words use: "Windows-1252" for "Western (Windows-1252)", "UTF-8" for "UTF-8"
std::string shortName(const Encoding& e);

// One step: the text encoded with `wrong` and decoded with `right`, stretch by stretch (above);
// false when nothing changes (only ASCII, or every stretch left). `left`, when given, gets the
// places left as they were: runs of such characters side by side. `cancel` is called every 64 K
// characters (it may throw). `outKept`, when given, gets per character of `out` 1 when it's the
// input's own, left as it was (the fuzzer's check). `clean`: only a step that reads the whole text
// back cleanly; it stops at the first broken spot (the search's two-step lookahead). fix() takes
// `wrong` empty for Auto's list
bool step(const std::vector<uint32_t>& cps, const Encoding& wrong, const Encoding& right,
          std::vector<uint32_t>& out, size_t* left = nullptr,
          const std::function<void()>& cancel = {}, std::vector<uint8_t>* outKept = nullptr,
          bool clean = false);

// One step taken in pieces (fix 1: on the web one thread does everything, and a cancel gets in
// only between an op's steps). A piece ends right after an ASCII character, where every encoding
// this cuts writes that byte and reads it as a unit of its own, so the pieces give what one pass
// gives; where that doesn't hold (ISO-2022-JP, UTF-16 or UTF-32 wrong, a CJK or UTF-16 right
// encoding), the step is one piece. `cps` must stay as it is while the stepper lives
class Stepper {
public:
    Stepper(const std::vector<uint32_t>& cps, const Encoding& wrong, const Encoding& right,
            bool clean = false);
    // About `budget` characters more: true when the step is done (or stopped: `clean`)
    bool run(size_t budget, const std::function<void()>& cancel,
             std::vector<uint8_t>* outKept = nullptr);
    // Once done: step()'s answer, its text into `out`
    bool result(std::vector<uint32_t>& out, size_t* left);
    // A `clean` step stopped (task 159): the characters [first, second) where (a character the
    // wrong encoding can't hold, or the run whose bytes the right one doesn't read); empty if not
    std::pair<size_t, size_t> broken() const { return {brokenFrom_, brokenTo_}; }

private:
    size_t brokenFrom_ = 0, brokenTo_ = 0;
    const std::vector<uint32_t>* cps_;
    const Encoding* wrong_;
    const Encoding* right_;
    bool clean_;
    bool pieces_ = false, high_ = false, done_ = false, failed_ = false;
    size_t pos_ = 0;
    // Per character of the text: 1 when the step left it as it was, 2 when its stretch was read
    // back as another text
    std::vector<uint8_t> kept_;
    std::vector<uint32_t> out_;
};

// The steps for a text: at most 4, each the one that lowers the badness most (the first of the
// list on a tie); when no step lowers it, two steps whose second does (a double mojibake whose
// middle text looks worse: UTF-8 read as DOS 866 twice). A step that reads the whole text back
// cleanly comes first: a step that leaves places as they were (fix 1) is taken only when no clean
// one (alone, or two together) lowers the badness, so a partial reading never stands in for the
// clean one a text has. `maxSteps`: 4, or 1 for a chosen Wrong encoding (task 159)
template <class Cancel>
std::vector<const Encoding*> search(std::vector<uint32_t> cur,
                                    const std::vector<const Encoding*>& list, const Encoding& right,
                                    Cancel& cancel, size_t maxSteps = 4) {
    std::vector<const Encoding*> steps;
    const std::function<void()> cf = [&] { cancel(); };
    uint64_t score = badness(cur);
    std::vector<uint32_t> next, next2, best, bestPartial;
    while (steps.size() < maxSteps && score > 0) {
        const Encoding* took = nullptr;
        const Encoding* took2 = nullptr;
        const Encoding* partial = nullptr;
        uint64_t bestScore = score, partialScore = score;
        size_t left = 0;
        for (const Encoding* w : list) {
            cancel();
            if (!step(cur, *w, right, next, &left, cf)) continue;
            uint64_t s = badness(next);
            if (left == 0 && s < bestScore) {
                bestScore = s;
                took = w;
                best = next;
            } else if (left > 0 && s < partialScore) {
                partialScore = s;
                partial = w;
                bestPartial = next;
            }
        }
        if (!took && steps.size() + 2 <= maxSteps) {
            size_t left2 = 0;
            // Clean steps only: each stops at its first broken spot
            for (const Encoding* w : list) {
                cancel();
                if (!step(cur, *w, right, next, &left, cf, nullptr, true)) continue;
                for (const Encoding* w2 : list) {
                    if (!step(next, *w2, right, next2, &left2, cf, nullptr, true)) continue;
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
        if (!took && partial) {
            took = partial;
            best.swap(bestPartial);
            bestScore = partialScore;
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

// The whole fix, resumable (fix 1): the badness before, the search, each step taken in pieces,
// the badness after, each in parts of about `budget` characters, so the op can run it a slice at
// a time. A long text (past kSample) has its steps chosen on its start and taken on the whole,
// which keeps them only when its badness falls; the whole is never searched (30 MB of random
// Windows-1252 searched whole took 102 s, past any cancel). A chosen Wrong encoding (task 159)
// first takes one clean step over the whole text, in pieces, whatever the badness; when it isn't
// clean, the rule above with one step at most, the clean step's reason kept for the words
class Fixer {
public:
    // `wrong` empty: Auto's list; one encoding: chosen
    Fixer(std::vector<uint32_t> cps, std::vector<const Encoding*> wrong, const Encoding& right);
    // About `budget` characters of work more: true when done. `cancel` may throw
    bool run(size_t budget, const std::function<void()>& cancel);
    // Once done
    Fixed take();

private:
    enum class Phase { Clean, Before, Search, Replay, After, Done };
    Phase phase_ = Phase::Before;
    std::vector<uint32_t> orig_, cur_;
    std::vector<const Encoding*> list_, steps_;
    const Encoding* right_;
    size_t pos_ = 0, at_ = 0, left_ = 0;
    uint64_t before_ = 0, after_ = 0;
    bool long_ = false;
    bool chosen_ = false, cleanTaken_ = false;
    std::string why_;
    std::vector<uint32_t> next_;
    std::unique_ptr<Stepper> stepper_;
};

template <class Cancel>
Fixed fix(const std::vector<uint32_t>& cps, const std::vector<const Encoding*>& wrong,
          const Encoding& right, Cancel&& cancel) {
    Fixer f(cps, wrong, right);
    const std::function<void()> cf = [&] { cancel(); };
    while (!f.run(static_cast<size_t>(-1), cf)) {
    }
    return f.take();
}

} // namespace bineye::text::mojibake
