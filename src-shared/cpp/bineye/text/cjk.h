#pragma once
// The WHATWG Encoding Standard's CJK indexes (task 135; ENGINE.md, "Text encodings"): jis0208,
// jis0212, gb18030 with its ranges, big5, euc-kr, and ISO-2022-JP's katakana. They're generated
// (scripts/bitsmixer/gen-encodings.mjs: text/cjk_tables.inc) in a compact form, and each is
// expanded on its first use, so a document that never reads a CJK encoding never pays for them. The
// encoders' reverse lookups (the standard's "index pointer" and its variants) are built on their
// first use too.
//
// The lookups return -1 for none. Each call to an index or a reverse returns the same pointer for
// the process's life; the codecs keep it (codec.h).
#include <cstddef>
#include <cstdint>
#include <vector>

namespace bineye::text::cjk {

enum class Index : uint8_t { Jis0208, Jis0212, Gb18030, Big5, EucKr };

// An index expanded: code points by pointer (-1: none)
struct Table {
    const int32_t* cps;
    uint32_t pointers;
    int32_t at(uint32_t pointer) const { return pointer < pointers ? cps[pointer] : -1; }
};
const Table& table(Index ix);

// A reverse lookup: the pointer for a code point (-1: none). BMP code points by a direct table;
// the rest (Big5's, in plane 2) by a sorted list
class Reverse {
public:
    int32_t pointer(uint32_t cp) const;
    // Built from the table, skipping pointers below `from`; the first pointer wins, but for the
    // code points of `last` (Big5's six, WHATWG's "index Big5 pointer"); Shift_JIS's skips
    // pointers 8272 to 8835 (`skipFrom`, `skipTo`)
    void build(const Table& t, uint32_t from, uint32_t skipFrom, uint32_t skipTo,
               const uint32_t* last, size_t lastCount);

    struct Far {
        uint32_t cp;
        uint32_t pointer;
    };

private:
    std::vector<uint16_t> bmp_; // pointer + 1, 0: none
    std::vector<Far> far_;      // sorted by code point
};

// The reverses the encoders use: index pointer in jis0208 (EUC-JP, ISO-2022-JP), index Shift_JIS
// pointer, index pointer in gb18030, index Big5 pointer, index pointer in euc-kr
enum class Back : uint8_t { Jis0208, ShiftJis, Gb18030, Big5, EucKr };
const Reverse& reverse(Back b);

// index gb18030 ranges code point (0xFFFFFFFF: none) and pointer
uint32_t gbRangesCodePoint(uint32_t pointer);
uint32_t gbRangesPointer(uint32_t cp);

// index ISO-2022-JP katakana: U+FF61 + i's fullwidth form (i < 63)
uint32_t katakana(uint32_t i);

// gb18030's encoder's side table (GB18030-2005's mappings of 18 Private Use code points): their two
// bytes as (first << 8 | second), or 0
uint16_t gb18030Side(uint32_t cp);

// The compact form's size and the expanded sizes, for the size report (tests)
size_t compactBytes();

} // namespace bineye::text::cjk
