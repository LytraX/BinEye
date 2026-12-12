// Parse P-list: a libFuzzer target. The fuzzer's bytes: a mode byte, then the rest. The mode's
// low 2 bits put a start in front of the rest (none; `bplist00`; an XML plist's `<plist
// version="1.0">`; `bplist00` and a trailer of one-byte offsets and references after it, so the
// rest is objects and an offset table), bits 2 and 3 pick Deepest nesting (4, 32, 512, 4096) and
// bits 4 and 5 Most items (8, 1,000, 100,000, the default). The rules: no crash, no leak, no hang;
// the same outcome on a rope cut at places (its output's bytes, or its error and values); only
// the op's own errors, and the store's and the output budget's limits; the record is one a Reader
// takes, every item's name and text read, and Format JSON writes it or refuses a non-finite number
// by its own error.
#include "core/store.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "record/format.h"
#include "record/record.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "plist: %s\n", what);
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

std::vector<uint8_t> readAll(const Rope& r) {
    std::vector<uint8_t> b(static_cast<size_t>(r.size()));
    if (!b.empty()) r.read(0, b.size(), b.data());
    return b;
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

struct Out {
    std::vector<std::vector<uint8_t>> values;
    std::string error;
    bool operator==(const Out& o) const { return values == o.values && error == o.error; }
};

Out run(const RawParams& params, const std::vector<uint8_t>& in, bool cut, uint64_t seed) {
    const OpSpec* op = findOp("parse.plist.parse");
    if (!op) fail("the op isn't in the table");
    Out r;
    RunInputs inputs;
    inputs["in"] = ropeFromBytesCut(store(), in.data(), in.size(),
                                    cut ? cutsOf(in.size(), seed) : std::vector<size_t>{});
    try {
        RunResult res = runOp(store(), *op, params, inputs);
        for (auto& o : res.outputs) r.values.push_back(readAll(o));
    } catch (const OpError& e) {
        r.error = std::string(e.id().engine ? "engine." : "op.") + e.id().name;
        for (auto& v : e.values()) r.error += " " + v.name + "=" + v.value;
    }
    return r;
}

void put(std::vector<uint8_t>& b, uint64_t v, int width) {
    for (int k = width - 1; k >= 0; --k) b.push_back(static_cast<uint8_t>(v >> (8 * k)));
}

std::vector<uint8_t> input(uint8_t mode, const uint8_t* rest, size_t n) {
    static const char kBinary[] = "bplist00";
    static const char kXml[] = "<plist version=\"1.0\">";
    std::vector<uint8_t> in;
    switch (mode & 3) {
    case 1:
        in.assign(kBinary, kBinary + 8);
        break;
    case 2:
        in.assign(kXml, kXml + std::strlen(kXml));
        break;
    case 3: {
        // The rest's last eighth is an offset table of one-byte offsets; a trailer after it
        in.assign(kBinary, kBinary + 8);
        in.insert(in.end(), rest, rest + n);
        size_t count = std::max<size_t>(1, n / 8);
        size_t table = 8 + n - std::min(n, count);
        in.resize(table + count, 8);
        in.insert(in.end(), 6, 0);
        in.push_back(1);
        in.push_back(1);
        put(in, count, 8);
        put(in, rest[0] % count, 8);
        put(in, table, 8);
        return in;
    }
    default:
        break;
    }
    in.insert(in.end(), rest, rest + n);
    return in;
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 2) return 0;
    uint8_t mode = data[0];
    std::vector<uint8_t> in = input(mode, data + 1, size - 1);
    static const int64_t depths[] = {4, 32, 512, 4096};
    static const int64_t items[] = {8, 1000, 100000, 16777216};
    RawParams p{{"maxDepth", RawParam::ofInt(depths[(mode >> 2) & 3])},
                {"maxItems", RawParam::ofInt(items[(mode >> 4) & 3])}};
    Out whole = run(p, in, false, mode);
    Out cut = run(p, in, true, mode + size);
    if (!(whole == cut)) {
        std::fprintf(stderr, "whole: %s / cut: %s\n", whole.error.c_str(), cut.error.c_str());
        fail("the outcome differs on a cut rope");
    }
    if (!whole.error.empty()) {
        // The op's own errors, or a limit of the store or the output budget
        if (whole.error.rfind("op.", 0) != 0 && whole.error.rfind("engine.limit", 0) != 0) {
            std::fprintf(stderr, "error: %s\n", whole.error.c_str());
            fail("an error not the op's");
        }
        return 0;
    }
    Rope rec = ropeFromBytesCut(store(), whole.values.at(0).data(), whole.values.at(0).size(), {});
    record::Reader r(rec);
    if (!r.valid()) fail("the record isn't one");
    for (uint64_t i = 0; i < r.itemCount(); ++i) {
        record::Item it = r.rawItem(i);
        (void)r.key(it);
        (void)r.text(it);
        (void)r.numberText(it);
    }
    ChunkSink sink(store(), UINT64_MAX);
    record::FormatOptions o;
    o.pretty = false;
    record::FormatRun f(r, o);
    try {
        while (!f.step(UINT64_MAX, sink)) {
        }
    } catch (const record::FormatError& e) {
        // A NaN or an infinity, which JSON has no number for
        if (e.name != "nonFinite") fail("Format JSON can't write it");
    }
    sink.finish();
    return 0;
}
