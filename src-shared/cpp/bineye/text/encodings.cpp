#include "text/encodings.h"

#include <algorithm>
#include <array>
#include <mutex>
#include <utility>
#include <vector>

namespace bineye::text {

namespace {

#include "text/encoding_tables.inc"

constexpr size_t kCount = sizeof(kEncodings) / sizeof(kEncodings[0]);

struct Reverse {
    std::vector<std::pair<uint16_t, uint8_t>> pairs; // (code point, byte), sorted by code point
};

Reverse buildReverse(const Encoding& e) {
    Reverse r;
    for (int i = 0; i < 128; ++i) {
        uint16_t cp = e.upper[i];
        if (cp == 0xFFFD) continue;
        r.pairs.emplace_back(cp, static_cast<uint8_t>(0x80 + i));
    }
    // A stable sort keeps the first byte first among equal code points
    std::stable_sort(r.pairs.begin(), r.pairs.end(),
                     [](const auto& a, const auto& b) { return a.first < b.first; });
    return r;
}

} // namespace

size_t encodingCount() {
    return kCount;
}

const Encoding& encodingAt(size_t i) {
    return kEncodings[i];
}

const Encoding* findEncoding(const std::string& id) {
    for (const Encoding& e : kEncodings) {
        if (id == e.id) return &e;
    }
    return nullptr;
}

bool isUtf(const Encoding& e) {
    return e.kind == Kind::Utf8 || e.kind == Kind::Utf16le || e.kind == Kind::Utf16be ||
           e.kind == Kind::Utf32le || e.kind == Kind::Utf32be;
}

bool isCjk(const Encoding& e) {
    return e.kind >= Kind::ShiftJis;
}

int singleByteOf(const Encoding& e, uint32_t cp) {
    static std::array<Reverse, kCount> reverse;
    static std::array<std::once_flag, kCount> once;
    if (!e.upper || cp > 0xFFFF) return -1;
    size_t i = static_cast<size_t>(&e - kEncodings);
    std::call_once(once[i], [&] { reverse[i] = buildReverse(e); });
    const auto& pairs = reverse[i].pairs;
    auto it = std::lower_bound(pairs.begin(), pairs.end(), cp,
                               [](const auto& p, uint32_t c) { return p.first < c; });
    if (it == pairs.end() || it->first != cp) return -1;
    return it->second;
}

} // namespace bineye::text
