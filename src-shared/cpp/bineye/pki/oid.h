#pragma once
// Object identifiers (X.690 8.19, 8.20): dotted text to DER content bytes and back. Arcs of any
// size (pki/bignat.h): no 64-bit cut. The first arc is 0, 1 or 2, and under 0 and 1 the second is
// 0 to 39; they share the first subidentifier (first × 40 + second). Each subidentifier is base
// 128, most significant group first, the high bit set on every byte but its last, minimal (no
// leading 0x80).
#include "pki/error.h"

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::pki {

// Dotted text (white space around it ignored) to the content bytes. Throws PkiError: empty,
// oneArc, badDotted {text}, firstArc {arc}, secondArc {first, arc}
std::vector<uint8_t> oidEncode(std::string_view text);

// Content bytes to dotted text; `relative`: a RELATIVE-OID (8.20: no first-arc rule). Throws
// PkiError: empty, nonMinimal {offset}, truncated {offset}
std::string oidDecode(const uint8_t* p, size_t n, bool relative = false);

// The DER length bytes of a length (X.690 8.1.3: short form below 128, else long form, minimal)
std::vector<uint8_t> derLength(uint64_t n);

} // namespace bineye::pki
