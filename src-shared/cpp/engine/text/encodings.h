#pragma once
// BitsMixer's text encodings (bitsmixer-nodes.md 1.1; ENGINE.md, "Text encodings"): the table of
// every encoding at the edges of the `text` type, generated with the page's from the standards'
// data files (scripts/bitsmixer/gen-encodings.mjs, src-shared/encodings), and streaming codecs
// for them (codec.h).
#include <cstddef>
#include <cstdint>
#include <string>

namespace bm::text {

enum class Kind : uint8_t { Utf8, Utf16le, Utf16be, Utf32le, Utf32be, SingleByte };

struct Encoding {
    const char* id;   // as documents store it: "utf-8", "windows-1253"
    const char* name; // its English name, for logs and tests (the UI has its own texts)
    Kind kind;
    // A single-byte encoding's code points for bytes 0x80 to 0xFF (0xFFFD: undefined); bytes
    // below 0x80 are ASCII in all of them. nullptr for the UTF encodings.
    const uint16_t* upper;
};

size_t encodingCount();
const Encoding& encodingAt(size_t i);
// By its id (lower case, as stored); nullptr for one this build doesn't have
const Encoding* findEncoding(const std::string& id);
bool isUtf(const Encoding& e);

// A single-byte encoding's byte for a code point (>= 0x80), or -1: a sorted reverse of its table,
// built once per encoding. The first byte wins where two bytes map to one code point.
int singleByteOf(const Encoding& e, uint32_t cp);

} // namespace bm::text
