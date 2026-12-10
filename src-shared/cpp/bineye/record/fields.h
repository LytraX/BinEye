#pragma once
// A Fields record (record.h, format 8): what a format description reads (format/interp.h), laid out
// as record.h says. Here: the tree a reader builds in memory, its writer, and a leaf's value read
// from its bytes by its type.
//
// The block after the input:
//   [ the names: each distinct name once, JSON-quoted, side by side ]
//   [ the tables: their directory (a 4-byte offset from the tables' start each), then each table:
//     a byte saying enum (0) or flags (1), three zero bytes, its entries' count (4 bytes), and its
//     entries, 16 bytes each: the value (8), its name's offset in the names (4) and length (4) ]
//   [ the computed values: an integer's eight bytes (i64le), a text's UTF-8 bytes ]
// then the items (each container's children side by side, the root last) and the trailer.
#include "core/chunk_sink.h"
#include "core/rope.h"
#include "record/record.h"

#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bineye::record {

constexpr uint32_t kNoField = UINT32_MAX;

// One node of the tree a reader builds: its kind and type, its range, and its place among its
// parent's children
struct FieldNode {
    uint64_t offset = 0, length = 0;
    // A computed integer's value; a computed text's index into FieldsTree::texts
    int64_t value = 0;
    uint32_t name = kNoField; // an index into FieldsTree::names
    uint32_t table = 0;       // an index into FieldsTree::tables + 1 (0: none)
    uint32_t parent = kNoField, firstChild = kNoField, lastChild = kNoField, next = kNoField;
    uint32_t children = 0;
    Kind kind = Kind::Object;
    uint8_t type = field::kNone;
    uint16_t marks = 0; // style::kField*
    // Not written: a reader's own (a `let` that names a struct, for its expressions)
    bool hidden = false;
    // A computed String whose bytes are FieldsTree::texts[value], not a range of the input
    bool text = false;
    // A bit field (style::kFieldBits): its bits' shift and count in the integer of its bytes
    uint8_t bitShift = 0, bitWidth = 0;
};

struct FieldTable {
    bool flags = false;
    std::vector<std::pair<uint64_t, uint32_t>> entries; // a value and its name (FieldsTree::names)
};

struct FieldsTree {
    std::vector<FieldNode> nodes;
    std::vector<std::string> names;
    std::vector<FieldTable> tables;
    // The computed texts (a node with `text` set: its `value` is an index here)
    std::vector<std::string> texts;
    uint32_t root = kNoField;

    // A node, added as the last child of `parent` (kNoField: the root)
    uint32_t add(const FieldNode& n, uint32_t parent);
};

// The record: the input shared, then the block, the items and the trailer. `budget`: the most bytes
// of its own it may hold in each of its sinks. The root is a struct, the whole input; or a list
// with no range of its own (marked synthetic), whose items are ranges of the input, as a list of
// the parse's errors is
void writeFieldsRecord(const FieldsTree& tree, Store& store, const Rope& input, uint64_t budget,
                       ChunkSink& out);

// A leaf's value read from its bytes (`raw`, its range) by its type:
//   - text in UTF-8 (a byte that isn't the encoding's, or a lone surrogate, as U+FFFD);
//   - plain bytes in lowercase hex;
//   - a number as JSON writes it ("" for NaN and the infinities)
std::string fieldText(const Item& it, std::string_view raw);
std::string fieldNumberText(const Item& it, std::string_view raw);
// An integer's bits (the low `width` bytes; a signed one's sign-extended; a LEB128 decoded) and a
// float as binary64
uint64_t fieldBits(uint8_t type, std::string_view raw);
// An integer leaf's value: its bits, or a bit field's bits of them (style::kFieldBits)
uint64_t fieldInteger(const Item& it, std::string_view raw);
double fieldFloat(uint8_t type, std::string_view raw);
// The number value (ENGINE.md, "The number value") of an integer, of its width and sign, or a
// float's binary64; empty for NaN and the infinities
std::vector<uint8_t> fieldNumberValue(const Item& it, std::string_view raw);

// A Fields record's enum or flags table, read from its block
struct FieldTableText {
    bool flags = false;
    std::vector<std::pair<uint64_t, std::string>> entries;
};
// The table `index` (Item::table - 1); empty when the record has no such table
FieldTableText fieldTable(const Reader& r, uint32_t index);

} // namespace bineye::record
