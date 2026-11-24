#include "text/cjk.h"

#include <algorithm>
#include <array>
#include <mutex>
#include <utility>
#include <vector>

namespace bineye::text::cjk {

namespace {

struct CompactIndex {
    const char* name;
    uint32_t pointers;
    const uint8_t* data;
    size_t size;
};

#include "text/cjk_tables.inc"

constexpr size_t kIndexCount = sizeof(kIndexes) / sizeof(kIndexes[0]);
constexpr size_t kRangeCount = sizeof(kGbRangePointers) / sizeof(kGbRangePointers[0]);

// The compact form (gen-tables.ts, packIndex): per pointer, zigzag(delta) + 1 as a varint, 0: none
std::vector<int32_t> expand(const CompactIndex& c) {
    std::vector<int32_t> out(c.pointers, -1);
    size_t at = 0;
    int64_t prev = 0;
    for (uint32_t p = 0; p < c.pointers && at < c.size; ++p) {
        uint64_t z = 0;
        int shift = 0;
        for (;;) {
            uint8_t b = c.data[at++];
            z |= static_cast<uint64_t>(b & 0x7F) << shift;
            if (b < 0x80 || at >= c.size) break;
            shift += 7;
        }
        if (z == 0) continue;
        z -= 1;
        int64_t d = (z & 1) ? -static_cast<int64_t>((z + 1) / 2) : static_cast<int64_t>(z / 2);
        prev += d;
        out[p] = static_cast<int32_t>(prev);
    }
    return out;
}

} // namespace

const Table& table(Index ix) {
    static std::array<std::vector<int32_t>, kIndexCount> data;
    static std::array<Table, kIndexCount> tables;
    static std::array<std::once_flag, kIndexCount> once;
    size_t i = static_cast<size_t>(ix);
    std::call_once(once[i], [&] {
        data[i] = expand(kIndexes[i]);
        tables[i] = Table{data[i].data(), static_cast<uint32_t>(data[i].size())};
    });
    return tables[i];
}

void Reverse::build(const Table& t, uint32_t from, uint32_t skipFrom, uint32_t skipTo,
                    const uint32_t* last, size_t lastCount) {
    bmp_.assign(0x10000, 0);
    std::vector<Far> far;
    auto isLast = [&](uint32_t cp) {
        for (size_t k = 0; k < lastCount; ++k)
            if (last[k] == cp) return true;
        return false;
    };
    for (uint32_t p = from; p < t.pointers; ++p) {
        if (p >= skipFrom && p <= skipTo) continue;
        int32_t cp = t.cps[p];
        if (cp < 0) continue;
        uint32_t c = static_cast<uint32_t>(cp);
        if (c < 0x10000) {
            if (bmp_[c] == 0 || isLast(c)) bmp_[c] = static_cast<uint16_t>(p + 1);
        } else {
            auto it = std::find_if(far.begin(), far.end(), [&](const Far& f) { return f.cp == c; });
            if (it == far.end())
                far.push_back({c, p});
            else if (isLast(c))
                it->pointer = p;
        }
    }
    std::sort(far.begin(), far.end(), [](const Far& a, const Far& b) { return a.cp < b.cp; });
    far_ = std::move(far);
}

int32_t Reverse::pointer(uint32_t cp) const {
    if (cp < 0x10000) return static_cast<int32_t>(bmp_[cp]) - 1;
    auto it = std::lower_bound(far_.begin(), far_.end(), cp,
                               [](const Far& f, uint32_t c) { return f.cp < c; });
    return it != far_.end() && it->cp == cp ? static_cast<int32_t>(it->pointer) : -1;
}

const Reverse& reverse(Back b) {
    static std::array<Reverse, 5> rev;
    static std::array<std::once_flag, 5> once;
    size_t i = static_cast<size_t>(b);
    std::call_once(once[i], [&] {
        constexpr uint32_t none = 0xFFFFFFFF;
        switch (b) {
        case Back::Jis0208:
            rev[i].build(table(Index::Jis0208), 0, none, none, nullptr, 0);
            break;
        case Back::ShiftJis:
            // index Shift_JIS pointer: jis0208 without pointers 8272 to 8835
            rev[i].build(table(Index::Jis0208), 0, 8272, 8835, nullptr, 0);
            break;
        case Back::Gb18030:
            rev[i].build(table(Index::Gb18030), 0, none, none, nullptr, 0);
            break;
        case Back::Big5: {
            // index Big5 pointer: no pointer below (0xA1 - 0x81) * 157 (the HKSCS extensions), and
            // the last pointer for these six
            static const uint32_t last[] = {0x2550, 0x255E, 0x2561, 0x256A, 0x5341, 0x5345};
            rev[i].build(table(Index::Big5), (0xA1 - 0x81) * 157, none, none, last, 6);
            break;
        }
        case Back::EucKr:
            rev[i].build(table(Index::EucKr), 0, none, none, nullptr, 0);
            break;
        }
    });
    return rev[i];
}

uint32_t gbRangesCodePoint(uint32_t pointer) {
    if ((pointer > 39419 && pointer < 189000) || pointer > 1237575) return 0xFFFFFFFF;
    if (pointer == 7457) return 0xE7C7;
    // The last range whose pointer is at or below it
    const uint32_t* end = kGbRangePointers + kRangeCount;
    const uint32_t* it = std::upper_bound(kGbRangePointers, end, pointer);
    size_t k = static_cast<size_t>(it - kGbRangePointers) - 1;
    return kGbRangeCodePoints[k] + pointer - kGbRangePointers[k];
}

uint32_t gbRangesPointer(uint32_t cp) {
    if (cp == 0xE7C7) return 7457;
    const uint32_t* end = kGbRangeCodePoints + kRangeCount;
    const uint32_t* it = std::upper_bound(kGbRangeCodePoints, end, cp);
    size_t k = static_cast<size_t>(it - kGbRangeCodePoints) - 1;
    return kGbRangePointers[k] + cp - kGbRangeCodePoints[k];
}

uint32_t katakana(uint32_t i) {
    return i < 63 ? kKatakana[i] : 0xFFFD;
}

uint16_t gb18030Side(uint32_t cp) {
    switch (cp) {
    case 0xE78D:
        return 0xA6D9;
    case 0xE78E:
        return 0xA6DA;
    case 0xE78F:
        return 0xA6DB;
    case 0xE790:
        return 0xA6DC;
    case 0xE791:
        return 0xA6DD;
    case 0xE792:
        return 0xA6DE;
    case 0xE793:
        return 0xA6DF;
    case 0xE794:
        return 0xA6EC;
    case 0xE795:
        return 0xA6ED;
    case 0xE796:
        return 0xA6F3;
    case 0xE81E:
        return 0xFE59;
    case 0xE826:
        return 0xFE61;
    case 0xE82B:
        return 0xFE66;
    case 0xE82C:
        return 0xFE67;
    case 0xE832:
        return 0xFE6D;
    case 0xE843:
        return 0xFE7E;
    case 0xE854:
        return 0xFE90;
    case 0xE864:
        return 0xFEA0;
    default:
        return 0;
    }
}

size_t compactBytes() {
    size_t n = 0;
    for (const CompactIndex& c : kIndexes) n += c.size;
    return n;
}

} // namespace bineye::text::cjk
