// Unicode for the text ops (task 132): unicode.h says what's here.
#include "text/unicode.h"

#include <algorithm>
#include <iterator>
#include <vector>

namespace bineye::unicode {
namespace {

struct CpRange {
    uint32_t first, last;
};
struct CaseRun {
    uint32_t first;
    uint16_t count;
    uint8_t stride;
    int32_t delta;
};
struct CaseSpecial {
    uint32_t cp;
    uint8_t which, n;
    uint32_t out[3];
};

#include "text/unicode_tables.inc"

template <size_t N>
bool inRanges(const CpRange (&t)[N], uint32_t cp) {
    auto it = std::upper_bound(std::begin(t), std::end(t), cp,
                               [](uint32_t c, const CpRange& r) { return c < r.first; });
    if (it == std::begin(t)) return false;
    --it;
    return cp <= it->last;
}

template <size_t N>
bool inRuns(const CaseRun (&t)[N], uint32_t cp, uint32_t& out) {
    auto it = std::upper_bound(std::begin(t), std::end(t), cp,
                               [](uint32_t c, const CaseRun& r) { return c < r.first; });
    if (it == std::begin(t)) return false;
    --it;
    uint32_t k = cp - it->first;
    if (k % it->stride || k / it->stride >= it->count) return false;
    out = static_cast<uint32_t>(static_cast<int64_t>(cp) + it->delta);
    return true;
}

bool searchedSpecial(uint32_t cp, uint8_t which, uint32_t out[3], int& n) {
    auto it = std::lower_bound(std::begin(kCaseSpecial), std::end(kCaseSpecial), cp,
                               [](const CaseSpecial& s, uint32_t c) { return s.cp < c; });
    for (; it != std::end(kCaseSpecial) && it->cp == cp; ++it) {
        if (it->which != which) continue;
        for (int i = 0; i < it->n; ++i) out[i] = it->out[i];
        n = it->n;
        return true;
    }
    return false;
}

uint32_t searchedMap(uint32_t cp, uint8_t which) {
    uint32_t m = cp;
    bool found = which == 0   ? inRuns(kLower, cp, m)
                 : which == 1 ? inRuns(kTitle, cp, m)
                              : inRuns(kUpper, cp, m);
    return found ? m : cp;
}

// The Basic Multilingual Plane's facts in flat tables, made from the sorted ones on first use
// (about 1 MiB): a lookup a code point there, no search. Past it, the sorted tables are searched
enum : uint8_t {
    kFCased = 1,
    kFIgnorable = 2,
    kFWord = 4,
    kFWhite = 8,
    kFSpecial = 16,
    kFLetter = 32
};
struct Bmp {
    std::vector<uint8_t> flags;
    std::vector<int32_t> delta[4]; // lower, title, upper, fold
    Bmp() : flags(0x10000, 0) {
        for (auto& d : delta) d.assign(0x10000, 0);
        auto mark = [&](const CpRange* b, const CpRange* e, uint8_t f) {
            for (; b != e; ++b)
                for (uint32_t c = b->first; c <= b->last && c < 0x10000; ++c) flags[c] |= f;
        };
        mark(std::begin(kCased), std::end(kCased), kFCased);
        mark(std::begin(kCaseIgnorable), std::end(kCaseIgnorable), kFIgnorable);
        mark(std::begin(kWordChar), std::end(kWordChar), kFWord);
        mark(std::begin(kWhiteSpace), std::end(kWhiteSpace), kFWhite);
        mark(std::begin(kLetter), std::end(kLetter), kFLetter);
        for (const CaseSpecial& s : kCaseSpecial)
            if (s.cp < 0x10000) flags[s.cp] |= kFSpecial;
        auto runs = [&](const CaseRun* b, const CaseRun* e, std::vector<int32_t>& d) {
            for (; b != e; ++b)
                for (uint32_t k = 0; k < b->count; ++k) {
                    uint32_t c = b->first + k * b->stride;
                    if (c < 0x10000) d[c] = b->delta;
                }
        };
        runs(std::begin(kLower), std::end(kLower), delta[0]);
        runs(std::begin(kTitle), std::end(kTitle), delta[1]);
        runs(std::begin(kUpper), std::end(kUpper), delta[2]);
        runs(std::begin(kFold), std::end(kFold), delta[3]);
    }
};
const Bmp& bmp() {
    static const Bmp b;
    return b;
}

} // namespace

const char* version() {
    return kUnicodeVersion;
}

bool whiteSpace(uint32_t cp) {
    if (cp < 0x80) return cp == ' ' || (cp >= 0x09 && cp <= 0x0D);
    if (cp < 0x10000) return (bmp().flags[cp] & kFWhite) != 0;
    return inRanges(kWhiteSpace, cp);
}

bool cased(uint32_t cp) {
    if (cp < 0x10000) return (bmp().flags[cp] & kFCased) != 0;
    return inRanges(kCased, cp);
}

bool caseIgnorable(uint32_t cp) {
    if (cp < 0x10000) return (bmp().flags[cp] & kFIgnorable) != 0;
    return inRanges(kCaseIgnorable, cp);
}

bool wordChar(uint32_t cp) {
    if (cp == 0x27 || cp == 0x2019) return true;
    if (cp < 0x80) return (cp >= '0' && cp <= '9') || ((cp | 0x20) >= 'a' && (cp | 0x20) <= 'z');
    if (cp < 0x10000) return (bmp().flags[cp] & kFWord) != 0;
    return inRanges(kWordChar, cp);
}

bool letter(uint32_t cp) {
    if (cp < 0x80) return (cp | 0x20) >= 'a' && (cp | 0x20) <= 'z';
    if (cp < 0x10000) return (bmp().flags[cp] & kFLetter) != 0;
    return inRanges(kLetter, cp);
}

int map(uint32_t cp, Case to, uint32_t out[3]) {
    if (cp < 0x80) {
        uint32_t c = cp;
        if (to == Case::Lower) {
            if (c >= 'A' && c <= 'Z') c += 32;
        } else if (c >= 'a' && c <= 'z') {
            c -= 32;
        }
        out[0] = c;
        return 1;
    }
    auto which = static_cast<uint8_t>(to);
    int n = 1;
    if (cp < 0x10000) {
        const Bmp& b = bmp();
        if ((b.flags[cp] & kFSpecial) && searchedSpecial(cp, which, out, n)) return n;
        out[0] = static_cast<uint32_t>(static_cast<int64_t>(cp) + b.delta[which][cp]);
        return 1;
    }
    if (searchedSpecial(cp, which, out, n)) return n;
    out[0] = searchedMap(cp, which);
    return 1;
}

uint32_t fold(uint32_t cp) {
    if (cp < 0x80) return cp >= 'A' && cp <= 'Z' ? cp + 32 : cp;
    if (cp < 0x10000) return static_cast<uint32_t>(static_cast<int64_t>(cp) + bmp().delta[3][cp]);
    uint32_t m = cp;
    return inRuns(kFold, cp, m) ? m : cp;
}

Decoded decode(const uint8_t* p, size_t n) {
    Decoded d;
    uint8_t b = p[0];
    if (b < 0x80) {
        d.cp = b;
        d.valid = true;
        return d;
    }
    int len;
    uint32_t cp, min;
    if (b >= 0xC2 && b <= 0xDF) {
        len = 2, cp = b & 0x1F, min = 0x80;
    } else if (b >= 0xE0 && b <= 0xEF) {
        len = 3, cp = b & 0x0F, min = 0x800;
    } else if (b >= 0xF0 && b <= 0xF4) {
        len = 4, cp = b & 0x07, min = 0x10000;
    } else {
        d.cp = b;
        return d;
    }
    if (n < static_cast<size_t>(len)) {
        d.cp = b;
        return d;
    }
    for (int i = 1; i < len; ++i) {
        if ((p[i] & 0xC0) != 0x80) {
            d.cp = b;
            return d;
        }
        cp = (cp << 6) | (p[i] & 0x3F);
    }
    if (cp < min || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) {
        d.cp = b;
        return d;
    }
    d.cp = cp;
    d.len = len;
    d.valid = true;
    return d;
}

int encode(uint32_t cp, uint8_t out[4]) {
    if (cp < 0x80) {
        out[0] = static_cast<uint8_t>(cp);
        return 1;
    }
    if (cp < 0x800) {
        out[0] = static_cast<uint8_t>(0xC0 | (cp >> 6));
        out[1] = static_cast<uint8_t>(0x80 | (cp & 0x3F));
        return 2;
    }
    if (cp < 0x10000) {
        out[0] = static_cast<uint8_t>(0xE0 | (cp >> 12));
        out[1] = static_cast<uint8_t>(0x80 | ((cp >> 6) & 0x3F));
        out[2] = static_cast<uint8_t>(0x80 | (cp & 0x3F));
        return 3;
    }
    out[0] = static_cast<uint8_t>(0xF0 | (cp >> 18));
    out[1] = static_cast<uint8_t>(0x80 | ((cp >> 12) & 0x3F));
    out[2] = static_cast<uint8_t>(0x80 | ((cp >> 6) & 0x3F));
    out[3] = static_cast<uint8_t>(0x80 | (cp & 0x3F));
    return 4;
}

void append(std::string& s, uint32_t cp) {
    uint8_t b[4];
    int n = encode(cp, b);
    s.append(reinterpret_cast<const char*>(b), static_cast<size_t>(n));
}

std::vector<uint32_t> codePoints(const std::string& s, std::vector<bool>* bad) {
    std::vector<uint32_t> out;
    const auto* p = reinterpret_cast<const uint8_t*>(s.data());
    size_t i = 0;
    while (i < s.size()) {
        Decoded d = decode(p + i, s.size() - i);
        out.push_back(d.cp);
        if (bad) bad->push_back(!d.valid);
        i += static_cast<size_t>(d.len);
    }
    return out;
}

bool Reader::next(Decoded& d, uint64_t& offset) {
    if (pos_ >= size_) return false;
    // Keep at least 4 bytes ahead in the block, unless the value ends sooner
    if (pos_ < bufStart_ || pos_ + 4 > bufStart_ + bufLen_) {
        if (pos_ + 4 > bufStart_ + bufLen_ || pos_ < bufStart_) {
            // A block of at most 64 KiB, and no more than what's left: a short value (a list's
            // item) reads only its own bytes
            constexpr uint64_t kBlock = 64 * 1024;
            auto want = static_cast<size_t>(std::min<uint64_t>(kBlock, size_ - pos_));
            if (buf_.size() < want) buf_.resize(want);
            bufStart_ = pos_;
            bufLen_ = v_.read(pos_, want, buf_.data());
        }
    }
    size_t at = static_cast<size_t>(pos_ - bufStart_);
    d = decode(buf_.data() + at, bufLen_ - at);
    offset = pos_;
    pos_ += static_cast<uint64_t>(d.len);
    return true;
}

Decoded before(const Value& v, uint64_t end, uint64_t& start) {
    // Up to 4 bytes back: the longest sequence that starts there and ends exactly at `end`
    uint8_t b[4];
    uint64_t from = end >= 4 ? end - 4 : 0;
    size_t n = v.read(from, static_cast<size_t>(end - from), b);
    for (size_t k = n >= 4 ? 4 : n; k >= 2; --k) {
        Decoded d = decode(b + (n - k), k);
        if (d.valid && static_cast<size_t>(d.len) == k) {
            start = end - k;
            return d;
        }
    }
    Decoded d;
    d.cp = b[n - 1];
    d.valid = b[n - 1] < 0x80;
    start = end - 1;
    return d;
}

void copyRange(const Value& v, uint64_t begin, uint64_t end, ChunkSink& out) {
    uint8_t buf[16 * 1024];
    while (begin < end) {
        size_t n =
            v.read(begin, static_cast<size_t>(std::min<uint64_t>(end - begin, sizeof buf)), buf);
        if (n == 0) break;
        out.write(buf, n);
        begin += n;
    }
}

void emitRange(const Value& v, uint64_t begin, uint64_t end, ChunkSink& out) {
    if (end - begin >= 64 * 1024)
        out.appendShared(v.rope().slice(begin, end));
    else
        copyRange(v, begin, end, out);
}

} // namespace bineye::unicode
