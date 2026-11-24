#pragma once
// The text of an XML item, read from its bytes in the record (task 125; ENGINE.md, "Parse XML"):
// Parse XML keeps every node as the range it was written in, never a copy, and these read it as
// XML 1.0 says a processor gives it to an application. The record's reader (Reader::text, key)
// and XPath share them; the page has its own (xml-text.ts), held to the same vectors
// (xml-text-vectors.json).
//
// Parse XML has checked the bytes already, so these never fail: the only references left are the
// five predefined entities and character references (an entity the DTD declares is refused by the
// parser, never expanded).
#include <cstdint>
#include <string>
#include <string_view>

namespace bineye::record::xml {

// UTF-16 bytes (an XML record of a UTF-16 input) as UTF-8; a lone surrogate as U+FFFD
std::string fromUtf16(std::string_view raw, bool bigEndian);

// Character data as written (2.4, 2.7, 2.11, 4.1): references read, CDATA sections' content as it
// is, line ends (CR LF, CR) as LF. A text item's bytes, a CDATA section's, or both side by side
std::string charData(std::string_view raw);

// An attribute's value with its quotes (3.3.3): references read, line ends as LF and then every
// white space character written as one (TAB, LF) as a space; a character reference's character as
// it is. `tokens`: the DTD declares it as not CDATA, so its spaces are trimmed and collapsed
std::string attributeValue(std::string_view quoted, bool tokens);

// A comment's text (`<!--` and `-->` taken off), a processing instruction's data (after its
// target and the white space after it, `?>` taken off), line ends as LF
std::string commentText(std::string_view raw);
std::string piData(std::string_view raw);

// An item's text by its kind (record.h's Kind as a number, so this header needs nothing else):
// the above, by kind; an element's or the document's bytes as they are (its string-value is
// XPath's, which walks it)
std::string itemText(uint8_t kind, uint16_t style, uint8_t flags, std::string_view raw);
template <class K>
std::string itemText(K kind, uint16_t style, uint8_t flags, std::string_view raw) {
    return itemText(static_cast<uint8_t>(kind), style, flags, raw);
}

// The predefined entities' characters (4.6): lt gt amp apos quot; 0 for any other name
char predefined(std::string_view name);

} // namespace bineye::record::xml
