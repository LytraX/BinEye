// Parse CSV and Format CSV (ENGINE.md, "Parse CSV", "Format CSV") under libFuzzer +
// AddressSanitizer. The first byte picks the mode, the second Format CSV's line break at the end,
// the rest is the input.
// The first byte:
// - bits 0..2: the delimiter Parse CSV reads with (Detect, comma, semicolon, tab, pipe), or, for
//   JSON, bits 0..1 the one Format CSV writes with (comma, semicolon, tab, pipe);
// - bit 3: a header row, or none;
// - bits 4..5: for CSV, the header on line 1 to 4;
// - bit 6: Format CSV's line ending, CRLF when set, LF when clear;
// - bit 7: clear, the input is CSV; set, it is JSON.
// The second byte:
// - bit 0: set, nothing after Format CSV's last row; clear, a line break there;
// - bits 1..7: unused.
// CSV: Parse CSV reads it; a record it gives must be one Format JSON writes as JSON; then Format
// CSV writes it (with the delimiter Parse CSV read with) and Parse CSV reads that back with the
// same delimiter, the header on line 1: the same values, every field and name (the round trip).
// JSON (Parse JSON's reader): Format CSV writes its record, and Parse CSV reads the text it gives,
// or refuses it in words.
// The rules: no crash, no leak, no hang, and no exception but the typed op errors.
#include "bm_ops_gen.h"
#include "core/chunk_sink.h"
#include "core/store.h"
#include "engine/errors.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "record/format.h"
#include "record/json_index.h"
#include "record/json_value.h"
#include "record/record.h"

#include <cstdlib>
#include <cstring>
#include <optional>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

Store* gStore = nullptr;

void closeStore() {
    if (gStore && gStore->stats().chunksLive == 0) {
        delete gStore;
        gStore = nullptr;
    }
}

Store& store() {
    static Store* s = [] {
        StoreConfig c;
        c.memoryBudget = 32u << 20;
        c.chunkSize = 4u << 10; // small: the fields and items cross chunks
        c.spill = false;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

const char* const kDelimiters[] = {"detect", "comma", "semicolon", "tab", "pipe"};

std::string textOf(const Rope& r) {
    std::string s(static_cast<size_t>(r.size()), '\0');
    if (!s.empty()) r.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
    return s;
}

// A record's values as minified JSON; the text must read back as JSON
std::string jsonOf(const Rope& rec) {
    record::Reader r(rec);
    if (!r.valid()) std::abort();
    ChunkSink fs(store(), 64u << 20);
    record::FormatOptions fo;
    fo.pretty = false;
    record::FormatRun fmt(r, fo);
    while (!fmt.step(37, fs)) {
    }
    std::string text = textOf(fs.finish());
    try {
        record::parseJsonValue(text, 8192);
    } catch (const record::JsonValueError&) {
        std::abort();
    }
    return text;
}

// An op's outputs, or none when it refuses in words or by a limit
std::optional<RunResult> run(const char* op, const RawParams& params, const Rope& in,
                             ValueType type) {
    const OpSpec* spec = findOp(op);
    if (!spec) std::abort();
    RunOptions o;
    o.inputTypes = {{"in", type}};
    try {
        return runOp(store(), *spec, params, {{"in", in}}, o);
    } catch (const OpError&) {
        return std::nullopt;
    }
}

std::optional<RunResult> parseCsv(const Rope& in, const char* delimiter, bool header,
                                  uint64_t line) {
    RawParams p;
    p["delimiter"] = RawParam::ofString(delimiter);
    p["header"] = RawParam::ofBool(header);
    p["headerLine"] = RawParam::ofUInt(line);
    return run("parse.csv.parse", p, in, ValueType::Bytes);
}

std::optional<RunResult> formatCsv(const Rope& rec, const char* delimiter, bool header, bool crlf,
                                   bool endLine) {
    RawParams p;
    p["delimiter"] = RawParam::ofString(delimiter);
    p["header"] = RawParam::ofBool(header);
    p["lineEnding"] = RawParam::ofString(crlf ? "crlf" : "lf");
    p["endLine"] = RawParam::ofBool(endLine);
    return run("format.csv.format", p, rec, ValueType::Record);
}

// The CSV's round trip: Parse CSV, Format CSV, Parse CSV again, the same values
void csvMode(uint8_t mode, bool endLine, const uint8_t* data, size_t size) {
    Rope in = ropeFromBytes(store(), data, size);
    const char* delimiter = kDelimiters[(mode & 7) % 5];
    bool header = (mode & 8) != 0;
    auto first = parseCsv(in, delimiter, header, 1 + ((mode >> 4) & 3));
    if (!first) return;
    std::string json = jsonOf(first->outputs.at(0));
    // The delimiter read with, without the word saying a sep= line declared it
    std::string chosen = textOf(first->outputs.at(ops::parse_csv_parse::outputs::chosen));
    chosen = chosen.substr(0, chosen.find(' '));
    // One column: any delimiter writes it, as none appears in it unquoted
    const char* again = chosen == "none" ? "comma" : chosen.c_str();
    record::Reader r(first->outputs.at(0));
    if (r.root().count == 0) return; // no rows: Format CSV writes nothing, not even the header
    auto text = formatCsv(first->outputs.at(0), again, header, (mode & 64) != 0, endLine);
    if (!text) std::abort(); // Parse CSV's own record is a table Format CSV writes
    auto back = parseCsv(text->outputs.at(0), again, header, 1);
    if (!back) std::abort();
    if (jsonOf(back->outputs.at(0)) != json) std::abort();
}

// JSON's records as CSV: written, or refused in words; the text UTF-8 that Parse CSV reads
void jsonMode(uint8_t mode, bool endLine, const uint8_t* data, size_t size) {
    Rope rec;
    try {
        Rope in = ropeFromBytes(store(), data, size);
        ChunkSink sink(store(), 8u << 20);
        sink.appendShared(in);
        record::JsonOptions o;
        o.maxDepth = 64;
        o.maxItems = 100000;
        record::JsonIndexer ix(in, sink, o);
        while (!ix.step(4096)) {
        }
        ix.finish();
        rec = sink.finish();
    } catch (const record::ParseError&) {
        return;
    }
    const char* delimiter = kDelimiters[1 + (mode & 3)];
    bool header = (mode & 8) != 0;
    auto text = formatCsv(rec, delimiter, header, (mode & 64) != 0, endLine);
    if (!text) return;
    // Read back, or refused in words (a list of lists of other lengths, a row with no fields)
    parseCsv(text->outputs.at(0), delimiter, header, 1);
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 2) return 0;
    uint8_t mode = data[0];
    bool endLine = (data[1] & 1) == 0;
    if (mode & 128) {
        jsonMode(mode, endLine, data + 2, size - 2);
    } else {
        csvMode(mode, endLine, data + 2, size - 2);
    }
    return 0;
}
