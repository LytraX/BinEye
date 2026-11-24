#pragma once
// An item's text for the record's readers (task 131, moved out of BitsMixer's record_values.h
// in task 137): an XML or HTML node's string-value, and a kind's name for a message.
#include "record/record.h"

#include <string>

namespace bineye::record {

// An XML or HTML element's string-value: the text of its descendant text and CDATA nodes, in
// document order (XPath 1.0 5.2); a text, CDATA, attribute or comment node's own text
std::string markupText(const Reader& r, const Item& it);

// A kind's name for a misfit's message ("an object", "null")
const char* misfitKind(Kind k);

} // namespace bineye::record
