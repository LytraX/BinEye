#pragma once
// The `list` value (bitsmixer-lists.md 1, bitsmixer-nodes.md 1.3): an ordered sequence
// of items of one type (bytes, text, number, bool or image), as an item index. Laid out as a record
// is, so the page reads any part of it through ordinary windows:
//
//   [ the payload: the items' bytes ]
//   [ the index: 16 bytes an item, the item's offset and length in the value (none: a stride) ]
//   [ the trailer: 64 bytes ]
//
// - A list Split or Chunk made is its input's bytes, shared (no copy), then the index: each item
//   is a slice of its input, and its offset is the input's (kSource). So is Query's Values as
//   bytes, whose payload is the record's source.
// - A list made per item (an op run on each item, evaluator.cpp) holds its items' bytes back to
//   back, written.
// - Items of one length side by side (numbers of one width, bools, Chunk's chunks) need no index:
//   item i is at base + i * stride, the last one `lastLength` long. A list of numbers or bools is
//   then a packed array.
// - A number item is a number value (ENGINE.md, "The number value"), a bool item one byte, 1 or 0,
//   an image item a whole image value with its own trailer (image/pixels.h).
//
// Trailer (little-endian):
//   0..3   "BML1"           4..5  the layout's version (1)   6  the item type (1 bytes, 2 text,
//                                                               3 number, 4 bool, 5 image)
//   7      flags
//   8..15  the item count   16..23 the index's offset (the payload's length)
//   24..31 the stride (0: indexed)   32..39 the stride's base   40..47 the last item's length
//   48..55 items skipped (Items that don't fit: Skip)   56..63 the first skipped (from 1; 0: none)
//
// A reader refuses a version or an item type it doesn't know (listInvalid), never misreads one.
#include "core/chunk_sink.h"
#include "op_spec.h"
#include "core/rope.h"

#include <cstdint>
#include <optional>
#include <vector>

namespace bineye::bitsmixer::list {

inline constexpr size_t kTrailer = 64;
inline constexpr size_t kEntry = 16;
inline constexpr uint16_t kVersion = 1;
// The count limit (bitsmixer-nodes.md 1.3: 16 M items), a list's output budget
inline constexpr uint64_t kMaxItems = uint64_t{16} << 20;

enum Flag : uint8_t {
    // The payload is a source value's bytes unchanged (Split's input, a record's source): an
    // item's offset is its offset in that source, so the page can show it there
    kSource = 1,
};

uint8_t typeCode(ValueType t); // 0 for a type a list can't hold
std::optional<ValueType> typeOfCode(uint8_t c);

struct Info {
    ValueType item = ValueType::Bytes;
    uint8_t flags = 0;
    uint64_t count = 0;
    uint64_t indexOffset = 0; // = the payload's length
    uint64_t stride = 0;      // 0: indexed
    uint64_t base = 0;
    uint64_t lastLength = 0;
    uint64_t skipped = 0;
    uint64_t firstSkipped = 0; // from 1; 0: none
};

// A list value's facts from its trailer; nullopt when the value isn't a list this build reads
// (too short, another magic, an unknown version or item type, sizes that don't add up)
std::optional<Info> readInfo(const Rope& v);

struct Item {
    uint64_t offset = 0, length = 0;
};

// Reads a list's items. Throws InputError(listInvalid) on a value that isn't a list, or an index
// entry out of the payload.
class Reader {
public:
    explicit Reader(const Rope& v);
    const Info& info() const { return info_; }
    uint64_t count() const { return info_.count; }
    ValueType itemType() const { return info_.item; }
    Item item(uint64_t i) const;
    Rope itemRope(uint64_t i) const;
    std::vector<uint8_t> itemBytes(uint64_t i) const;
    const Rope& value() const { return v_; }

private:
    Rope v_;
    Info info_;
    // The run of the index read last, pinned: neighbouring entries cost no rope lookup each
    mutable SpanPin span_;
};

// Writes a list into a sink. The payload goes first: the caller writes it into `out` (or shares
// it, appendShared), adding each item by its range as it goes; finish() appends the index (shared
// from its own sink, so it spills as any value) and the trailer. A stride is found as items are
// added: when every item is one length, side by side, the index is dropped.
class Builder {
public:
    Builder(Store& store, ChunkSink& out, ValueType item, uint8_t flags = 0);
    // An item [offset, offset + length) of the payload; LimitError past kMaxItems
    void add(uint64_t offset, uint64_t length);
    uint64_t count() const { return count_; }
    uint64_t metadataSize() const;
    uint64_t itemCapacity(uint64_t offset, uint64_t room) const;
    uint64_t metadataSizeAfter(uint64_t offset, uint64_t length) const;
    void setSkipped(uint64_t n, uint64_t first = 0) {
        skipped_ = n;
        firstSkipped_ = first;
    }
    // The index and the trailer, after the payload (`out`'s bytes so far)
    void finish();

private:
    bool continuesStride(uint64_t offset, uint64_t length) const;
    ChunkSink& out_;
    ChunkSink index_;
    ValueType item_;
    uint8_t flags_;
    uint64_t count_ = 0, skipped_ = 0, firstSkipped_ = 0;
    bool strided_ = true;
    uint64_t stride_ = 0, base_ = 0, last_ = 0, prevEnd_ = 0;
};

// The trailer's 64 bytes for these facts
void writeTrailer(uint8_t* t, const Info& info);

// Bytes that are valid UTF-8 (no overlongs, surrogates or code points past U+10FFFF): a
// separator that may go into a text
bool validUtf8(const uint8_t* p, size_t n);

} // namespace bineye::bitsmixer::list
