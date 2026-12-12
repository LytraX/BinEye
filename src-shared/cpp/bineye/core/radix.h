#pragma once

#include <cstddef>
#include <cstdint>

namespace bineye::radix {

// The picker offers the common bases before the remaining bases in numeric order.
inline constexpr int bases[] = {2,  8,  10, 16, 3,  4,  5,  6,  7,  9,  11, 12,
                                13, 14, 15, 17, 18, 19, 20, 21, 22, 23, 24, 25,
                                26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36};
inline constexpr uint8_t separators[] = {' ', ',', ';', '\n', 0};

inline uint64_t maxValue(size_t group) {
    return UINT64_MAX >> (64 - 8 * group);
}

inline size_t digitWidth(uint64_t value, unsigned base) {
    size_t width = 0;
    do {
        ++width;
        value /= base;
    } while (value);
    return width;
}

} // namespace bineye::radix
