#pragma once
// Parse P-list's reader (ENGINE.md, "Parse P-list"): an Apple property list, binary
// (`bplist00`) or XML (Apple's plist DTD), into a record (record.h, format 7) built over the input
// as Parse media's is (tree_record.h).
//
// - **Which one:** from the first bytes: `bplist` is the binary format, an XML start (a byte order
//   mark, white space, then `<`) the XML one. Anything else is refused as not a P-list, with the
//   range of an XML P-list further in when the first 64 KiB hold one whole (a signed profile's).
// - **Binary:** the header, the objects, the offset table and the 32-byte trailer, as
//   CoreFoundation's CFBinaryPList.c (CF-1153.18) lays them out and reads them. Every offset,
//   reference and object is checked against the file before it's read; a marker CoreFoundation's
//   bplist00 writer doesn't produce (null, fill, sets, UTF-8 strings) is refused at its place.
//   An object referenced twice appears in both places; one that contains itself is refused.
// - **XML:** read with Parse XML's reader (xml_index.h), then the plist DTD's elements as
//   CoreFoundation's CFPropertyList.c reads them: `<integer>` as CF's grammar (decimal or 0x hex,
//   -2^63 to 2^64 - 1), `<real>` its words for NaN and the infinities, `<date>` as
//   YYYY-MM-DDTHH:MM:SSZ, `<data>` Base64 with white space between.
// - **The record:** dict → object (keys in the file's order, a name twice kept and flagged as
//   JSON's are), array → array, string → string, integer → number (never cut to a narrower width:
//   a 16-byte integer is 128 bits), real → number (the shortest text that reads back the same
//   binary64), true and false, date → a string in ISO 8601 UTC flagged as a date, data → a Base64
//   string flagged as data, a UID → {"CF$UID": n}.
// - **Limits:** every value written counts against `maxItems` (an object referenced twice counts
//   twice), and containers against `maxDepth`. Copies a second reference makes are bounded by
//   the file's size: 16 values for each of its bytes and 4096 more (a reference costs at least a
//   byte, so a real file's repeated values stay far below), and 16 bytes of text for each of its
//   bytes and 64 KiB more.
// - **Errors** are ParseErrors named as Parse P-list's errors, with the byte (`offset`) where the
//   file went wrong, and the line and column in XML.
#include "parse_error.h"

#include "core/chunk_sink.h"
#include "core/rope.h"

#include <cstdint>
#include <functional>

namespace bineye::record::plist {

struct Options {
    uint32_t maxDepth = 512;
    uint64_t maxItems = 16u << 20;
    // Called every few thousand values, so a long read can be cancelled
    std::function<void()> checkCancel;
};

// The record, into `out`; `budget` is the most bytes of its own it may hold in each of its sinks
void parse(const Rope& in, Store& store, uint64_t budget, ChunkSink& out, const Options& opt);

// The first bytes as hex, for a refusal's words ("62 70 6C 69")
std::string headHex(const Rope& in);

} // namespace bineye::record::plist
