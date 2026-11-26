// The archive ops (task 141): a libFuzzer target. The fuzzer's bytes: a mode byte, three
// parameter bytes, then the rest, the archive.
// - Modes 0 to 3 (ZIP, tar, and since task 147 7z and RAR): List archive with Most entries at
//   4,096, whole and on a rope cut at places: the same outcome both ways (its listing, or its
//   error and values). A 7z's and a RAR's data is libarchive's to decode: a cut rope gives its
//   reads other sizes, and the outcome must not change.
// - Modes 4 to 7: then Extract file of each listed name (up to 8, an occurrence from the
//   parameter bytes) with Most output at 1 MiB: an error, or at most 1 MiB that is the size the
//   listing gives; a stored entry's windows (runFrom) equal the same windows of its run.
// - Task 141 fix 1: bit 4 of the mode byte reads with Detect; the second parameter byte gives
//   Extract file a Password: "correct horse" (bit 0), or the archive's last 4 bytes (bit 1), so
//   the decryption, its checks and their errors are fuzzed too. List archive gets it as well (a
//   7z's encrypted header, 7zAES, task 147); "tool pass" (bit 2) is the made 7z's.
// - Task 147 fix 1: an entry whose name can't be read (null, with nameHex) is extracted by its
//   Index; and the made 7z's password reaches 7zAES's entries (the engine's own folder decoder).
// The rules: no crash, no leak, no hang, and the limits hold.
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"
#include "record/record.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "archive: %s\n", what);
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
    size_t count = static_cast<size_t>(seed % 9);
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

std::vector<uint8_t> gPassword;

RunInputs inputsOf(const std::vector<uint8_t>& in, bool cut, uint8_t seed) {
    RunInputs inputs;
    inputs["in"] = ropeFromBytesCut(store(), in.data(), in.size(),
                                    cut ? cutsOf(in.size(), seed) : std::vector<size_t>{});
    if (!gPassword.empty())
        inputs["password"] = ropeFromBytesCut(store(), gPassword.data(), gPassword.size(), {});
    return inputs;
}

Out run(const char* id, const RawParams& params, const std::vector<uint8_t>& in, bool cut,
        uint8_t seed) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    Out r;
    try {
        RunResult res = runOp(store(), *op, params, inputsOf(in, cut, seed));
        for (auto& o : res.outputs) r.values.push_back(readAll(o));
    } catch (const OpError& e) {
        r.error = e.id().name;
        for (auto& v : e.values()) r.error += " " + v.name + "=" + v.value;
    }
    return r;
}

// The listing's names and sizes, read back from its record (the first 8 entries)
struct Listed {
    std::string name;
    bool named = true; // false: its name can't be read, and it's extracted by its Index
    uint64_t size = 0;
    uint32_t index = 0;
};

std::vector<Listed> listed(const std::vector<uint8_t>& recordBytes) {
    std::vector<Listed> out;
    Rope r = ropeFromBytesCut(store(), recordBytes.data(), recordBytes.size(), {});
    record::Reader rd(r);
    if (!rd.valid()) fail("List archive's record isn't one");
    record::Item root = rd.root();
    for (uint32_t i = 0; i < root.count && out.size() < 8; ++i) {
        record::Item e = rd.child(root, i);
        Listed l;
        l.index = i;
        for (uint32_t k = 0; k < e.count; ++k) {
            record::Item m = rd.child(e, k);
            std::string key = rd.key(m);
            if (key == "name" && m.kind == record::Kind::Null) l.named = false;
            if (key == "name" && m.kind != record::Kind::Null) l.name = rd.text(m);
            if (key == "size") l.size = std::stoull(rd.numberText(m));
        }
        out.push_back(std::move(l));
    }
    return out;
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 4) return 0;
    uint8_t mode = data[0], a = data[1], b = data[2], c = data[3];
    std::vector<uint8_t> in(data + 4, data + size);
    unsigned m = mode % 8;
    static const char* const formats[] = {"zip", "tar", "sevenZip", "rar"};
    const char* format = (mode & 0x10) ? "detect" : formats[m % 4];
    gPassword.clear();
    if (b & 1) {
        const char* pw = "correct horse";
        gPassword.assign(pw, pw + 13);
    } else if (b & 4) {
        const char* pw = "tool pass";
        gPassword.assign(pw, pw + 9);
    } else if ((b & 2) && in.size() >= 4) {
        gPassword.assign(in.end() - 4, in.end());
    }
    auto s = RawParam::ofString;
    RawParams lp{{"format", s(format)}, {"maxEntries", RawParam::ofInt(4096)}};
    Out whole = run("compress.archive.list", lp, in, false, c);
    Out cut = run("compress.archive.list", lp, in, true, c);
    if (!(whole == cut)) {
        std::fprintf(stderr, "whole: %s / cut: %s\n", whole.error.c_str(), cut.error.c_str());
        fail("List archive differs on a cut rope");
    }
    if (m < 4 || !whole.error.empty()) return 0;
    const OpSpec* ex = findOp("compress.archive.extract");
    std::vector<Listed> all = listed(whole.values.at(0));
    for (const Listed& l : all) {
        // Occurrence 1 is the first entry of the name, whose size is the one to hold it to
        uint64_t firstSize = l.size;
        for (const Listed& o : all) {
            if (l.named && o.named && o.name == l.name) {
                firstSize = o.size;
                break;
            }
        }
        RawParams ep{{"format", s(format)},
                     {"occurrence", RawParam::ofInt(1 + a % 2)},
                     {"maxOutput", RawParam::ofInt(1 << 20)}};
        if (l.named)
            ep["entry"] = s(l.name);
        else
            ep["index"] = s(std::to_string(l.index));
        Out w = run("compress.archive.extract", ep, in, false, c);
        Out k = run("compress.archive.extract", ep, in, true, c);
        if (!(w == k)) {
            std::fprintf(stderr, "%s: whole: %s (%zu values) / cut: %s (%zu values)\n",
                         l.name.c_str(), w.error.c_str(), w.values.size(), k.error.c_str(),
                         k.values.size());
            fail("Extract file differs on a cut rope");
        }
        if (!w.error.empty()) continue;
        const std::vector<uint8_t>& got = w.values.at(0);
        if (got.size() > (1u << 20)) fail("past Most output");
        if ((a % 2 == 0 || !l.named) && got.size() != firstSize)
            fail("an entry isn't its listed size");
        // A window from the archive, where the op gives one, is the run's
        for (uint64_t off : {uint64_t{0}, uint64_t{got.size() / 2}}) {
            if (off >= got.size()) continue;
            uint64_t n = std::min<uint64_t>(64, got.size() - off);
            try {
                auto win = runFrom(store(), *ex, ep, inputsOf(in, true, c), off, n);
                if (win &&
                    readAll(*win) != std::vector<uint8_t>(got.begin() + static_cast<long>(off),
                                                          got.begin() + static_cast<long>(off + n)))
                    fail("a window isn't the run's");
            } catch (const OpError&) {
                fail("a window failed where the run didn't");
            }
        }
    }
    return 0;
}
