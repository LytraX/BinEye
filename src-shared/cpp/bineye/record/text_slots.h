#pragma once
// Text with slots (ENGINE.md, "Text with slots"): `user-${n}`, `${first} ${last}`. One parser and
// one substitution, shared by the Tree node's Text rows and the Template op.
//
// - A slot is `${name}`, the name an identifier: `[A-Za-z_][A-Za-z0-9_]*`.
// - `$${` is a literal `${` (the `$` that escapes it is dropped); any other `$` is itself. Read
//   from the left, the first `$${` found is the escape: `$$${a}` is `$` then the escape, the text
//   `$${a}`; `$$$${a}` is `$$${a}`.
// - A `${` with no closing `}`, or with a name that isn't an identifier, is refused, with the byte
//   offset of its `$` (SlotError).
// - The slots' names are listed once each, in the order of their first appearance: that order is
//   their ports' order.
// - Substitution puts each slot's value in as it is: escaping is the caller's, over the whole
//   result (the Tree node escapes the string as JSON once the values are in).
#include <cstddef>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::record {

// A refused text: `name` is "slotUnclosed" (a `${` with no `}`) or "slotName" (what's between the
// braces isn't an identifier); `offset` the `$`'s byte offset in the text
struct SlotError {
    std::string name;
    size_t offset = 0;
};

struct TextSlots {
    struct Piece {
        bool slot = false;
        std::string text; // a literal piece's text (its `$${` read as `${`)
        size_t index = 0; // a slot's place in `names`
    };
    std::vector<Piece> pieces;
    std::vector<std::string> names; // each slot's name once, in the order of first appearance
};

// Parses a text with slots; throws SlotError
TextSlots parseTextSlots(std::string_view text);

// An identifier as a slot's name takes: [A-Za-z_][A-Za-z0-9_]*
bool slotName(std::string_view name);

// The text with each slot's value put in: `values[i]` for `names[i]`
std::string substituteSlots(const TextSlots& t, const std::vector<std::string>& values);

} // namespace bineye::record
