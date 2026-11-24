// The compression ops (task 140): a libFuzzer target. The fuzzer's bytes: a mode byte, three
// parameter bytes, then the rest, the input.
// - Modes 0 to 7: a round trip. Deflate compress as gzip, zlib and raw, bzip2, XZ as xz and .lzma,
//   Zstandard with and without its checksum, at a level from the parameter bytes: the compression
//   whole and in pieces of 1 to N bytes on a rope cut at places gives the same bytes (they never
//   depend on the pieces); the decompression of it, whole and in pieces, is the input again.
// - Modes 8 to 14: hostile input into each decompressor (gzip, zlib, raw deflate, bzip2, xz,
//   .lzma, zstd) with Most output at 1 MiB: an error or an output of at most 1 MiB, never a crash
//   or a hang, and the same outcome whole and in pieces (its error and its values: the offsets
//   don't depend on the pieces).
// The rules: no crash, no leak, no hang.
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "compress: %s\n", what);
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
    std::vector<uint8_t> value;
    std::string error; // an OpError's name and values, else empty
    bool operator==(const Out& o) const { return value == o.value && error == o.error; }
};

// One run: whole (`pieces` 0), or fed in pieces of 1 to `pieces` bytes on a rope cut at places
Out run(const char* id, const RawParams& params, const std::vector<uint8_t>& in, size_t pieces,
        uint8_t seed) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs inputs;
    inputs["in"] = ropeFromBytesCut(store(), in.data(), in.size(),
                                    pieces ? cutsOf(in.size(), seed) : std::vector<size_t>{});
    RunOptions o;
    if (pieces) {
        o.feed.kind = FeedPlan::Kind::Random;
        o.feed.size = pieces;
        o.feed.seed = seed;
    }
    Out r;
    try {
        RunResult res = runOp(store(), *op, params, inputs, o);
        r.value = readAll(res.outputs.at(0));
    } catch (const OpError& e) {
        r.error = e.id().name;
        for (auto& v : e.values()) r.error += " " + v.name + "=" + v.value;
    }
    return r;
}

struct Pair {
    const char* there;
    const char* back;
    const char* format; // the Format parameter, or nullptr
    const char* level;  // the level's parameter
    int lo, hi;         // its range here (kept low: the slowest presets would time out)
};

const Pair kPairs[] = {
    {"compress.deflate.compress", "compress.deflate.decompress", "gzip", "level", 0, 9},
    {"compress.deflate.compress", "compress.deflate.decompress", "zlib", "level", 0, 9},
    {"compress.deflate.compress", "compress.deflate.decompress", "raw", "level", 0, 9},
    {"compress.bzip2.compress", "compress.bzip2.decompress", nullptr, "blockSize", 1, 2},
    {"compress.xz.compress", "compress.xz.decompress", "xz", "preset", 0, 3},
    {"compress.xz.compress", "compress.xz.decompress", "lzma", "preset", 0, 3},
    {"compress.zstd.compress", "compress.zstd.decompress", nullptr, "level", 1, 9},
    {"compress.zstd.compress", "compress.zstd.decompress", nullptr, "level", 1, 9},
};

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 4) return 0;
    uint8_t mode = data[0], a = data[1], b = data[2], c = data[3];
    std::vector<uint8_t> in(data + 4, data + size);
    size_t pieces = 1 + (static_cast<size_t>(b) * 13 + c) % 300;
    auto s = RawParam::ofString;
    unsigned m = mode % 15;
    if (m < 8) {
        const Pair& pr = kPairs[m];
        RawParams p, q;
        if (pr.format) {
            p["format"] = s(pr.format);
            q["format"] = s(pr.format);
        }
        p[pr.level] = RawParam::ofInt(pr.lo + a % (pr.hi - pr.lo + 1));
        if (m == 4 && (b & 1)) p["check"] = s(b & 2 ? "sha256" : "crc32");
        if (m == 7) p["checksum"] = RawParam::ofBool(false);
        Out e1 = run(pr.there, p, in, 0, c);
        Out e2 = run(pr.there, p, in, pieces, c);
        if (!e1.error.empty()) fail("a compressor refused its input");
        if (!(e1 == e2)) fail("compressing in pieces gives other bytes");
        Out d1 = run(pr.back, q, e1.value, 0, c);
        Out d2 = run(pr.back, q, e1.value, pieces, c);
        if (!d1.error.empty() || !d2.error.empty())
            fail("the decompressor refused the compression");
        if (d1.value != in || d2.value != in) fail("there and back isn't the input");
        return 0;
    }
    static const char* const kDec[][2] = {
        {"compress.deflate.decompress", "gzip"}, {"compress.deflate.decompress", "zlib"},
        {"compress.deflate.decompress", "raw"},  {"compress.bzip2.decompress", nullptr},
        {"compress.xz.decompress", "xz"},        {"compress.xz.decompress", "lzma"},
        {"compress.zstd.decompress", nullptr},
    };
    const auto& d = kDec[m - 8];
    RawParams p{{"maxOutput", RawParam::ofInt(1 << 20)}};
    if (d[1]) p["format"] = s(d[1]);
    Out w = run(d[0], p, in, 0, c);
    Out k = run(d[0], p, in, pieces, c);
    if (!(w == k)) {
        std::fprintf(stderr, "whole: %s / pieces: %s\n", w.error.c_str(), k.error.c_str());
        fail("decompressing in pieces differs");
    }
    if (w.error.empty() && w.value.size() > (1u << 20)) fail("past Most output");
    return 0;
}
