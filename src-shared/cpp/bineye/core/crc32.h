#pragma once
// CRC-32 as ZIP uses it (ISO 3309, reflected, polynomial 0xEDB88320), sliced by 8
#include <cstddef>
#include <cstdint>

namespace bineye {

// Continues `crc` (0 to start) over p[0..n)
uint32_t crc32Update(uint32_t crc, const uint8_t* p, size_t n);

} // namespace bineye
