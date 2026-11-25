// Task 141's speed numbers (never in CI): `--bench-archive <out.json> [--bench-mib <n>]` in the
// test runner, natively and in WebAssembly.
// - List archive of a ZIP and of a tar of 20,000 entries (made here: short stored files in
//   folders), its best of 5 runs;
// - Extract file of a stored entry of n MiB (1 GiB by default): the archive's data is one 64 MiB
//   round of `words`, shared n/64 times (no memory), so the entry is real; the output shares it
//   too, and the time is its CRC-32's;
// - Extract file of a deflated entry of 64 MiB (`words` at level 6), in rounds up to n MiB or
//   20 s: its output would need the spill past the store, as 140's bench's rounds;
// - a 64 KiB window at the middle of the stored entry (runFrom: read straight from the archive).
#include "check.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/crc32.h"
#include "core/store.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstring>
#include <cstdio>
#include <fstream>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

using Clock = std::chrono::steady_clock;

double msSince(Clock::time_point a) {
    return std::chrono::duration<double, std::milli>(Clock::now() - a).count();
}

void put16(std::vector<uint8_t>& b, uint32_t v) {
    b.push_back(static_cast<uint8_t>(v));
    b.push_back(static_cast<uint8_t>(v >> 8));
}
void put32(std::vector<uint8_t>& b, uint32_t v) {
    put16(b, v & 0xFFFF);
    put16(b, v >> 16);
}

// A ZIP's local header, its central header, for one entry (no ZIP64: everything under 4 GiB)
void local(std::vector<uint8_t>& b, const std::string& name, uint16_t method, uint32_t crc,
           uint32_t csize, uint32_t size) {
    put32(b, 0x04034b50);
    put16(b, 20);
    put16(b, 0);
    put16(b, method);
    put16(b, 0);
    put16(b, 0x5821);
    put32(b, crc);
    put32(b, csize);
    put32(b, size);
    put16(b, static_cast<uint32_t>(name.size()));
    put16(b, 0);
    b.insert(b.end(), name.begin(), name.end());
}
void central(std::vector<uint8_t>& b, const std::string& name, uint16_t method, uint32_t crc,
             uint32_t csize, uint32_t size, uint32_t at) {
    put32(b, 0x02014b50);
    put16(b, 20);
    put16(b, 20);
    put16(b, 0);
    put16(b, method);
    put16(b, 0);
    put16(b, 0x5821);
    put32(b, crc);
    put32(b, csize);
    put32(b, size);
    put16(b, static_cast<uint32_t>(name.size()));
    put32(b, 0);
    put32(b, 0);
    put32(b, 0);
    put32(b, at);
    b.insert(b.end(), name.begin(), name.end());
}
void end(std::vector<uint8_t>& b, uint32_t count, uint32_t cdSize, uint32_t cdAt) {
    put32(b, 0x06054b50);
    put32(b, 0);
    put16(b, count);
    put16(b, count);
    put32(b, cdSize);
    put32(b, cdAt);
    put16(b, 0);
}

std::vector<uint8_t> manyZip(uint32_t n) {
    std::vector<uint8_t> b, cd;
    for (uint32_t i = 0; i < n; ++i) {
        char name[64];
        std::snprintf(name, sizeof name, "folder-%03u/file-%05u.txt", i / 100, i);
        char body[32];
        int len = std::snprintf(body, sizeof body, "entry %u\n", i);
        uint32_t crc = crc32Update(0, reinterpret_cast<uint8_t*>(body), static_cast<size_t>(len));
        auto at = static_cast<uint32_t>(b.size());
        local(b, name, 0, crc, static_cast<uint32_t>(len), static_cast<uint32_t>(len));
        b.insert(b.end(), body, body + len);
        central(cd, name, 0, crc, static_cast<uint32_t>(len), static_cast<uint32_t>(len), at);
    }
    auto cdAt = static_cast<uint32_t>(b.size());
    b.insert(b.end(), cd.begin(), cd.end());
    end(b, n, static_cast<uint32_t>(cd.size()), cdAt);
    return b;
}

std::vector<uint8_t> manyTar(uint32_t n) {
    std::vector<uint8_t> b;
    for (uint32_t i = 0; i < n; ++i) {
        uint8_t h[512] = {};
        char body[32];
        int len = std::snprintf(body, sizeof body, "entry %u\n", i);
        std::snprintf(reinterpret_cast<char*>(h), 100, "folder-%03u/file-%05u.txt", i / 100, i);
        std::snprintf(reinterpret_cast<char*>(h + 100), 8, "%07o", 0644u);
        std::snprintf(reinterpret_cast<char*>(h + 124), 12, "%011o", static_cast<unsigned>(len));
        std::snprintf(reinterpret_cast<char*>(h + 136), 12, "%011o", 1715000000u);
        h[156] = '0';
        std::memcpy(h + 257,
                    "ustar\0"
                    "00",
                    8);
        std::memset(h + 148, ' ', 8);
        unsigned sum = 0;
        for (uint8_t c : h) sum += c;
        std::snprintf(reinterpret_cast<char*>(h + 148), 8, "%06o", sum);
        b.insert(b.end(), h, h + 512);
        b.insert(b.end(), body, body + len);
        b.resize((b.size() + 511) / 512 * 512, 0);
    }
    b.resize(b.size() + 1024, 0);
    return b;
}

