// The Diff monitor's ops' speed and memory numbers (never in CI): `--bench-diff <out.json>
// --bench-diff-case <case> --peak-rss` in the test runner, natively and in WebAssembly. One case a
// process, so the peak resident size is the case's own:
// - lines-10, lines-10000: Lines (text.diff.lines) on two texts of about 100 MB (a million lines of
//   about 100 bytes), the second with 10 or 10,000 lines replaced, spread evenly, at the node's
//   budget (10,000 changed lines: 10,000 replaced lines are 20,000, so the diff stops);
// - lines-10000-whole: the same 10,000 replaced lines with a budget of 20,000, run to its end;
// - json-100m: Lines on a pretty-printed JSON of about 100 MB (440,000 records of 15 lines, most
//   lines repeated in every record) against a copy with 100 names edited;
// - lines-25m: Lines on two values of 100 MB of 8-byte lines (25 million lines in all), the
//   second with 10 lines replaced: the memory a line and a key take;
// - bytes-2g: Bytes (bytes.diff.ranges) on two values of 2 GiB, each 32 rounds of one 64 MiB unit
//   shared (no memory), the second with 3 rounds a changed copy.
// Each case runs once; the time is wall clock in ms. The peak resident size is printed before the
// op (the inputs made) and at the end, so the op's own share is their difference.
#include "check.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

using Clock = std::chrono::steady_clock;

const char* const kWords[] = {"alpha", "bravo", "charlie", "delta",  "echo",   "foxtrot",
                              "golf",  "hotel", "india",   "juliet", "kilo",   "lima",
                              "mike",  "oscar", "papa",    "romeo",  "sierra", "tango"};

// A text of `lines` lines of about 100 bytes: a number, then words picked by a simple generator
// seeded by the line's number (so a replaced line leaves the others as they were); `changed` lines
// of the second side are replaced, spread evenly. Lines `from` to `to` of it
std::vector<uint8_t> lineText(uint64_t lines, uint64_t changed, uint64_t from, uint64_t to) {
    std::vector<uint8_t> out;
    out.reserve((to - from) * 112);
    uint64_t step = changed ? lines / changed : 0;
    char head[32];
    for (uint64_t i = from; i < to; ++i) {
        uint64_t x = (i + 1) * 0x9E3779B97F4A7C15ull;
        bool replace = changed && i % step == step / 2 && i / step < changed;
        int n = std::snprintf(head, sizeof head, replace ? "%08llu changed " : "%08llu ",
                              static_cast<unsigned long long>(i));
        out.insert(out.end(), head, head + n);
        size_t start = out.size() - n;
        while (out.size() - start < 96) {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            const char* w = kWords[x % (sizeof kWords / sizeof *kWords)];
            out.insert(out.end(), w, w + std::strlen(w));
            out.push_back(' ');
        }
        out.push_back('\n');
    }
    return out;
}

// A pretty-printed JSON array of records (two spaces, 15 lines a record, most of them repeated
// in every record: braces, brackets, the same tags), records `from` to `to` of `records`; `changed`
// records of the second side have their name edited, spread evenly
std::vector<uint8_t> jsonText(uint64_t records, uint64_t changed, uint64_t from, uint64_t to) {
    std::string out;
    out.reserve((to - from) * 240);
    uint64_t step = changed ? records / changed : 0;
    if (from == 0) out += "[\n";
    for (uint64_t i = from; i < to; ++i) {
        bool edit = changed && i % step == step / 2 && i / step < changed;
        out += "  {\n    \"id\": " + std::to_string(i) + ",\n    \"name\": \"item " +
               std::to_string(i) + (edit ? " edited" : "") +
               "\",\n    \"active\": " + (i % 3 ? "true" : "false") +
               ",\n    \"tags\": [\n      \"alpha\",\n      \"bravo\"\n    ],\n    \"size\": {\n"
               "      \"width\": " +
               std::to_string(i % 640) + ",\n      \"height\": " + std::to_string(i % 480) +
               "\n    },\n\n    \"note\": null\n  }" + (i + 1 < records ? ",\n" : "\n");
    }
    if (to == records) out += "]\n";
    return {out.begin(), out.end()};
}

// `lines` lines of 8 bytes (seven digits and LF), lines `from` to `to`; `changed` lines of the
// second side replaced, spread evenly
std::vector<uint8_t> shortLines(uint64_t lines, uint64_t changed, uint64_t from, uint64_t to) {
    std::vector<uint8_t> out;
    out.reserve((to - from) * 8);
    uint64_t step = changed ? lines / changed : 0;
    char buf[16];
    for (uint64_t i = from; i < to; ++i) {
        bool replace = changed && i % step == step / 2 && i / step < changed;
        // A replaced line keeps the 8 bytes: an x and the number's last six digits
        if (replace)
            std::snprintf(buf, sizeof buf, "x%06llu\n",
                          static_cast<unsigned long long>(i % 1000000));
        else
            std::snprintf(buf, sizeof buf, "%07llu\n",
                          static_cast<unsigned long long>(i % 10000000));
        out.insert(out.end(), buf, buf + 8);
    }
    return out;
}

