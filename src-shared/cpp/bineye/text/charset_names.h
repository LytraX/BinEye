#pragma once
// Charset names, as MIME and HTTP write them (`charset=` values, RFC 2047's encoded words), to
// the encodings of text/encodings.h, read as browsers read them (WHATWG's Encoding Standard), as
// Decode text reads its labels:
// - where WHATWG has the label, its encoding: ISO-8859-1, latin1 and US-ASCII are windows-1252 (so
//   Outlook's 92-94 are quotes, not C1 controls), ISO-8859-9 and latin5 windows-1254, TIS-620 and
//   ISO-8859-11 windows-874, UTF-16 and UCS-2 UTF-16LE;
// - IANA's other names and aliases to the encoding WHATWG gives the same charset (csGBK as GBK,
//   Latin-9 as ISO-8859-15), or this build's own where WHATWG has none;
// - Microsoft's code page names for code pages this build has (cp932 as Shift_JIS).
// Matched without regard to ASCII case. UTF-32 is known only with its byte order in the name
// (utf-32le, utf-32be): WHATWG has no UTF-32, and the plain name leaves the order to a BOM.
#include "text/encodings.h"

#include <cstddef>
#include <string_view>

namespace bineye::text {

// The encoding a charset name means; nullptr for a name this build doesn't know
const Encoding* charsetOf(std::string_view name);

// The table, for the tests: each name (lower case) and its encoding's id
size_t charsetNameCount();
std::string_view charsetNameAt(size_t i);
std::string_view charsetEncodingIdAt(size_t i);

} // namespace bineye::text