Rope ropeOf(Store& store, const std::vector<uint8_t>& b) {
    return ropeFromBytes(store, b.data(), b.size());
}

RunResult run(Store& store, const char* id, const RawParams& p, const Rope& in) {
    RunInputs ri;
    ri["in"] = in;
    return runOp(store, *findOp(id), p, ri);
}

json line(const std::string& label, double ms, uint64_t bytes, const std::string& of) {
    double mbps = bytes ? (static_cast<double>(bytes) / 1e6) / (ms / 1000) : 0;
    std::printf("%-58s %10.1f ms %9.1f MB/s\n", label.c_str(), ms, mbps);
    std::fflush(stdout);
    return {{"case", label}, {"ms", ms}, {"bytes", bytes}, {"MBps", mbps}, {"of", of}};
}

} // namespace

void runArchiveBench(const std::string& path, uint64_t mib) {
    StoreConfig c;
    c.memoryBudget = 448ull << 20;
    c.spillLimit = 0;
    Store store(c);
    auto s = RawParam::ofString;
    json results = json::array();

    // Listing 20,000 entries
    for (const char* fmt : {"zip", "tar"}) {
        std::vector<uint8_t> b = std::string(fmt) == "zip" ? manyZip(20000) : manyTar(20000);
        Rope a = ropeOf(store, b);
        double best = 1e18;
        for (int k = 0; k < 5; ++k) {
            auto t = Clock::now();
            RunResult r = run(store, "compress.archive.list", {{"format", s(fmt)}}, a);
            best = std::min(best, msSince(t));
            if (r.outputs.at(2).size() == 0) throw std::runtime_error("no count");
        }
        results.push_back(
            line(std::string("List archive, 20,000 entries, ") + fmt, best, b.size(), "archive"));
    }

    // A stored entry of n MiB: a 64 MiB round shared n/64 times
    const uint64_t unit = 64u << 20;
    std::vector<uint8_t> w = generate("words", unit, 141, 0);
    Rope round = ropeOf(store, w);
    uint64_t rounds = std::max<uint64_t>(1, mib / 64);
    uint64_t size = rounds * unit;
    uint32_t crc = 0;
    for (uint64_t k = 0; k < rounds; ++k) crc = crc32Update(crc, w.data(), w.size());
    {
        std::vector<uint8_t> head, tail;
        local(head, "big.txt", 0, crc, static_cast<uint32_t>(size), static_cast<uint32_t>(size));
        central(tail, "big.txt", 0, crc, static_cast<uint32_t>(size), static_cast<uint32_t>(size),
                0);
        auto cdAt = static_cast<uint32_t>(head.size() + size);
        uint32_t cdSize = static_cast<uint32_t>(tail.size());
        end(tail, 1, cdSize, cdAt);
        Rope a = ropeOf(store, head);
        for (uint64_t k = 0; k < rounds; ++k) a = Rope::concat(a, round);
        a = Rope::concat(a, ropeOf(store, tail));
        RawParams p{{"format", s("zip")}, {"entry", s("big.txt")}};
        auto t = Clock::now();
        RunResult r = run(store, "compress.archive.extract", p, a);
        double ms = msSince(t);
        if (r.outputs.at(0).size() != size) throw std::runtime_error("the stored entry's size");
        results.push_back(
            line("Extract file, stored, " + std::to_string(size >> 20) + " MiB (its CRC-32)", ms,
                 size, "output"));
        RunInputs ri;
        ri["in"] = a;
        t = Clock::now();
        auto win = runFrom(store, *findOp("compress.archive.extract"), p, ri, size / 2, 65536);
        ms = msSince(t);
        if (!win || win->size() != 65536) throw std::runtime_error("the window");
        results.push_back(line("Extract file, stored: a 64 KiB window at the middle", ms, 0, ""));
    }

    // A deflated entry of 64 MiB, in rounds
    {
        RunInputs ri;
        ri["in"] = round;
        Rope deflated = runOp(store, *findOp("compress.deflate.compress"),
                              {{"format", s("raw")}, {"level", RawParam::ofInt(6)}}, ri)
                            .outputs.at(0);
        std::vector<uint8_t> head, tail;
        uint32_t c1 = crc32Update(0, w.data(), w.size());
        local(head, "text.txt", 8, c1, static_cast<uint32_t>(deflated.size()),
              static_cast<uint32_t>(unit));
        central(tail, "text.txt", 8, c1, static_cast<uint32_t>(deflated.size()),
                static_cast<uint32_t>(unit), 0);
        end(tail, 1, static_cast<uint32_t>(tail.size()),
            static_cast<uint32_t>(head.size() + deflated.size()));
        Rope a = Rope::concat(Rope::concat(ropeOf(store, head), deflated), ropeOf(store, tail));
        RawParams p{{"format", s("zip")}, {"entry", s("text.txt")}};
        double ms = 0;
        uint64_t out = 0;
        while (out < (mib << 20) && ms < 20000) {
            auto t = Clock::now();
            RunResult r = run(store, "compress.archive.extract", p, a);
            ms += msSince(t);
            out += r.outputs.at(0).size();
        }
        results.push_back(line("Extract file, deflated (level 6), " + std::to_string(out >> 20) +
                                   " MiB in rounds of 64",
                               ms, out, "output"));
    }

    std::ofstream f(path);
    f << results.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test
