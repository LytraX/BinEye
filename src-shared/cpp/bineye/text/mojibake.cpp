#include "text/mojibake.h"

#include "text/codec.h"
#include "text/stats.h"

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <functional>
#include <mutex>

namespace bineye::text::mojibake {

namespace {

// The characters the single-byte pages of Auto's list give UTF-8's lead bytes (C2 to F4) and
// continuation bytes (80 to BF): a lead's character right before a continuation's is a pair. Not
// a continuation that is a letter of a script but Latin: the DOS Greek and Cyrillic pages (737,
// 866) have their alphabets there, and clean Greek or Russian would be full of pairs; what they
// make of UTF-8 has box drawings instead, which count on their own
struct Pairs {
    std::vector<uint32_t> leads, conts; // sorted
};

const Pairs& pairs() {
    static Pairs p;
    static std::once_flag once;
    std::call_once(once, [] {
        for (const Encoding* e : autoWrong()) {
            if (e->kind != Kind::SingleByte) continue;
            for (int b = 0x80; b <= 0xF4; ++b) {
                uint32_t cp = e->upper ? e->upper[b - 0x80] : static_cast<uint32_t>(b);
                if (cp == 0xFFFD) continue;
                if (b >= 0xC2) p.leads.push_back(cp);
                bool foreignLetter = stats::classOf(cp) == stats::Cls::Letter &&
                                     stats::scriptOf(cp) != stats::Script::Latin &&
                                     stats::scriptOf(cp) != stats::Script::Other;
                if (b <= 0xBF && !foreignLetter) p.conts.push_back(cp);
            }
        }
        for (auto* v : {&p.leads, &p.conts}) {
            std::sort(v->begin(), v->end());
            v->erase(std::unique(v->begin(), v->end()), v->end());
        }
    });
    return p;
}

bool has(const std::vector<uint32_t>& v, uint32_t cp) {
    return std::binary_search(v.begin(), v.end(), cp);
}

} // namespace

const std::vector<const Encoding*>& autoWrong() {
    static const std::vector<const Encoding*> list = [] {
        std::vector<const Encoding*> v;
        for (const char* id :
             {"windows-1252", "iso-8859-1",   "windows-1250", "windows-1251", "windows-1253",
              "windows-1254", "windows-1255", "windows-1256", "windows-1257", "windows-1258",
              "windows-874",  "ibm437",       "ibm850",       "ibm852",       "ibm866",
              "ibm737",       "ibm869",       "shift_jis",    "gbk",          "big5"}) {
            if (const Encoding* e = findEncoding(id)) v.push_back(e);
        }
        return v;
    }();
    return list;
}

uint64_t badness(const std::vector<uint32_t>& cps, const std::function<void()>& cancel) {
    uint64_t bad = 0;
    for (size_t at = 0; at < cps.size(); at += 1u << 16) {
        if (cancel && at) cancel();
        bad += badnessRange(cps, at, std::min(cps.size(), at + (1u << 16)));
    }
    return bad;
}

uint64_t badnessRange(const std::vector<uint32_t>& cps, size_t from, size_t to) {
    using namespace stats;
    const Pairs& p = pairs();
    uint64_t bad = 0;
    for (size_t i = from; i < to; ++i) {
        uint32_t c = cps[i];
        if (c < 0x80) continue;
        if (c == 0xFFFD) {
            bad += 4;
            continue;
        }
        if (c <= 0x9F) {
            bad += 3;
        } else {
            Cls k = classOf(c);
            if (k == Cls::Private || k == Cls::Unassigned) bad += 2;
        }
        if (i > 0 && has(p.conts, c) && has(p.leads, cps[i - 1])) bad += 2;
        if (c >= 0xFF61 && c <= 0xFF9F) bad += 1;
        // Box drawings and blocks: what the DOS pages make of UTF-8
        if (c >= 0x2500 && c <= 0x259F) bad += 1;
        Script s = scriptOf(c);
        if (s == Script::Han && !commonHan(c)) bad += 1;
        // A letter of another script inside a Latin word (caf茅, manhรฃ)
        if (s != Script::Latin && s != Script::Other && classOf(c) == Cls::Letter) {
            auto latinLetter = [&](size_t j) {
                return scriptOf(cps[j]) == Script::Latin && classOf(cps[j]) == Cls::Letter;
            };
            if ((i > 0 && latinLetter(i - 1)) || (i + 1 < cps.size() && latinLetter(i + 1)))
                bad += 2;
        }
        if (i > 0 && caseOf(c) == Case::Upper && caseOf(cps[i - 1]) == Case::Lower) bad += 1;
    }
    return bad;
}

namespace {

// What the right encoding's decoder gives for a run's bytes, in order: code points and error units
struct Event {
    uint32_t cp = 0;
    uint64_t off = 0; // an error unit's first byte in the run
    uint32_t len = 0; // its bytes
    bool error = false;
};

struct Events {
    std::vector<Event>* v;
    void codePoint(uint32_t cp) { v->push_back({cp, 0, 0, false}); }
    void invalid(const uint8_t*, size_t n, uint64_t off) {
        v->push_back({0, off, static_cast<uint32_t>(n), true});
    }
};

// One run of characters the wrong encoding holds (src, each one's bytes ending at ends[i]), read
// back with the right encoding. A stretch that comes back cleanly is taken; one that doesn't is
// left as it was. Stretches are cut where a character's bytes and the decoder's units end at the
// same byte: a group of characters whose bytes hold an error unit is kept as it was, character
// for character; any other group is what the right encoding reads (fix 1).
bool fixRun(const uint32_t* src, size_t nsrc, const std::vector<uint8_t>& bytes,
            const std::vector<uint64_t>& ends, const Encoding& right, std::vector<uint32_t>& out,
            std::vector<uint8_t>& kept, size_t keptBase, const std::function<void()>& cancel,
            std::vector<uint8_t>* outKept, bool clean) {
    // Per character written: 1 when it's the input's own, left as it was
    auto mark = [&](size_t n, uint8_t v) {
        if (outKept) outKept->insert(outKept->end(), n, v);
    };
    if (nsrc == 0) return true;
    std::vector<Event> ev;
    ev.reserve(nsrc);
    Decoder d(right);
    Events sink{&ev};
    for (size_t at = 0; at < bytes.size(); at += 1u << 16) {
        d.push(bytes.data() + at, std::min<size_t>(1u << 16, bytes.size() - at), sink);
        if (cancel) cancel();
    }
    d.end(sink);
    bool anyError = std::any_of(ev.begin(), ev.end(), [](const Event& e) { return e.error; });
    // Only a clean reading wanted: a broken stretch ends it
    if (clean && anyError) return false;
    // Each unit's last byte: a code point's bytes are its own in the right encoding (checked
    // against the run's bytes); where they can't be told (ISO-2022-JP's escapes, a mapping that
    // doesn't encode back), the run is one stretch: read back whole when it has no error, else
    // left as it was
    std::vector<uint64_t> unitEnd;
    unitEnd.reserve(ev.size());
    bool known = right.kind != Kind::Iso2022Jp;
    uint64_t pos = 0;
    for (size_t i = 0; known && i < ev.size(); ++i) {
        const Event& e = ev[i];
        if (e.error) {
            if (e.off != pos) known = false;
            pos += e.len;
        } else {
            uint8_t b[8];
            size_t n = encodeCodePoint(right, e.cp, b);
            if (n == 0 || pos + n > bytes.size() || std::memcmp(b, bytes.data() + pos, n) != 0)
                known = false;
            pos += n;
        }
        unitEnd.push_back(pos);
    }
    if (!known || pos != bytes.size() || unitEnd.empty()) {
        if (!anyError) {
            size_t from = out.size();
            for (const Event& e : ev) out.push_back(e.cp);
            mark(out.size() - from, 0);
            bool same = out.size() - from == nsrc &&
                        std::equal(out.begin() + static_cast<long>(from), out.end(), src);
            if (!same)
                std::fill(kept.begin() + static_cast<long>(keptBase),
                          kept.begin() + static_cast<long>(keptBase + nsrc), 2);
            return true;
        }
        out.insert(out.end(), src, src + nsrc);
        mark(nsrc, 1);
        std::fill(kept.begin() + static_cast<long>(keptBase),
                  kept.begin() + static_cast<long>(keptBase + nsrc), 1);
        return true;
    }
    size_t si = 0, ui = 0;
    while (si < nsrc) {
        size_t s0 = si, u0 = ui;
        uint64_t a = ends[si], b = unitEnd[ui];
        while (a != b) {
            if (a < b)
                a = ends[++si];
            else
                b = unitEnd[++ui];
        }
        bool err = false;
        for (size_t k = u0; k <= ui; ++k) err = err || ev[k].error;
        if (err) {
            out.insert(out.end(), src + s0, src + si + 1);
            mark(si + 1 - s0, 1);
            std::fill(kept.begin() + static_cast<long>(keptBase + s0),
                      kept.begin() + static_cast<long>(keptBase + si + 1), 1);
        } else {
            size_t from = out.size();
            for (size_t k = u0; k <= ui; ++k) out.push_back(ev[k].cp);
            mark(out.size() - from, 0);
            // A stretch the reading changed: a place fixed
            bool same = out.size() - from == si + 1 - s0 &&
                        std::equal(out.begin() + static_cast<long>(from), out.end(), src + s0);
            if (!same)
                std::fill(kept.begin() + static_cast<long>(keptBase + s0),
                          kept.begin() + static_cast<long>(keptBase + si + 1), 2);
        }
        ++si;
        ++ui;
    }
    return true;
}

} // namespace

Stepper::Stepper(const std::vector<uint32_t>& cps, const Encoding& wrong, const Encoding& right,
                 bool clean)
    : cps_(&cps), wrong_(&wrong), right_(&right), clean_(clean), kept_(cps.size(), 0) {
    out_.reserve(cps.size());
    // In pieces only where a cut after an ASCII character changes nothing: the wrong encoding
    // writes it as that byte and has no state (not ISO-2022-JP, not UTF-16 or UTF-32), and the
    // right one reads that byte as a unit of its own that ends any sequence before it (UTF-8, a
    // single-byte page); else the step is one piece
    auto asciiByte = [](const Encoding& e) {
        return e.kind != Kind::Iso2022Jp && e.kind != Kind::Utf16le && e.kind != Kind::Utf16be &&
               e.kind != Kind::Utf32le && e.kind != Kind::Utf32be;
    };
    pieces_ = asciiByte(wrong) && (right.kind == Kind::Utf8 || right.kind == Kind::SingleByte);
}

bool Stepper::run(size_t budget, const std::function<void()>& cancel,
                  std::vector<uint8_t>* outKept) {
    const std::vector<uint32_t>& cps = *cps_;
    if (done_) return true;
    size_t end = cps.size();
    if (pieces_ && budget < cps.size() - pos_) {
        end = pos_ + std::max<size_t>(budget, 1);
        // Right after an ASCII character
        while (end < cps.size() && cps[end - 1] >= 0x80) ++end;
    }
    std::vector<uint8_t> bytes;
    std::vector<uint64_t> ends;
    size_t runStart = pos_;
    Encoder en(*wrong_);
    uint8_t b[8];
    // A run ends at a character the wrong encoding can't hold (it stays as it was) and at the
    // piece's end: its bytes are read back on their own
    auto flush = [&](size_t endIndex) -> bool {
        bool whole = true;
        if (endIndex > runStart) {
            size_t n = en.finish(b);
            bytes.insert(bytes.end(), b, b + n);
            ends.back() = bytes.size();
            // A run's ends count from the run's first byte
            whole = fixRun(cps.data() + runStart, endIndex - runStart, bytes, ends, *right_, out_,
                           kept_, runStart, cancel, outKept, clean_);
        }
        bytes.clear();
        ends.clear();
        en = Encoder(*wrong_);
        return whole;
    };
    for (size_t i = pos_; i < end; ++i) {
        if (cancel && (i & 0xFFFF) == 0xFFFF) cancel();
        bool ok = true;
        uint32_t reported = cps[i];
        size_t n = en.encode(cps[i], b, ok, reported);
        if (!ok) {
            // Only a clean reading wanted: a character the wrong encoding can't hold ends it
            if (clean_) {
                failed_ = done_ = true;
                brokenFrom_ = i;
                brokenTo_ = i + 1;
                return true;
            }
            flush(i);
            out_.push_back(cps[i]);
            if (outKept) outKept->push_back(1);
            kept_[i] = 1;
            runStart = i + 1;
            continue;
        }
        for (size_t k = 0; k < n; ++k) {
            if (b[k] >= 0x80) high_ = true;
            bytes.push_back(b[k]);
        }
        ends.push_back(bytes.size());
    }
    if (!flush(end)) {
        failed_ = done_ = true;
        brokenFrom_ = runStart;
        brokenTo_ = end;
        return true;
    }
    pos_ = end;
    if (pos_ < cps.size()) return false;
    done_ = true;
    return true;
}

bool Stepper::result(std::vector<uint32_t>& out, size_t* left) {
    if (!done_ || failed_) return false;
    // Only ASCII: every reading gives it back as it is
    if (!high_ || out_ == *cps_) return false;
    // The places: runs of characters left as they were. And how much each side weighs: the
    // characters left, and the characters read back as another text
    size_t places = 0, leftChars = 0, fixedChars = 0;
    for (size_t i = 0; i < kept_.size(); ++i) {
        if (kept_[i] == 1 && (i == 0 || kept_[i - 1] != 1)) ++places;
        leftChars += kept_[i] == 1;
        fixedChars += kept_[i] == 2;
    }
    // A reading whose broken spots outweigh what it fixes isn't this text's (fix 1): the text
    // stays as it was
    if (leftChars > fixedChars) return false;
    if (left) *left = places;
    out.swap(out_);
    return true;
}

bool step(const std::vector<uint32_t>& cps, const Encoding& wrong, const Encoding& right,
          std::vector<uint32_t>& out, size_t* left, const std::function<void()>& cancel,
          std::vector<uint8_t>* outKept, bool clean) {
    out.clear();
    if (outKept) outKept->clear();
    Stepper s(cps, wrong, right, clean);
    while (!s.run(1u << 16, cancel, outKept)) {
    }
    return s.result(out, left);
}

namespace {

// A character in words: “Ω” (U+03A9); a control character by its code point only
std::string quoted(uint32_t cp) {
    char u[16];
    std::snprintf(u, sizeof u, "U+%04X", static_cast<unsigned>(cp));
    if (cp < 0x20 || (cp >= 0x7F && cp < 0xA0)) return u;
    uint8_t b[4];
    size_t n = utf8Of(cp, b);
    return "“" + std::string(reinterpret_cast<const char*>(b), n) + "” (" + u + ")";
}

struct FirstError {
    bool found = false;
    uint64_t off = 0;
    size_t len = 0;
    void codePoint(uint32_t) {}
    void invalid(const uint8_t*, size_t n, uint64_t at) {
        if (found) return;
        found = true;
        off = at;
        len = n;
    }
};

} // namespace

// The first spot in the characters [from, to) that doesn't read back cleanly, in words (task 159)
static std::string whyRange(const std::vector<uint32_t>& cps, size_t from, size_t to,
                            const Encoding& wrong, const Encoding& right,
                            const std::function<void()>& cancel) {
    Encoder en(wrong);
    std::vector<uint8_t> bytes;
    std::vector<uint64_t> ends; // per character: the end of its bytes
    uint8_t b[8];
    for (size_t i = from; i < to; ++i) {
        if (cancel && (i & 0xFFFF) == 0xFFFF) cancel();
        bool ok = true;
        uint32_t reported = cps[i];
        size_t n = en.encode(cps[i], b, ok, reported);
        if (!ok)
            return "character " + std::to_string(i + 1) + ", " + quoted(cps[i]) + ", isn't in " +
                   shortName(wrong);
        bytes.insert(bytes.end(), b, b + n);
        ends.push_back(bytes.size());
    }
    size_t n = en.finish(b);
    bytes.insert(bytes.end(), b, b + n);
    if (!ends.empty()) ends.back() = bytes.size();
    Decoder d(right);
    FirstError e;
    for (size_t at = 0; at < bytes.size(); at += 1u << 16) {
        d.push(bytes.data() + at, std::min<size_t>(1u << 16, bytes.size() - at), e);
        if (cancel) cancel();
    }
    d.end(e);
    if (!e.found || ends.empty()) return "";
    size_t k =
        static_cast<size_t>(std::upper_bound(ends.begin(), ends.end(), e.off) - ends.begin());
    if (k >= ends.size()) k = ends.size() - 1;
    std::string hex;
    for (size_t j = 0; j < e.len && e.off + j < bytes.size(); ++j) {
        char h[4];
        std::snprintf(h, sizeof h, "%s%02X", j ? " " : "", bytes[static_cast<size_t>(e.off + j)]);
        hex += h;
    }
    return "character " + std::to_string(from + k + 1) + ", " + quoted(cps[from + k]) +
           (e.off + e.len <= ends[k] ? ", gives " : ", starts ") + hex + " in " + shortName(wrong) +
           ", which " + shortName(right) + " doesn't read";
}

Fixer::Fixer(std::vector<uint32_t> cps, std::vector<const Encoding*> wrong, const Encoding& right)
    : orig_(std::move(cps)),
      list_(wrong.empty() ? autoWrong() : std::move(wrong)),
      right_(&right),
      chosen_(list_.size() == 1) {
    if (chosen_) phase_ = Phase::Clean;
}

bool Fixer::run(size_t budget, const std::function<void()>& cancel) {
    budget = std::max<size_t>(budget, 1);
    switch (phase_) {
    case Phase::Clean: {
        // A chosen Wrong encoding (task 159): one step over the whole text, taken when it reads
        // back cleanly, whatever the badness says
        if (!stepper_) stepper_ = std::make_unique<Stepper>(orig_, *list_[0], *right_, true);
        if (!stepper_->run(budget, cancel)) return false;
        size_t left = 0;
        cleanTaken_ = stepper_->result(next_, &left);
        auto broken = stepper_->broken();
        stepper_.reset();
        if (cleanTaken_) {
            cur_.swap(next_);
            steps_ = {list_[0]};
            left_ = 0;
        } else if (broken.second > broken.first) {
            // Its first broken spot in words, from the run it stopped in
            why_ = whyRange(orig_, broken.first, broken.second, *list_[0], *right_, cancel);
        }
        phase_ = Phase::Before;
        return false;
    }
    case Phase::Before: {
        size_t to = std::min(orig_.size(), pos_ + std::min(budget, orig_.size() - pos_));
        before_ += badnessRange(orig_, pos_, to);
        pos_ = to;
        if (pos_ < orig_.size()) return false;
        if (cleanTaken_) {
            pos_ = 0;
            after_ = 0;
            phase_ = Phase::After;
            return false;
        }
        if (before_ == 0) {
            phase_ = Phase::Done;
            return true;
        }
        phase_ = Phase::Search;
        return false;
    }
    case Phase::Search: {
        long_ = orig_.size() > kSample;
        if (long_) {
            // Its start, cut after a space or a line break in its second half (else at kSample)
            size_t cut = kSample;
            while (cut > kSample / 2 && orig_[cut - 1] != ' ' && orig_[cut - 1] != '\n') --cut;
            if (cut == kSample / 2) cut = kSample;
            std::vector<uint32_t> sample(orig_.begin(), orig_.begin() + static_cast<long>(cut));
            steps_ = search(std::move(sample), list_, *right_, cancel, chosen_ ? 1 : 4);
        } else {
            steps_ = search(orig_, list_, *right_, cancel, chosen_ ? 1 : 4);
        }
        if (steps_.empty()) {
            after_ = before_;
            phase_ = Phase::Done;
            return true;
        }
        cur_ = orig_;
        at_ = 0;
        phase_ = Phase::Replay;
        return false;
    }
    case Phase::Replay: {
        if (!stepper_) stepper_ = std::make_unique<Stepper>(cur_, *steps_[at_], *right_);
        if (!stepper_->run(budget, cancel)) return false;
        size_t left = 0;
        bool ok = stepper_->result(next_, &left);
        stepper_.reset();
        if (!ok) {
            // A long text the start's steps don't hold on: as it was
            steps_.clear();
            cur_.clear();
            after_ = before_;
            phase_ = Phase::Done;
            return true;
        }
        cur_.swap(next_);
        left_ = left;
        if (++at_ < steps_.size()) return false;
        pos_ = 0;
        after_ = 0;
        phase_ = Phase::After;
        return false;
    }
    case Phase::After: {
        size_t to = std::min(cur_.size(), pos_ + std::min(budget, cur_.size() - pos_));
        after_ += badnessRange(cur_, pos_, to);
        pos_ = to;
        if (pos_ < cur_.size()) return false;
        // A long text keeps its start's steps only when its whole comes out better (a chosen
        // encoding's clean step is kept whatever: task 159)
        if (long_ && !cleanTaken_ && after_ >= before_) {
            steps_.clear();
            cur_.clear();
            after_ = before_;
            left_ = 0;
        }
        phase_ = Phase::Done;
        return true;
    }
    case Phase::Done:
        return true;
    }
    return true;
}

Fixed Fixer::take() {
    Fixed f;
    f.before = before_;
    f.after = before_ == 0 ? 0 : after_;
    f.steps = steps_;
    f.left = steps_.empty() ? 0 : left_;
    f.cps = steps_.empty() ? std::move(orig_) : std::move(cur_);
    f.chosen = chosen_;
    if (steps_.empty()) f.why = why_;
    return f;
}

std::string shortName(const Encoding& e) {
    std::string n = e.name;
    size_t open = n.rfind('(');
    size_t close = n.rfind(')');
    if (open != std::string::npos && close != std::string::npos && close > open + 1)
        return n.substr(open + 1, close - open - 1);
    return n;
}

std::string describe(const Fixed& f, const Encoding& right) {
    auto places = [&](std::string s) {
        // The places the last step left as they were (fix 1): never completed, never guessed
        if (f.left == 1)
            s += "; 1 place left as it was";
        else if (f.left > 1)
            s += "; " + std::to_string(f.left) + " places left as they were";
        return s;
    };
    if (f.chosen) {
        // Task 159: the user named the pair, so the words name the step
        if (f.steps.empty()) return f.why.empty() ? "nothing to fix" : "nothing fixed: " + f.why;
        return places("read as " + shortName(*f.steps[0]) + ", now " + shortName(right));
    }
    if (f.steps.empty()) return "nothing to fix";
    std::string s = shortName(right) + " read as ";
    size_t i = 0;
    bool first = true;
    while (i < f.steps.size()) {
        size_t j = i;
        while (j < f.steps.size() && f.steps[j] == f.steps[i]) ++j;
        size_t times = j - i;
        if (!first) s += ", then as ";
        s += shortName(*f.steps[i]);
        if (times == 2)
            s += ", twice";
        else if (times > 2)
            s += ", " + std::to_string(times) + " times";
        first = false;
        i = j;
    }
    return places(s);
}

std::string whyNotClean(const std::vector<uint32_t>& cps, const Encoding& wrong,
                        const Encoding& right, const std::function<void()>& cancel) {
    return whyRange(cps, 0, cps.size(), wrong, right, cancel);
}

} // namespace bineye::text::mojibake
