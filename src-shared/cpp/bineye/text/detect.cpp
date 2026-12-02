#include "text/detect.h"

#include "text/codec.h"
#include "text/stats.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>

namespace bineye::text::detect {

namespace {

using namespace stats;

struct Unit {
    uint32_t cp;
    uint8_t bytes;
};

struct Collect {
    std::vector<Unit> units;
    uint64_t errors = 0;
    uint64_t lastErrorEnd = 0, offset = 0;
    const Decoder* d = nullptr;
    uint64_t prev = 0;
    void codePoint(uint32_t cp) {
        uint64_t at = d->offset();
        units.push_back({cp, static_cast<uint8_t>(std::min<uint64_t>(at - prev, 255))});
        prev = at;
    }
    void invalid(const uint8_t*, size_t n, uint64_t at) {
        ++errors;
        lastErrorEnd = at + n;
        prev = d->offset();
    }
};

bool hasBom(const uint8_t* p, size_t n, const char*& id, size_t& len) {
    auto starts = [&](std::initializer_list<uint8_t> b) {
        return n >= b.size() && std::memcmp(p, b.begin(), b.size()) == 0;
    };
    if (starts({0x00, 0x00, 0xFE, 0xFF})) return id = "utf-32be", len = 4, true;
    if (starts({0xFF, 0xFE, 0x00, 0x00})) return id = "utf-32le", len = 4, true;
    if (starts({0xEF, 0xBB, 0xBF})) return id = "utf-8", len = 3, true;
    if (starts({0xFE, 0xFF})) return id = "utf-16be", len = 2, true;
    if (starts({0xFF, 0xFE})) return id = "utf-16le", len = 2, true;
    return false;
}

std::string pct(double x) {
    return std::to_string(static_cast<int>(std::lround(100.0 * x))) + " %";
}

bool commonPunct(uint32_t c) {
    static const uint32_t list[] = {
        0xA1,   0xAB,   0xB7,   0xBB,   0xBF,   0x2013, 0x2014, 0x2018, 0x2019, 0x201A, 0x201C,
        0x201D, 0x201E, 0x2026, 0x3001, 0x3002, 0x300C, 0x300D, 0x300E, 0x300F, 0x3010, 0x3011,
        0x30FB, 0xFF01, 0xFF08, 0xFF09, 0xFF0C, 0xFF0E, 0xFF1A, 0xFF1B, 0xFF1F, 0x055D, 0x060C,
        0x061B, 0x061F, 0x05BE, 0x0387, 0x0E2F, 0x0E46, 0x0E5A, 0x0E5B};
    for (uint32_t x : list)
        if (x == c) return true;
    return false;
}

struct Reading {
    const Encoding* e;
    std::vector<Unit> units;
    int score = 0;
    double raw = 0;    // before rounding: the ranking's, so a small difference still ranks
    uint64_t hash = 0; // of the text, so equal texts are found without comparing them whole
    std::string why;
    std::vector<const Encoding*> same; // encodings whose text is this one's
};

// A reading's score and its words
void score(Reading& r, bool wide) {
    // The main script: the one most non-ASCII letters are in
    uint64_t byScript[static_cast<size_t>(Script::Count)] = {};
    uint64_t letters = 0, chars = 0;
    for (const Unit& u : r.units) {
        if (u.cp < 0x80 && !wide) continue;
        ++chars;
        if (attrOf(u.cp).cls == Cls::Letter) {
            ++letters;
            ++byScript[static_cast<size_t>(attrOf(u.cp).script)];
        }
    }
    Script main = Script::Other;
    for (size_t s = 1; s < static_cast<size_t>(Script::Count); ++s)
        if (byScript[s] > byScript[static_cast<size_t>(main)]) main = static_cast<Script>(s);
    // A Latin reading whose letters are mostly past ASCII: no Latin-script language writes that
    // (Russian read as Windows-1252). Past half of them, its letters count for less, nothing at
    // three quarters
    uint64_t asciiLetters = 0;
    for (const Unit& u : r.units)
        if (u.cp < 0x80 && attrOf(u.cp).script == Script::Latin) ++asciiLetters;
    uint64_t latinPast = byScript[static_cast<size_t>(Script::Latin)];
    double latinShare =
        latinPast + asciiLetters ? static_cast<double>(latinPast) / (latinPast + asciiLetters) : 0;
    double latinWeight = latinShare <= 0.5 ? 1 : std::max(0.0, 1 - 4 * (latinShare - 0.5));
    auto latinLetter = [](uint32_t cp) {
        return attrOf(cp).script == Script::Latin && attrOf(cp).cls == Cls::Letter;
    };
    double total = 0, bytes = 0;
    uint64_t han = 0, hanCommon = 0, hangul = 0, hangulCommon = 0, breaks = 0, bad = 0;
    uint64_t mixed = 0, lowStarts = 0, casedStarts = 0;
    uint32_t prevCp = 0;
    // A sentence starts at the text's start and after . ! ? and a space or a line break
    bool sentence = true, stop = false;
    for (size_t i = 0; i < r.units.size(); ++i) {
        const Unit& u = r.units[i];
        uint32_t c = u.cp;
        bool ascii = c < 0x80;
        if (c == '.' || c == '!' || c == '?') {
            stop = true;
        } else if (c == ' ' || c == '\n' || c == '\r') {
            if (stop) sentence = true;
            stop = false;
        } else if (attrOf(c).cls == Cls::Letter) {
            stop = false;
        }
        bool starts = false;
        if (attrOf(c).cls == Cls::Letter) {
            starts = sentence;
            sentence = false;
        }
        if (ascii && !wide) {
            // ASCII is the same in every reading but its control bytes, which no text has
            bool control =
                c < 0x20 && c != '\t' && c != '\n' && c != '\r' && c != 0x0C && c != 0x1B;
            if (control) {
                total -= 1;
                bytes += 1;
                ++bad;
            }
            prevCp = c;
            continue;
        }
        double v = 0;
        Cls k = attrOf(c).cls;
        Script s = attrOf(c).script;
        if (ascii) {
            // UTF-16 and UTF-32: ASCII's text is text, its controls but tab and newlines aren't
            v = (c >= 0x20 && c < 0x7F) || c == '\t' || c == '\n' || c == '\r' ? 0.5 : -1;
        } else if (k == Cls::Letter) {
            if (s == Script::Han) {
                ++han;
                bool common = commonHan(c);
                hanCommon += common;
                v = common ? 1 : 0.1;
            } else if (s == Script::Hangul && c >= 0xAC00 && c <= 0xD7A3) {
                ++hangul;
                bool common = commonHangul(c);
                hangulCommon += common;
                v = common ? 1 : 0.1;
            } else if (c >= 0xFF61 && c <= 0xFF9F) {
                v = 0.2;
            } else {
                v = s == main || s == Script::Other ? 1 : -0.5;
                if (s == Script::Latin) v *= latinWeight;
            }
            // A letter of another script inside a Latin word (French read as Windows-1256), or
            // against a digit (gb18030's four-byte codes read as Windows-1251: Ѓ0Ѓ9)
            auto digit = [](uint32_t cp) { return cp >= '0' && cp <= '9'; };
            if (s != Script::Latin && s != Script::Other && s != Script::Han &&
                ((i > 0 && (latinLetter(r.units[i - 1].cp) || digit(r.units[i - 1].cp))) ||
                 (i + 1 < r.units.size() &&
                  (latinLetter(r.units[i + 1].cp) || digit(r.units[i + 1].cp))))) {
                v = -1;
                ++mixed;
            }
            // A sentence that starts in lower case (Hebrew read as Windows-1251)
            if (starts && attrOf(c).kase != Case::Neither) {
                ++casedStarts;
                if (attrOf(c).kase == Case::Lower) ++lowStarts;
            }
        } else if (k == Cls::Mark || k == Cls::Space) {
            v = 0.5;
        } else if (k == Cls::Number) {
            v = (c >= 0xFF10 && c <= 0xFF19) || (c >= 0x660 && c <= 0x669) ? 0.5 : -0.5;
        } else if (k == Cls::Punct) {
            v = commonPunct(c) ? 0.5 : 0;
        } else if (k == Cls::Symbol) {
            bool currency = c == 0x20AC || c == 0xA3 || c == 0xA5 || c == 0xA2 || c == 0x20A9;
            bool common = c == 0xA9 || c == 0xAE || c == 0xB0 || c == 0x2122;
            v = currency || common ? 0 : -0.5;
        } else if (k == Cls::Format) {
            v = 0;
        } else {
            v = -1;
            ++bad;
        }
        if (attrOf(c).kase == Case::Upper && attrOf(prevCp).kase == Case::Lower) {
            v -= 1;
            ++breaks;
        }
        total += v * u.bytes;
        bytes += u.bytes;
        prevCp = c;
    }
    double mean = bytes > 0 ? total / bytes : 1;
    r.raw = 50 * (1 + std::clamp(mean, -1.0, 1.0));
    r.score = static_cast<int>(std::lround(r.raw));
    // Most sentences starting in lower case: a cased script that isn't the text's
    bool lowerText = casedStarts >= 2 && lowStarts * 2 > casedStarts;
    if (lowerText) {
        r.raw = std::max(0.0, r.raw - 25);
        r.score = std::max(0, r.score - 25);
    }
    // The words
    std::string w = "no errors; ";
    if (chars == 0) {
        w += "nothing outside ASCII";
    } else {
        w += pct(static_cast<double>(letters) / static_cast<double>(chars)) + " letters";
        uint64_t mainCount = byScript[static_cast<size_t>(main)];
        if (letters > 0) {
            if (mainCount == letters)
                w += std::string(", all ") + scriptName(main);
            else
                w += ", " + pct(static_cast<double>(mainCount) / static_cast<double>(letters)) +
                     " " + scriptName(main);
        }
        if (han > 0)
            w += "; " + pct(static_cast<double>(hanCommon) / static_cast<double>(han)) +
                 " of the Han common";
        if (hangul > 0)
            w += "; " + pct(static_cast<double>(hangulCommon) / static_cast<double>(hangul)) +
                 " of the Hangul common";
        if (breaks > 0) w += "; " + std::to_string(breaks) + " case breaks";
        if (mixed > 0)
            w += "; " + std::to_string(mixed) + " letters inside words of another script or digits";
        if (lowerText)
            w += "; " + std::to_string(lowStarts) + " of " + std::to_string(casedStarts) +
                 " sentences start in lower case";
        if (main == Script::Latin && latinWeight < 1)
            w += "; " + pct(latinShare) + " of the Latin letters past ASCII";
        if (bad > 0) w += "; " + std::to_string(bad) + " controls, private use or unassigned";
    }
    r.why = w;
}

bool sameText(const Reading& a, const Reading& b) {
    if (a.hash != b.hash || a.units.size() != b.units.size()) return false;
    for (size_t i = 0; i < a.units.size(); ++i)
        if (a.units[i].cp != b.units[i].cp) return false;
    return true;
}

Candidate decided(const char* id, std::string why) {
    Candidate c;
    c.encoding = findEncoding(id);
    c.score = 100;
    c.why = std::move(why);
    return c;
}

} // namespace

bool isPlainUtf8(const uint8_t* bytes, size_t size, bool truncated) {
    if (!size) return false;
    struct Check {
        bool valid = true;
        void codePoint(uint32_t cp) {
            if ((cp < 32 && cp != '\t' && cp != '\r' && cp != '\n') || (cp >= 0x7f && cp <= 0x9f))
                valid = false;
        }
        void invalid(const uint8_t*, size_t, uint64_t) { valid = false; }
    } check;
    Decoder decoder(*findEncoding("utf-8"));
    decoder.push(bytes, size, check);
    if (!truncated) decoder.end(check);
    return check.valid;
}

int preferred(const Encoding& e) {
    static const char* order[] = {"utf-8",        "windows-1252", "windows-1251", "windows-1250",
                                  "shift_jis",    "gbk",          "big5",         "euc-kr",
                                  "windows-1253", "windows-1254", "windows-1255", "windows-1256",
                                  "windows-1257", "windows-874",  "euc-jp",       "gb18030",
                                  "iso-2022-jp",  "koi8-r",       "koi8-u",       "windows-1258",
                                  "utf-16le",     "utf-16be"};
    for (size_t i = 0; i < sizeof order / sizeof order[0]; ++i)
        if (std::strcmp(order[i], e.id) == 0) return static_cast<int>(i);
    // The others in the table's order, after these
    for (size_t i = 0; i < encodingCount(); ++i)
        if (&encodingAt(i) == &e) return 100 + static_cast<int>(i);
    return 1000;
}

Result detect(const uint8_t* p, size_t n, bool truncated) {
    Result res;
    n = std::min(n, kWindow);
    // 1. A BOM decides
    const char* bomId = nullptr;
    size_t bomLen = 0;
    if (hasBom(p, n, bomId, bomLen)) {
        res.candidates.push_back(decided(bomId, std::string("a ") + findEncoding(bomId)->name +
                                                    " byte order mark at the start"));
        return res;
    }
    // Text has no zero bytes: where there are some, UTF-16 and UTF-32 are looked for first (their
    // ASCII and much of the BMP are bytes below 0x80, valid UTF-8 too)
    bool hasZero = std::memchr(p, 0, n) != nullptr;
    auto utf8 = [&]() -> bool {
        // 2. Valid UTF-8: with non-ASCII, UTF-8; ASCII only, UTF-8 too
        {
            const Encoding& u8 = *findEncoding("utf-8");
            Decoder d(u8);
            Collect c;
            c.d = &d;
            d.push(p, n, c);
            // A sequence cut by the window isn't an error
            if (!truncated) d.end(c);
            bool ascii = true;
            uint64_t multi = 0, controls = 0;
            bool escape = false;
            for (size_t i = 0; i < n; ++i) {
                ascii = ascii && p[i] < 0x80;
                if (p[i] < 0x20 && p[i] != '\t' && p[i] != '\n' && p[i] != '\r' && p[i] != 0x0C &&
                    p[i] != 0x1B)
                    ++controls;
                // ISO-2022-JP's escapes: ESC $ @, ESC $ B, ESC ( J, ESC ( I
                if (p[i] == 0x1B && i + 2 < n &&
                    ((p[i + 1] == '$' && (p[i + 2] == '@' || p[i + 2] == 'B')) ||
                     (p[i + 1] == '(' && (p[i + 2] == 'J' || p[i + 2] == 'I'))))
                    escape = true;
            }
            // ASCII with control bytes isn't text (UTF-16 of Thai is bytes below 0x80 too)
            if (ascii && controls * 100 > n) return false;
            if (ascii && escape) {
                const Encoding& j = *findEncoding("iso-2022-jp");
                Decoder dj(j);
                Collect cj;
                cj.d = &dj;
                dj.push(p, n, cj);
                if (!truncated) dj.end(cj);
                if (cj.errors == 0) {
                    res.candidates.push_back(
                        decided("iso-2022-jp", "7-bit, with ISO-2022-JP's escape sequences"));
                    return true;
                }
            }
            for (const Unit& u : c.units) multi += u.cp >= 0x80;
            if (c.errors == 0) {
                if (ascii) {
                    res.candidates.push_back(decided(
                        "utf-8", "ASCII only: any ASCII-compatible encoding reads it the same"));
                } else {
                    res.candidates.push_back(decided(
                        "utf-8",
                        "valid UTF-8, " + std::to_string(multi) + " characters past ASCII"));
                }
                return true;
            }
        }
        return false;
    };
    if (!hasZero && utf8()) return res;
    // 3. UTF-32 and UTF-16 by their zero bytes
    {
        uint64_t zeros[4] = {}, total = 0;
        for (size_t i = 0; i < n; ++i)
            if (p[i] == 0) {
                ++zeros[i % 4];
                ++total;
            }
        auto clean = [&](const char* id) {
            const Encoding& e = *findEncoding(id);
            Decoder d(e);
            Collect c;
            c.d = &d;
            d.push(p, n, c);
            if (!truncated) d.end(c);
            return c.errors == 0;
        };
        if (n >= 8 && (n % 4 == 0 || truncated)) {
            // UTF-32 of the BMP: each unit's top byte zero (LE: its fourth, BE: its first), and
            // the next one too but for a few
            uint64_t units = n / 4;
            if (zeros[3] * 10 >= units * 9 && zeros[2] * 2 >= units && clean("utf-32le")) {
                res.candidates.push_back(
                    decided("utf-32le", "no byte order mark; the zero bytes of UTF-32 LE (" +
                                            pct(static_cast<double>(zeros[3]) / units) +
                                            " of the units' last bytes)"));
                return res;
            }
            if (zeros[0] * 10 >= units * 9 && zeros[1] * 2 >= units && clean("utf-32be")) {
                res.candidates.push_back(
                    decided("utf-32be", "no byte order mark; the zero bytes of UTF-32 BE (" +
                                            pct(static_cast<double>(zeros[0]) / units) +
                                            " of the units' first bytes)"));
                return res;
            }
        }
        uint64_t odd = zeros[1] + zeros[3], even = zeros[0] + zeros[2];
        if (n >= 4 && total * 20 >= n && (n % 2 == 0 || truncated)) {
            if (odd * 10 >= total * 9 && clean("utf-16le")) {
                res.candidates.push_back(decided(
                    "utf-16le", "no byte order mark; " + pct(static_cast<double>(odd) / total) +
                                    " of the zero bytes are second in their unit (UTF-16 LE)"));
                return res;
            }
            if (even * 10 >= total * 9 && clean("utf-16be")) {
                res.candidates.push_back(decided(
                    "utf-16be", "no byte order mark; " + pct(static_cast<double>(even) / total) +
                                    " of the zero bytes are first in their unit (UTF-16 BE)"));
                return res;
            }
        }
    }
    if (hasZero && utf8()) return res;
    // No encoding reads it as text: UTF-8's reading, with its errors, score 0, and why in words
    auto noReading = [&](std::string why) -> Result& {
        const Encoding& u8 = *findEncoding("utf-8");
        Decoder d(u8);
        Collect c;
        c.d = &d;
        d.push(p, n, c);
        if (!truncated) d.end(c);
        Candidate cand;
        cand.encoding = &u8;
        cand.score = 0;
        cand.errors = c.errors;
        cand.why = std::move(why);
        res.candidates.push_back(cand);
        res.weak = true;
        return res;
    };
    // A control character: below U+0020 but tab, line feed, carriage return, form feed and escape
    auto control = [](uint32_t cp) {
        return cp < 0x20 && cp != 0x09 && cp != 0x0A && cp != 0x0D && cp != 0x0C && cp != 0x1B;
    };
    // 4. Every encoding that reads it without an error, scored. A reading with control characters
    //    in more than 1 % of its characters isn't text (a binary input; 2. says the same
    //    of ASCII), as one with an error isn't: the scores weigh only the characters past ASCII, so
    //    without this a binary's best would be a weak single-byte page
    std::vector<Reading> readings;
    bool controlled = false;
    for (size_t i = 0; i < encodingCount(); ++i) {
        const Encoding& e = encodingAt(i);
        if (e.kind == Kind::Utf8) continue;
        bool wide = e.kind == Kind::Utf16le || e.kind == Kind::Utf16be || e.kind == Kind::Utf32le ||
                    e.kind == Kind::Utf32be;
        Decoder d(e);
        Collect c;
        c.d = &d;
        d.push(p, n, c);
        if (!truncated) d.end(c);
        if (c.errors) continue;
        uint64_t controls = 0;
        for (const Unit& u : c.units) controls += control(u.cp);
        if (controls * 100 > c.units.size()) {
            controlled = true;
            continue;
        }
        Reading r;
        r.e = &e;
        r.units = std::move(c.units);
        uint64_t h = 1469598103934665603ull;
        for (const Unit& u : r.units) h = (h ^ u.cp) * 1099511628211ull;
        r.hash = h;
        score(r, wide);
        readings.push_back(std::move(r));
    }
    if (readings.empty()) {
        // Nothing reads it as text: UTF-8's reading, with its errors
        Result& r = noReading("");
        uint64_t bytes = 0;
        for (size_t i = 0; i < n; ++i) bytes += control(p[i]);
        r.candidates.back().why =
            controlled ? pct(static_cast<double>(bytes) / static_cast<double>(n)) +
                             " control bytes: not text (each encoding that reads it without an "
                             "error reads control characters)"
                       : std::to_string(r.candidates.back().errors) +
                             " errors: no encoding reads it without one";
        return res;
    }
    // Best first; equal scores by the preference order
    std::stable_sort(readings.begin(), readings.end(), [](const Reading& a, const Reading& b) {
        if (a.raw != b.raw) return a.raw > b.raw;
        return preferred(*a.e) < preferred(*b.e);
    });
    // Equal texts are one reading: the others are named in the first one's words
    std::vector<Reading> merged;
    for (Reading& r : readings) {
        bool found = false;
        for (Reading& m : merged) {
            if (m.raw == r.raw && sameText(m, r)) {
                m.same.push_back(r.e);
                found = true;
                break;
            }
        }
        if (!found) merged.push_back(std::move(r));
    }
    for (Reading& m : merged) {
        if (m.same.empty()) continue;
        std::string names;
        for (size_t k = 0; k < m.same.size(); ++k) {
            if (k) names += ", ";
            names += m.same[k]->name;
        }
        m.why += "; the same text as " + names;
    }
    res.tie = merged.size() > 1 && merged[1].raw == merged[0].raw;
    res.weak =
        merged[0].score < 60 || (merged.size() > 1 && merged[0].score - merged[1].score <= 2);
    if (res.tie)
        merged[0].why += "; a tie with " + std::string(merged[1].e->name);
    else if (res.weak)
        merged[0].why += "; a weak best";
    for (Reading& m : merged) {
        Candidate c;
        c.encoding = m.e;
        c.score = m.score;
        c.why = std::move(m.why);
        res.candidates.push_back(std::move(c));
        for (const Encoding* s : m.same) {
            Candidate d;
            d.encoding = s;
            d.score = m.score;
            d.why = std::string("the same text as ") + m.e->name;
            res.candidates.push_back(std::move(d));
        }
    }
    return res;
}

} // namespace bineye::text::detect
