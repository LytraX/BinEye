// The format interpreter: a libFuzzer target. The fuzzer's bytes are the input, read by every
// shipped description and every test description in turn. The rules: no crash, no leak, no hang;
// the same parse on a rope cut at places (where it stopped, its words, its data errors, its steps
// and its tree); every read field inside the input, every node inside its limits; the record a
// Reader takes, every item's name and value read, and Format JSON writes it or refuses a
// non-finite number by its own error.
#include "core/chunk_sink.h"
#include "core/store.h"
#include "engine/format_descriptions.h"
#include "format/interp.h"
#include "record/fields.h"
#include "record/format.h"
#include "record/record.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

[[noreturn]] void fail(const char* id, const char* what) {
    std::fprintf(stderr, "format views (%s): %s\n", id, what);
    std::abort();
}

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
        c.chunkSize = 4u << 10;
        c.spillLimit = 64u << 20;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

std::vector<size_t> cutsOf(size_t n, uint64_t seed) {
    std::vector<size_t> cuts;
    if (n < 2) return cuts;
    uint64_t x = seed * 0x9E3779B97F4A7C15ull + 1;
    size_t count = 1 + static_cast<size_t>(seed % 9);
    for (size_t k = 0; k < count; ++k) {
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        cuts.push_back(1 + static_cast<size_t>((x * 0x2545F4914F6CDD1Dull) % (n - 1)));
    }
    std::sort(cuts.begin(), cuts.end());
    cuts.erase(std::unique(cuts.begin(), cuts.end()), cuts.end());
    return cuts;
}

bool sameNode(const record::FieldNode& a, const record::FieldNode& b) {
    return a.offset == b.offset && a.length == b.length && a.value == b.value && a.name == b.name &&
           a.table == b.table && a.parent == b.parent && a.children == b.children &&
           a.kind == b.kind && a.type == b.type && a.marks == b.marks && a.hidden == b.hidden;
}

bool sameParse(const format::ParseResult& a, const format::ParseResult& b) {
    if (a.stop != b.stop || a.message != b.message || a.steps != b.steps) return false;
    if (a.errors.size() != b.errors.size()) return false;
    for (size_t k = 0; k < a.errors.size(); ++k) {
        const auto& x = a.errors[k];
        const auto& y = b.errors[k];
        if (x.offset != y.offset || x.length != y.length || x.message != y.message) return false;
    }
    if (a.tree.root != b.tree.root || a.tree.names != b.tree.names) return false;
    if (a.tree.nodes.size() != b.tree.nodes.size()) return false;
    for (size_t k = 0; k < a.tree.nodes.size(); ++k)
        if (!sameNode(a.tree.nodes[k], b.tree.nodes[k])) return false;
    return true;
}

void check(const char* id, const format::ParseResult& r, uint64_t inputSize) {
    if (r.stop == format::Stop::None && !r.message.empty()) fail(id, "words without a stop");
    if (r.stop != format::Stop::None && r.message.empty()) fail(id, "a stop without words");
    if (r.steps > r.maxSteps + 4096) fail(id, "more steps than the limit");
    if (r.tree.nodes.size() > r.maxFields + 64) fail(id, "more fields than the limit");
    for (const auto& n : r.tree.nodes) {
        if (n.marks & record::style::kFieldComputed) continue;
        if (n.offset > inputSize || n.length > inputSize - n.offset)
            fail(id, "a field outside the input");
        if (n.table > r.tree.tables.size()) fail(id, "a table that isn't one");
        if (n.name != record::kNoField && n.name >= r.tree.names.size())
            fail(id, "a name that isn't one");
    }
}

void readRecord(const char* id, const format::ParseResult& r, const Rope& input) {
    if (r.tree.root == record::kNoField) return;
    ChunkSink out(store(), UINT64_MAX);
    record::writeFieldsRecord(r.tree, store(), input, UINT64_MAX, out);
    Rope rec = out.finish();
    record::Reader rd(rec);
    if (!rd.valid() || rd.format() != record::kFormatFields) fail(id, "the record isn't one");
    if (rd.inputSize() != input.size()) fail(id, "the record's input size");
    for (uint64_t i = 0; i < rd.itemCount(); ++i) {
        record::Item it = rd.rawItem(i);
        (void)rd.key(it);
        (void)rd.text(it);
        (void)rd.numberText(it);
    }
    ChunkSink sink(store(), UINT64_MAX);
    record::FormatOptions o;
    o.pretty = false;
    record::FormatRun f(rd, o);
    try {
        while (!f.step(UINT64_MAX, sink)) {
        }
    } catch (const record::FormatError& e) {
        // A NaN or an infinity, which JSON has no number for
        if (e.name != "nonFinite") fail(id, "Format JSON can't write it");
    }
    sink.finish();
}

void runAll(const formats::Embedded* table, size_t count, const uint8_t* data, size_t size) {
    Rope whole = ropeFromBytesCut(store(), data, size, {});
    Rope cut = ropeFromBytesCut(store(), data, size, cutsOf(size, size + count));
    for (size_t k = 0; k < count; ++k) {
        const char* id = table[k].id;
        auto d = formatDescription(id, table, count);
        if (!d) fail(id, "the description doesn't load");
        format::ParseResult a = format::parse(*d, whole);
        format::ParseResult b = format::parse(*d, cut);
        if (!sameParse(a, b)) fail(id, "the parse differs on a cut rope");
        check(id, a, size);
        readRecord(id, a, whole);
    }
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    runAll(formats::kShipped, formats::kShippedCount, data, size);
    runAll(formats::kTest, formats::kTestCount, data, size);
    return 0;
}
