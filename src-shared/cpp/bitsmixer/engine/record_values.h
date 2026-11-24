#pragma once
// A record's matches as a list (task 131; bitsmixer-lists.md 3): Query's Values output and a pin's
// list type (an array's items). Every item becomes the item type the user picked:
//
// - text: a string's text; a number or a bool as JSON writes it; an XML or HTML node's
//   string-value (its text, its descendants' joined); a null, an object or an array has no single
//   text and doesn't fit;
// - number: a number as JSON writes it, read by the one number reader (core/number.h) with a dot
//   and no group separator; a string, or a markup node's string-value, read with the chosen
//   decimal mark and group separator. As applies to both;
// - bool: true or false; a markup node whose string-value is "true" or "false" (XML's and HTML's
//   values are all text);
// - bytes: the match's own range in the source, its quotes and escapes kept: the list shares the
//   source as its payload (list::kSource), so the page shows each item where it is.
//
// An item that doesn't fit stops the list, naming the match, unless Skip leaves it out: the list's
// trailer counts the skipped and says where the first one was.
#include "record/item_text.h"
#include "record/record.h"

#include "core/chunk_sink.h"
#include "engine/list.h"
#include "core/number.h"

#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace bineye::bitsmixer {

struct ValuesOptions {
    ValueType type = ValueType::Text;
    number::Options number;
    bool skip = false;
};

// Why a match doesn't fit: "itemKind" ({found, want}), or one of the number reader's errors
// (number.h), with the values for its message
struct ValuesMisfit {
    std::string why;
    std::vector<std::pair<std::string, std::string>> values;
};

class ValuesWriter {
public:
    ValuesWriter(const record::Reader& r, Store& store, ChunkSink& out, const ValuesOptions& o);
    // The next match: its item, and for an XML or HTML node its string-value. False when it doesn't
    // fit and Skip is off (`why` says why); a skipped match is counted and left out
    bool add(const record::Item& it, const std::string* markupText, ValuesMisfit& why);
    // The index and the trailer
    void finish();
    uint64_t matches() const { return matches_; }
    uint64_t skipped() const { return skipped_; }

private:
    bool convert(const record::Item& it, const std::string* markupText, std::vector<uint8_t>& value,
                 ValuesMisfit& why);
    const record::Reader& r_;
    ChunkSink& out_;
    ValuesOptions o_;
    std::unique_ptr<list::Builder> builder_;
    uint64_t matches_ = 0, skipped_ = 0, firstSkipped_ = 0;
};

} // namespace bineye::bitsmixer
