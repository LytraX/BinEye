#pragma once

#include <cstddef>
#include <cstdint>

namespace bineye::byteUnits {

// Each unit is at most eight bytes. Assembly and truncation use unsigned arithmetic.
inline uint64_t read(const uint8_t* bytes, size_t size, bool littleEndian) {
    uint64_t value = 0;
    for (size_t i = 0; i < size; ++i) {
        value = (value << 8) | bytes[littleEndian ? size - 1 - i : i];
    }
    return value;
}

inline void write(uint8_t* bytes, size_t size, bool littleEndian, uint64_t value) {
    for (size_t i = 0; i < size; ++i) {
        bytes[littleEndian ? i : size - 1 - i] = static_cast<uint8_t>(value);
        value >>= 8;
    }
}

} // namespace bineye::byteUnits