Rope shared(Store& store, const std::vector<uint8_t>& unit, const std::vector<uint8_t>& other,
            uint64_t rounds, std::vector<uint64_t> otherAt) {
    Rope one = ropeFromBytes(store, unit.data(), unit.size());
    Rope two = other.empty() ? one : ropeFromBytes(store, other.data(), other.size());
    auto pick = [&](uint64_t k) {
        for (uint64_t at : otherAt)
            if (at == k) return two;
        return one;
    };
    Rope r = pick(0);
    for (uint64_t k = 1; k < rounds; ++k) r = Rope::concat(r, pick(k));
    return r;
}

} // namespace

int runDiffBench(const std::string& path, const std::string& name, uint64_t (*peakRssBytes)()) {
    StoreConfig c;
    c.memoryBudget = 448ull << 20;
    c.spillLimit = 0;
    Store store(c);
    Rope a, b;
    const char* opId = "text.diff.lines";
    RawParams params;
    if (name == "lines-10" || name == "lines-10000" || name == "lines-10000-whole") {
        const uint64_t lines = 1000000, changed = name == "lines-10" ? 10 : 10000;
        // Into the store 40,000 lines (about 4 MB) at a time, so the peak is the inputs' own
        auto text = [&](uint64_t n) {
            Rope r;
            for (uint64_t from = 0; from < lines; from += 40000) {
                std::vector<uint8_t> piece =
                    lineText(lines, n, from, std::min(lines, from + 40000));
                Rope p = ropeFromBytes(store, piece.data(), piece.size());
                r = from ? Rope::concat(r, p) : p;
            }
            return r;
        };
        a = text(0);
        b = text(changed);
        params["unit"] = RawParam::ofString("byte");
        if (name == "lines-10000-whole") params["budget"] = RawParam::ofInt(20000);
    } else if (name == "json-100m" || name == "lines-25m") {
        // Into the store a piece at a time, as above
        const bool json = name == "json-100m";
        const uint64_t count = json ? 440000 : 12500000, piece = json ? 20000 : 500000;
        auto text = [&](uint64_t n) {
            Rope r;
            for (uint64_t from = 0; from < count; from += piece) {
                const uint64_t to = std::min(count, from + piece);
                std::vector<uint8_t> p =
                    json ? jsonText(count, n, from, to) : shortLines(count, n, from, to);
                Rope part = ropeFromBytes(store, p.data(), p.size());
                r = from ? Rope::concat(r, part) : part;
            }
            return r;
        };
        a = text(0);
        b = text(json ? 100 : 10);
        params["unit"] = RawParam::ofString("byte");
    } else if (name == "bytes-2g") {
        opId = "bytes.diff.ranges";
        const uint64_t unit = 64u << 20;
        std::vector<uint8_t> u = generate("random", unit, 206, 0), v = u;
        v[4096] ^= 0x5A;
        v[unit / 2] ^= 0x01;
        for (uint64_t k = 0; k < 64; ++k) v[unit - 100 + k] ^= 0xFF;
        a = shared(store, u, {}, 32, {});
        b = shared(store, u, v, 32, {3, 17, 31});
    } else {
        std::fprintf(stderr, "unknown --bench-diff-case %s\n", name.c_str());
        return 2;
    }
    uint64_t before = peakRssBytes();
    std::printf("case %s: %llu and %llu bytes; peak resident size with the inputs made %.1f MiB\n",
                name.c_str(), static_cast<unsigned long long>(a.size()),
                static_cast<unsigned long long>(b.size()), before / 1048576.0);
    std::fflush(stdout);
    const OpSpec& op = *findOp(opId);
    RunInputs ri;
    ri["a"] = a;
    ri["b"] = b;
    auto t = Clock::now();
    RunResult r = runOp(store, op, params, ri, {});
    double ms = std::chrono::duration<double, std::milli>(Clock::now() - t).count();
    // The summary: little-endian u64 words (the op's layout)
    std::vector<uint8_t> raw = readRope(r.outputs.at(1));
    json words = json::array();
    std::string s;
    for (size_t k = 0; k + 8 <= raw.size(); k += 8) {
        uint64_t v = 0;
        for (int j = 7; j >= 0; --j) v = (v << 8) | raw[k + j];
        words.push_back(v);
        s += (s.empty() ? "" : " ") + std::to_string(v);
    }
    uint64_t after = peakRssBytes();
    std::printf(
        "%s: %.1f ms, %.1f MB/s of one side; peak %.1f MiB (the op's own %.1f MiB)\n"
        "summary %s\n",
        name.c_str(), ms, (a.size() / 1e6) / (ms / 1000), after / 1048576.0,
        (after - before) / 1048576.0, s.c_str());
    json result = {{"case", name},         {"ms", ms},           {"bytes", a.size()},
                   {"peakBefore", before}, {"peakAfter", after}, {"summary", words}};
    std::ofstream(path, std::ios::binary) << result.dump(1) << "\n";
    return 0;
}

} // namespace bineye::bitsmixer::test
