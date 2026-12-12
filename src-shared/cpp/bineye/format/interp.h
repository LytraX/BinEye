#pragma once
// The format interpreter (ENGINE.md, "Format descriptions"): a description (format/description.h)
// run over an input, read through its rope in bounded reads, into the tree of a Fields record
// (record/fields.h). No op is here: Read PQ key and Read format call it and write the record.
//
// Bounded, and deterministic: the work it may do grows with the input and is counted in steps and
// fields, never in time, so the same input stops at the same place on every machine (native and
// WebAssembly alike). A clock is only a backstop.
//   - steps: 1,000,000 + 8 per input byte, at most 200,000,000;
//   - fields: 65,536 + one per two input bytes, at most 1,000,000;
//   - a struct nests at most 64 deep, an array has at most 4,194,304 items, a zero-ended string is
//     looked for in at most 64 KiB, a search() scans at most 1 MiB;
//   - a pointer loop (the same struct at the same offset, read again inside itself) is an error, an
//     open array stops at an item of no bytes, and every read is checked against its window.
// What parsed is kept. A data error marks its field partial; the parse goes on where the next
// position is known (a sized window, a field read `at` an offset), else it stops there. A limit
// stops the parse and says which in words: "Stopped at 1,000,000 fields."
#include "core/rope.h"
#include "format/description.h"
#include "record/fields.h"

#include <cstdint>
#include <string>
#include <vector>

namespace bineye::format {

struct Limits {
    uint32_t maxDepth = 64;
    uint64_t stepsBase = 1'000'000;
    uint64_t stepsPerByte = 8;
    uint64_t stepsCap = 200'000'000;
    uint64_t fieldsBase = 65'536; // and one per two input bytes
    uint64_t fieldsCap = 1'000'000;
    uint32_t maxItems = 1u << 22;
    uint32_t maxStrz = 1u << 16;
    uint64_t maxScan = 1u << 20;
    // The backstop, in milliseconds (0: none): never what decides where a parse stops
    double maxMs = 0;
    // Called every 4096 steps (a cancel's check: it throws to stop)
    void (*check)(void*) = nullptr;
    void* checkArg = nullptr;
};

// A data error: what was wrong and the bytes it's about
struct DataError {
    uint64_t offset = 0, length = 0;
    std::string message;
};

enum class Stop : uint8_t { None, Data, Limit };

struct ParseResult {
    record::FieldsTree tree;
    // Why the parse stopped early, in words (Stop::None: it read the whole description)
    Stop stop = Stop::None;
    std::string message;
    // A limit's place: the item the outermost array was reading when it was reached (an entry,
    // a member, a chunk), or the field being read when no array was
    uint64_t stopAt = 0;
    // Every data error, those it went on after and the one it stopped at, in the order met
    std::vector<DataError> errors;
    uint64_t steps = 0;
    // The limits this input had
    uint64_t maxSteps = 0, maxFields = 0;
};

ParseResult parse(const Description& d, const Rope& input, const Limits& limits = {});

// 1000000 as "1,000,000", for the limits' words
std::string grouped(uint64_t n);

} // namespace bineye::format
