#include "text/mojibake.h"

#include "text/codec.h"
#include "text/stats.h"

#include <algorithm>
#include <mutex>

namespace bm::text::mojibake {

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

struct Collect {
    std::vector<uint32_t>* out;
    bool bad = false;
    void codePoint(uint32_t cp) { out->push_back(cp); }
    void invalid(const uint8_t*, size_t, uint64_t) { bad = true; }
};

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

uint64_t badness(const std::vector<uint32_t>& cps) {
    using namespace stats;
    const Pairs& p = pairs();
    uint64_t bad = 0;
    for (size_t i = 0; i < cps.size(); ++i) {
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

bool step(const std::vector<uint32_t>& cps, const Encoding& wrong, const Encoding& right,
          std::vector<uint32_t>& out) {
    std::vector<uint8_t> bytes;
    bytes.reserve(cps.size() + cps.size() / 2);
    Encoder en(wrong);
    uint8_t b[8];
    bool high = false;
    for (uint32_t cp : cps) {
        bool ok = true;
        uint32_t reported = cp;
        size_t n = en.encode(cp, b, ok, reported);
        if (!ok) return false;
        for (size_t i = 0; i < n; ++i) {
            if (b[i] >= 0x80) high = true;
            bytes.push_back(b[i]);
        }
    }
    size_t n = en.finish(b);
    bytes.insert(bytes.end(), b, b + n);
    // Only ASCII: every reading gives it back as it is
    if (!high) return false;
    out.clear();
    out.reserve(cps.size());
    Decoder d(right);
    Collect c{&out};
    d.push(bytes.data(), bytes.size(), c);
    d.end(c);
    return !c.bad && out != cps;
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
    return s;
}

} // namespace bm::text::mojibake
