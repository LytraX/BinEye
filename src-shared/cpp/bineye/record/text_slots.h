#pragma once
// Text with slots (ENGINE.md, "Text with slots"): `user-${n}`, `${first} ${last}`. One parser and
// one substitution, shared by the Tree node's Text rows and the Template op. The Tree's texts are
// always `${name}`; the Template chooses among well-known syntaxes, each with its way to write a
// literal:
//
// | Syntax   | A slot                  | A literal is written      |
// | -------- | ----------------------- | ------------------------- |
// | Dollar   | `${name}`               | `$${` for `${`            |
// | Shell    | `$name` or `${name}`    | `$$` for `$`              |
// | Brace    | `{name}`                | `{{` for `{`, `}}` for `}`|
// | Mustache | `{{name}}`, `{{ name }}`| none                      |
// | Percent  | `%name%`                | `%%` for `%`              |
//
// - A name is an identifier: `[A-Za-z_][A-Za-z0-9_]*`. Shell's `$name` ends at the first other
//   character; Mustache's name may have spaces or tabs around it inside the braces.
// - Read from the left, the first escape or slot found wins: in Dollar, `$$${a}` is `$` then the
//   escape, the text `$${a}`.
// - Dollar and Shell take any other `$` as itself, and Mustache any other brace. Brace refuses a
//   `{` that opens no slot and a `}` that closes none; Percent a `%` that opens none.
// - Mustache's other tags (`{{#…}}`, `{{^…}}`, `{{/…}}`, `{{>…}}`, `{{!…}}`, `{{=…=}}`, `{{&…}}`
//   and `{{{…}}}`) aren't supported: refused, not read as text.
// - A refusal names the byte offset of the slot's first character (SlotError).
// - The slots' names are listed once each, in the order of their first appearance: that order is
//   their ports' order.
// - Substitution puts each slot's value in as it is: escaping is the caller's, over the whole
//   result (the Tree node escapes the string as JSON once the values are in).
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::record {

enum class SlotSyntax : uint8_t { Dollar, Shell, Brace, Mustache, Percent };

// A refused text, `offset` the byte offset of the slot's first character:
// - "slotUnclosed": a slot opened and not closed;
// - "slotName": what's between the slot's marks isn't an identifier;
// - "slotStray": Brace's `}` that closes no slot;
// - "slotTag": a Mustache tag that isn't a slot
struct SlotError {
    std::string name;
    size_t offset = 0;
};

struct TextSlots {
    struct Piece {
        bool slot = false;
        std::string text; // a literal piece's text (its escapes read)
        size_t index = 0; // a slot's place in `names`
    };
    std::vector<Piece> pieces;
    std::vector<std::string> names; // each slot's name once, in the order of first appearance
};

// How a syntax's words are written in its errors: what opens a slot, what closes it, and what
// writes the opener as a literal (empty: no way)
struct SlotMarks {
    std::string_view open, close, escape;
};
SlotMarks slotMarks(SlotSyntax syntax);

// A slot's name as the syntax writes it (`${name}`, `{name}`, `{{name}}`, `%name%`)
std::string slotWord(std::string_view name, SlotSyntax syntax);

// Parses a text with slots; throws SlotError
TextSlots parseTextSlots(std::string_view text, SlotSyntax syntax = SlotSyntax::Dollar,
                         bool occurrenceOptions = false);

// An identifier as a slot's name takes: [A-Za-z_][A-Za-z0-9_]*
bool slotName(std::string_view name);

// The text with each slot's value put in: `values[i]` for `names[i]`
std::string substituteSlots(const TextSlots& t, const std::vector<std::string>& values);

} // namespace bineye::record
