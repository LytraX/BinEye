#pragma once
// The test vectors (bitsmixer-nodes.md 3.5): each op's vectors/*.json, read into values the engine
// can run.
#include "engine/params.h"
#include "core/rope.h"

#include <nlohmann/json_fwd.hpp>

#include <cstdint>
#include <filesystem>
#include <map>
#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

// An input or expected output: bytes, or (for a large one) only its SHA-256
struct VectorValue {
    std::vector<uint8_t> bytes;
    std::string sha256; // hex; set instead of bytes for an expected large output
    // A list, { "list": { "type": "text", "items": [ values ] } }: `bytes` holds it laid
    // out (engine/list.h, its items back to back and indexed); an expected list is compared item by
    // item, since a list's layout is the op's (Split shares its input, a run per item doesn't)
    bool list = false;
    ValueType itemType = ValueType::Bytes;
    std::vector<std::vector<uint8_t>> items;
    std::map<size_t, std::string> itemSha256; // an expected large item's, by index
    // A record, { "json": <a JSON value> }: an expected record output is written as
    // minified JSON (record/format.h) and compared with this value as JSON values, field by field
    bool record = false;
    std::string json; // the expected value, dumped
    // { "jsonSubset": <a JSON value> }: the record holds at least this: an object's
    // members listed are there and hold their values so (others may be there too), an array has
    // as many items, each holding its value so, a scalar is equal
    bool subset = false;
    // { "tree": <a JSON value> }: the record walked item by item, what JSON can't show made
    // visible: an object is {"object": [[name, value], ...]} in its order (a member a later one
    // shadows is [name, value, "shadowed"]), a number {"number": its text}, a string with a date
    // kind {"date": text} (an offset date-time's), {"data": text} (a P-list's data) or
    // {"kind": k, "string": text}; arrays, other strings, true, false and null as JSON's
    bool tree = false;
    // { "treeSha256": hex }: that tree, minified, by its SHA-256 (a large one, kept out of the
    // vectors file)
    std::string treeSha256;
    // { "fields": { "$.a[0].b": [offset, length, value], ... } }: a Fields record (format 8) holds
    // at least these items, each at its path with its range in the input (null and null for a
    // computed one, whose bytes aren't there) and its value: a leaf's text as JSON writes a
    // number, text as itself and plain bytes in hex; a container's count of members or items
    // ([offset, length] alone: the count isn't checked)
    bool fields = false;
};

// A case's expected error: "error": "<key>", or { "key": "<key>", "values": { name: value } }
struct ExpectedError {
    std::string key;
    std::optional<std::map<std::string, std::string>> values;
};

// An op and its parameters (a round trip's step, a case's way back)
struct RoundTripStep {
    std::string op;
    RawParams params;
};

struct VectorCase {
    std::string file; // the vectors file, relative to the ops folder
    std::string name;
    RawParams params;
    std::map<std::string, VectorValue> inputs; // by port or wired parameter id
    // The inputs' types, by port: "types": { "in": "text" }, and a list input's own; an
    // output whose type follows an input's (Split's list of texts) follows these
    std::map<std::string, VType> types;
    std::map<std::string, VectorValue> outputs;        // by output id
    std::map<std::string, ExpectedError> outputErrors; // "out": { "<id>": { "error": ... } }, an
                                                       // output that fails while others don't
    std::string errorKey; // expected error ("" when an output is expected)
    std::optional<std::map<std::string, std::string>> errorValues;
    uint64_t budget = 0;     // a memory budget for this case (0: the runner's)
    bool finePieces = false; // also feed each fixed piece size from 1 to 17
    // A case proven by its way back (a compressor's bytes are never expected as they
    // are): `back` runs on the first output and must give the main input again. The output's
    // bytes go to --outputs, for an oracle outside the engine (compress-oracle.py)
    std::optional<RoundTripStep> back;
    // "keep": the first output's bytes go to --outputs too, for an oracle that reads them (a
    // bilevel PNG Python decodes, whose compressed bytes nothing outside the engine predicts),
    // each other output's under the case's label and its port. A kept case may expect nothing:
    // it only makes outputs for an oracle (the keys an oracle reads, made by the engine's own ops)
    bool keep = false;
};

struct OpVectors {
    std::string opDir; // relative to the ops folder
    std::string opId;
    std::vector<VectorCase> cases;
};

// A JSON file; throws std::runtime_error naming the file when it can't be read or isn't JSON
nlohmann::json readJson(const std::filesystem::path& p);

// A vectors value (text, hex, base64, file, generate, concat, list, json, jsonSubset, sha256), a
// file named relative to `dir`; throws std::runtime_error on a malformed one
VectorValue readVectorValue(const nlohmann::json& v, const std::string& dir);

ExpectedError readExpectedError(const nlohmann::json& e);

// An error against the expected one. "<prefix>.*" takes any key under the prefix (an op's own
// errors, JSONTestSuite's n_ files) and its values; otherwise the key is the same and, when the
// case gives values, so are they, all of them
bool errorMatches(const std::string& wantKey,
                  const std::optional<std::map<std::string, std::string>>& wantValues,
                  const std::string& key, const std::map<std::string, std::string>& values);

// `want` within `got` (a jsonSubset): an object's listed members, an array's items one for one, a
// scalar equal
bool holds(const nlohmann::json& got, const nlohmann::json& want);

// A list output against an expected one, item by item: the layout is the op's
bool sameList(const Rope& got, const VectorValue& want, std::string& detail);

// A record output against an expected JSON value: written as minified JSON by the engine's own
// writer, then compared as JSON values (numbers by value, members by name), or with `holds` for a
// jsonSubset. `text`, when given, gets the record as written
bool sameRecord(Store& st, const Rope& got, const VectorValue& want, std::string& detail,
                std::vector<uint8_t>* text = nullptr);

// An output against its expected value: its SHA-256, a list, a record, or its bytes. `detail` says
// what it got when it differs
bool sameOutput(Store& st, const Rope& got, const VectorValue& want, std::string& detail,
                std::vector<uint8_t>* recordText = nullptr);

// Every op folder's vectors under `opsDir`; throws std::runtime_error on a malformed file
std::vector<OpVectors> loadVectors(const std::string& opsDir, const std::string& folder = "");

// A round trip (an op folder's roundtrips.json): random bytes of each size go through `there`
// (the folder's op) and then `back`, and must come out as they went in
struct RoundTrip {
    std::string file; // relative to the ops folder
    std::string name;
    RoundTripStep there, back;
    std::vector<uint64_t> sizes;
    uint64_t seed = 0;
};

// Every op folder's roundtrips.json under `opsDir`; throws std::runtime_error on a malformed file
std::vector<RoundTrip> loadRoundTrips(const std::string& opsDir, const std::string& file = "");

// The bytes of a generated input (scripts/bitsmixer/lib/generate.mjs makes the same)
std::vector<uint8_t> generate(const std::string& pattern, uint64_t size, uint64_t seed,
                              uint64_t lineLength);

// A list value laid out from its items (engine/list.h): payload, index, trailer
std::vector<uint8_t> listBytes(ValueType item, const std::vector<std::vector<uint8_t>>& items);
// "bytes", "text", "number", "bool", or "list<...>"
VType parseType(const std::string& name);

std::string sha256Hex(const uint8_t* p, size_t n);
std::string sha256Hex(const Rope& r);
std::string hexOf(const uint8_t* p, size_t n);
std::vector<uint8_t> readRope(const Rope& r);

// The engine's texts' error names (engine.texts.en.json)
std::vector<std::string> engineErrorTexts(const std::string& opsDir);

} // namespace bineye::bitsmixer::test
