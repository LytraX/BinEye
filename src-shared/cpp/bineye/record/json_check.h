#pragma once
// A JSON text checked and nothing kept: Parse JSON's tokenizer (JsonIndexer, the JSON dialect)
// reads it whole, so a host that only asks "is this one JSON value?" has the engine's reader, not
// one of its own. C++17, with no engine type in sight: the desktop host (C++17) includes it, and
// links the engine's library for it.
#include <cstdint>
#include <string_view>

namespace bineye::record {

// True when `bytes` are one JSON value by RFC 8259, in UTF-8 (8.1), nested at most `maxDepth`
// deep, with only white space around it. As JSON.parse reads a text: NaN, Infinity, single quotes,
// comments and trailing commas are refused, and so is a byte order mark (JSON.parse sees U+FEFF,
// which isn't JSON's white space); a lone surrogate escaped (`\ud800`) is a string like any other.
bool isStrictJson(std::string_view bytes, uint32_t maxDepth = 512);

// True when `bytes` are UTF-8: no lone continuation byte, overlong form, surrogate, code point past
// U+10FFFF or character cut short
bool isUtf8(std::string_view bytes);

} // namespace bineye::record
