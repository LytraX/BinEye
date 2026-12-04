#pragma once
// Charset names, as MIME and HTTP write them (`charset=` values, RFC 2047's encoded words), to
// the encodings of text/encodings.h.
//
// The names are the WHATWG Encoding Standard's labels and the IANA Character Sets registry's names
// and aliases, for the encodings this build has, matched without regard to ASCII case. Where the
// two disagree, the encoding the name says wins over WHATWG's browser mapping: ISO-8859-1 and its
// aliases (latin1, l1, cp819...) are ISO-8859-1 itself, every byte its own code point, not
// windows-1252; ISO-8859-9 (latin5) is ISO-8859-9, not windows-1254; ISO-8859-11 is ISO-8859-11,
// not windows-874. US-ASCII and its aliases are ASCII alone: a byte past 7F isn't in it.
// ISO-8859-8-I has ISO-8859-8's bytes (the I says how to order the text, not what the bytes are).
// UTF-16 and UTF-32 are known only with their byte order in the name (utf-16le, utf-32be): the
// plain names leave it to a BOM, which an encoded word's few bytes rarely carry.
#include "text/encodings.h"

#include <optional>
#include <string_view>

namespace bineye::text {

struct Charset {
    const Encoding* encoding; // UTF-8 for US-ASCII, whose bytes past 7F are refused by the caller
    bool asciiOnly;
};

// The encoding a charset name means; nullopt for a name this build doesn't know
std::optional<Charset> charsetOf(std::string_view name);

} // namespace bineye::text
