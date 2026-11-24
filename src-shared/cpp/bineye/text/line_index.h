#pragma once
// The text monitor's line index (UI.md, "The text monitor's line index"): the newlines in each
// 64 KiB block of a value, as a little-endian u32 per block, so the page numbers the lines of any
// block from the counts before it, and never reads the whole value. The internal ops
// text.lines.index and bytes.lines.index run it (one per input type).
//
// A newline is LF (U+000A) in the value's encoding: the byte 0x0A (UTF-8 and every single-byte
// encoding), the unit 0A 00 / 00 0A (UTF-16 LE/BE) or 0A 00 00 00 / 00 00 00 0A (UTF-32 LE/BE) at
// an offset that is a multiple of the unit. A block is a multiple of 4 bytes, so a unit never
// straddles two blocks. CR alone doesn't count (a CRLF counts once, by its LF).
#include <cstddef>
#include <cstdint>

namespace bineye::text {

constexpr uint64_t kLineBlock = 64 * 1024;

enum class LineUnit : uint8_t { Byte, Utf16le, Utf16be, Utf32le, Utf32be };

// Counts newlines over pieces of any size, from a block boundary
class LineCounter {
public:
    explicit LineCounter(LineUnit unit) : unit_(unit) {}

    // `emit(count)` is called with each block's count as the block completes
    template <class Emit>
    void push(const uint8_t* p, size_t n, Emit&& emit) {
        while (n) {
            size_t take = static_cast<size_t>(kLineBlock - pos_);
            if (take > n) take = n;
            count(p, take);
            p += take;
            n -= take;
            pos_ += take;
            if (pos_ == kLineBlock) {
                emit(count_);
                count_ = 0;
                pos_ = 0;
            }
        }
    }

    // The input ended: the last, short block's count, if it has bytes
    template <class Emit>
    void end(Emit&& emit) {
        if (pos_) emit(count_);
        pos_ = 0;
        count_ = 0;
    }

private:
    void count(const uint8_t* p, size_t n) {
        if (unit_ == LineUnit::Byte) {
            for (size_t i = 0; i < n; ++i) count_ += p[i] == 0x0A;
            return;
        }
        size_t width = unit_ == LineUnit::Utf16le || unit_ == LineUnit::Utf16be ? 2 : 4;
        size_t at = 0; // the newline unit's byte with 0x0A in it
        if (unit_ == LineUnit::Utf16be) at = 1;
        if (unit_ == LineUnit::Utf32be) at = 3;
        for (size_t i = 0; i < n; ++i) {
            uint64_t k = pos_ + i; // offset in the block
            size_t inUnit = static_cast<size_t>(k % width);
            if (inUnit == 0) unit_ok_ = true;
            uint8_t want = inUnit == at ? 0x0A : 0x00;
            if (p[i] != want) unit_ok_ = false;
            if (inUnit == width - 1 && unit_ok_) ++count_;
        }
    }

    LineUnit unit_;
    uint64_t pos_ = 0; // bytes into the current block
    uint32_t count_ = 0;
    bool unit_ok_ = true;
};

} // namespace bineye::text
