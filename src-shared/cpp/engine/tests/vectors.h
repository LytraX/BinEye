#pragma once
// The test vectors (bitsmixer-nodes.md 3.5): each op's vectors/*.json, read into values the engine
// can run.
#include "core/params.h"
#include "core/rope.h"

#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <vector>

namespace bm::test {

// An input or expected output: bytes, or (for a large one) only its SHA-256
struct VectorValue {
    std::vector<uint8_t> bytes;
    std::string sha256; // hex; set instead of bytes for an expected large output
};

struct VectorCase {
    std::string file; // the vectors file, relative to the ops folder
    std::string name;
    RawParams params;
    std::map<std::string, VectorValue> inputs;  // by port or wired parameter id
    std::map<std::string, VectorValue> outputs; // by output id
    std::string errorKey;                       // expected error ("" when an output is expected)
    std::optional<std::map<std::string, std::string>> errorValues;
    uint64_t budget = 0; // a memory budget for this case (0: the runner's)
};

struct OpVectors {
    std::string opDir; // relative to the ops folder
    std::string opId;
    std::vector<VectorCase> cases;
};

// Every op folder's vectors under `opsDir`; throws std::runtime_error on a malformed file
std::vector<OpVectors> loadVectors(const std::string& opsDir);

// A round trip (an op folder's roundtrips.json): random bytes of each size go through `there`
// (the folder's op) and then `back`, and must come out as they went in
struct RoundTripStep {
    std::string op;
    RawParams params;
};
struct RoundTrip {
    std::string file; // relative to the ops folder
    std::string name;
    RoundTripStep there, back;
    std::vector<uint64_t> sizes;
    uint64_t seed = 0;
};

// Every op folder's roundtrips.json under `opsDir`; throws std::runtime_error on a malformed file
std::vector<RoundTrip> loadRoundTrips(const std::string& opsDir);

// The bytes of a generated input (scripts/bitsmixer/lib/generate.mjs makes the same)
std::vector<uint8_t> generate(const std::string& pattern, uint64_t size, uint64_t seed,
                              uint64_t lineLength);

std::string sha256Hex(const uint8_t* p, size_t n);
std::string sha256Hex(const Rope& r);
std::string hexOf(const uint8_t* p, size_t n);
std::vector<uint8_t> readRope(const Rope& r);

// The engine's texts' error names (engine.texts.en.json)
std::vector<std::string> engineErrorTexts(const std::string& opsDir);

} // namespace bm::test
