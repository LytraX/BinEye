#include "text/stats.h"

#include "text/unicode.h"

#include <algorithm>

namespace bineye::text::stats {

namespace {

#include "text/text_stats.inc"

constexpr size_t kRuns = sizeof(kClassRuns) / sizeof(kClassRuns[0]);
constexpr size_t kFar = sizeof(kCommonHanFar) / sizeof(kCommonHanFar[0]);

bool in(uint32_t cp, uint32_t a, uint32_t b) {
    return cp >= a && cp <= b;
}

} // namespace

Cls classOf(uint32_t cp) {
    if (cp > 0x10FFFF) return Cls::Unassigned;
    // The last run that starts at or before cp
    const uint32_t* it = std::upper_bound(kClassRuns, kClassRuns + kRuns, (cp << 4) | 0xF);
    return static_cast<Cls>(*(it - 1) & 0xF);
}

Script scriptOf(uint32_t cp) {
    if (cp < 0x80) {
        return (in(cp, 'A', 'Z') || in(cp, 'a', 'z')) ? Script::Latin : Script::Other;
    }
    if (in(cp, 0xC0, 0x24F)) return cp == 0xD7 || cp == 0xF7 ? Script::Other : Script::Latin;
    if (in(cp, 0x370, 0x3FF) || in(cp, 0x1F00, 0x1FFF)) return Script::Greek;
    if (in(cp, 0x400, 0x52F) || in(cp, 0x2DE0, 0x2DFF) || in(cp, 0xA640, 0xA69F))
        return Script::Cyrillic;
    if (in(cp, 0x530, 0x58F)) return Script::Armenian;
    if (in(cp, 0x590, 0x5FF) || in(cp, 0xFB1D, 0xFB4F)) return Script::Hebrew;
    if (in(cp, 0x600, 0x6FF) || in(cp, 0x750, 0x77F) || in(cp, 0x8A0, 0x8FF) ||
        in(cp, 0xFB50, 0xFDFF) || in(cp, 0xFE70, 0xFEFF))
        return Script::Arabic;
    if (in(cp, 0xE00, 0xE7F)) return Script::Thai;
    if (in(cp, 0x1E00, 0x1EFF) || in(cp, 0x2C60, 0x2C7F) || in(cp, 0xA720, 0xA7FF) ||
        in(cp, 0xFF21, 0xFF3A) || in(cp, 0xFF41, 0xFF5A))
        return Script::Latin;
    if (in(cp, 0x1100, 0x11FF) || in(cp, 0x3130, 0x318F) || in(cp, 0xAC00, 0xD7AF) ||
        in(cp, 0xFFA0, 0xFFDC))
        return Script::Hangul;
    if (in(cp, 0x3040, 0x30FF) || in(cp, 0x31F0, 0x31FF) || in(cp, 0xFF66, 0xFF9F))
        return Script::Kana;
    if (in(cp, 0x2E80, 0x2FDF) || cp == 0x3005 || cp == 0x3007 || in(cp, 0x3021, 0x3029) ||
        in(cp, 0x3400, 0x4DBF) || in(cp, 0x4E00, 0x9FFF) || in(cp, 0xF900, 0xFAFF) ||
        in(cp, 0x20000, 0x3134F))
        return Script::Han;
    return Script::Other;
}

const char* scriptName(Script s) {
    switch (s) {
    case Script::Latin:
        return "Latin";
    case Script::Greek:
        return "Greek";
    case Script::Cyrillic:
        return "Cyrillic";
    case Script::Armenian:
        return "Armenian";
    case Script::Hebrew:
        return "Hebrew";
    case Script::Arabic:
        return "Arabic";
    case Script::Thai:
        return "Thai";
    case Script::Han:
        return "Han";
    case Script::Kana:
        return "kana";
    case Script::Hangul:
        return "Hangul";
    default:
        return "other";
    }
}

bool commonHan(uint32_t cp) {
    if (in(cp, 0x4E00, 0x9FFF)) {
        uint32_t i = cp - 0x4E00;
        return (kCommonHan[i >> 3] >> (i & 7)) & 1;
    }
    return std::binary_search(kCommonHanFar, kCommonHanFar + kFar, cp);
}

bool commonHangul(uint32_t cp) {
    if (!in(cp, 0xAC00, 0xD7A3)) return false;
    uint32_t i = cp - 0xAC00;
    return (kCommonHangul[i >> 3] >> (i & 7)) & 1;
}

Case caseOf(uint32_t cp) {
    Script s = scriptOf(cp);
    if (s != Script::Latin && s != Script::Greek && s != Script::Cyrillic && s != Script::Armenian)
        return Case::Neither;
    uint32_t m[3];
    if (unicode::map(cp, unicode::Case::Lower, m) == 1 && m[0] != cp) return Case::Upper;
    if (unicode::map(cp, unicode::Case::Upper, m) >= 1 && m[0] != cp) return Case::Lower;
    return Case::Neither;
}

Attr attrOf(uint32_t cp) {
    struct Slot {
        uint32_t cp = 0xFFFFFFFF;
        Attr a{};
    };
    thread_local Slot cache[4096];
    Slot& s = cache[cp & 4095];
    if (s.cp != cp) {
        s.cp = cp;
        s.a = Attr{classOf(cp), scriptOf(cp), caseOf(cp)};
    }
    return s.a;
}

} // namespace bineye::text::stats
