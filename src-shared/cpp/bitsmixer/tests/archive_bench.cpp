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
// Task 147's: List archive of a 7z (Copy, its header unpacked), a RAR5 and a RAR4 of 20,000
// entries (made here); Extract file of a stored n MiB RAR5 entry and a 7z Copy one (the shared
// rounds, as the ZIP's); and, when BM_BENCH_7Z names a folder of 7-Zip's archives (words.7z: one
// LZMA2 entry of 64 MiB, words.txt; words-solid.7z: a.txt and b.txt, 64 MiB each, in one solid
// block), Extract file of words.txt and of b.txt (its block's a.txt decoded first), in rounds up to
// n MiB or 20 s; and (task 147 fix 1) words-aes.7z, words.txt under 7zAES (7z a -ms=off -pbench),
// through the engine's own folder decoder. No tool here writes a compressed RAR: none is measured.
#include "check.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/crc32.h"
#include "core/store.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <cstring>
#include <cstdio>
#include <fstream>
#include <iterator>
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

// ---- 7z and RAR (task 147), written as the oracle writes them (archive-7z-rar-oracle.py) -------

void n7(std::vector<uint8_t>& b, uint64_t v) {
    for (int k = 0; k < 8; ++k) {
        if (v < (uint64_t{1} << (7 * (k + 1)))) {
            b.push_back(static_cast<uint8_t>((0xFF << (8 - k)) | (v >> (8 * k))));
            for (int i = 0; i < k; ++i) b.push_back(static_cast<uint8_t>(v >> (8 * i)));
            return;
        }
    }
    b.push_back(0xFF);
    for (int i = 0; i < 8; ++i) b.push_back(static_cast<uint8_t>(v >> (8 * i)));
}

void put64(std::vector<uint8_t>& b, uint64_t v) {
    for (int i = 0; i < 8; ++i) b.push_back(static_cast<uint8_t>(v >> (8 * i)));
}

const uint8_t kSig7[] = {0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C};

// A 7z's header for Copy folders of these sizes and CRCs, one an entry, named
std::vector<uint8_t> sevenZipHeader(const std::vector<std::string>& names,
                                    const std::vector<uint64_t>& sizes,
                                    const std::vector<uint32_t>& crcs) {
    size_t n = names.size();
    std::vector<uint8_t> h = {0x01, 0x04, 0x06};
    n7(h, 0);
    n7(h, n);
    h.push_back(0x09);
    for (uint64_t z : sizes) n7(h, z);
    h.insert(h.end(), {0x00, 0x07, 0x0B});
    n7(h, n);
    h.push_back(0x00);
    for (size_t i = 0; i < n; ++i) h.insert(h.end(), {0x01, 0x01, 0x00});
    h.push_back(0x0C);
    for (uint64_t z : sizes) n7(h, z);
    h.insert(h.end(), {0x0A, 0x01});
    for (uint32_t c : crcs) put32(h, c);
    h.insert(h.end(), {0x00, 0x00, 0x05});
    n7(h, n);
    std::vector<uint8_t> nm = {0x00};
    for (const auto& name : names) {
        for (unsigned char ch : name) {
            nm.push_back(ch);
            nm.push_back(0);
        }
        nm.push_back(0);
        nm.push_back(0);
    }
    h.push_back(0x11);
    n7(h, nm.size());
    h.insert(h.end(), nm.begin(), nm.end());
    h.insert(h.end(), {0x00, 0x00});
    return h;
}

std::vector<uint8_t> sevenZipStart(uint64_t dataSize, const std::vector<uint8_t>& header) {
    std::vector<uint8_t> start, b(kSig7, kSig7 + 6);
    put64(start, dataSize);
    put64(start, header.size());
    put32(start, crc32Update(0, header.data(), header.size()));
    b.push_back(0);
    b.push_back(4);
    put32(b, crc32Update(0, start.data(), start.size()));
    b.insert(b.end(), start.begin(), start.end());
    return b;
}

std::vector<uint8_t> many7z(uint32_t n) {
    std::vector<std::string> names;
    std::vector<uint64_t> sizes;
    std::vector<uint32_t> crcs;
    std::vector<uint8_t> data;
    char buf[64];
    for (uint32_t i = 0; i < n; ++i) {
        std::snprintf(buf, sizeof buf, "d%02u/f%05u.txt", i % 50, i);
        names.push_back(buf);
        std::snprintf(buf, sizeof buf, "entry %05u\n", i);
        size_t k = std::strlen(buf);
        sizes.push_back(k);
        crcs.push_back(crc32Update(0, reinterpret_cast<const uint8_t*>(buf), k));
        data.insert(data.end(), buf, buf + k);
    }
    std::vector<uint8_t> h = sevenZipHeader(names, sizes, crcs);
    std::vector<uint8_t> b = sevenZipStart(data.size(), h);
    b.insert(b.end(), data.begin(), data.end());
    b.insert(b.end(), h.begin(), h.end());
    return b;
}

void v5(std::vector<uint8_t>& b, uint64_t v) {
    do {
        uint8_t c = v & 0x7F;
        v >>= 7;
        b.push_back(static_cast<uint8_t>(c | (v ? 0x80 : 0)));
    } while (v);
}

// A RAR5 block: its CRC-32, its size, its type, flags (and the data's size), its fields
std::vector<uint8_t> rar5Block(uint64_t type, const std::vector<uint8_t>& body, uint64_t data) {
    std::vector<uint8_t> hd;
    v5(hd, type);
    v5(hd, data ? 2 : 0);
    if (data) v5(hd, data);
    hd.insert(hd.end(), body.begin(), body.end());
    std::vector<uint8_t> sized;
    v5(sized, hd.size());
    sized.insert(sized.end(), hd.begin(), hd.end());
    std::vector<uint8_t> out;
    put32(out, crc32Update(0, sized.data(), sized.size()));
    out.insert(out.end(), sized.begin(), sized.end());
    return out;
}

std::vector<uint8_t> rar5FileHeader(const std::string& name, uint64_t size, uint32_t crc) {
    std::vector<uint8_t> body;
    v5(body, 0x0004);
    v5(body, size);
    v5(body, 0x20);
    put32(body, crc);
    v5(body, 0);
    v5(body, 0);
    v5(body, name.size());
    body.insert(body.end(), name.begin(), name.end());
    return rar5Block(2, body, size);
}

const uint8_t kSig5[] = {0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x01, 0x00};

std::vector<uint8_t> rar5Head() {
    std::vector<uint8_t> b(kSig5, kSig5 + 8), body;
    v5(body, 0);
    auto m = rar5Block(1, body, 0);
    b.insert(b.end(), m.begin(), m.end());
    return b;
}

std::vector<uint8_t> rar5End() {
    std::vector<uint8_t> body;
    v5(body, 0);
    return rar5Block(5, body, 0);
}

std::vector<uint8_t> manyRar5(uint32_t n) {
    std::vector<uint8_t> b = rar5Head();
    char name[64], data[64];
    for (uint32_t i = 0; i < n; ++i) {
        std::snprintf(name, sizeof name, "d%02u/f%05u.txt", i % 50, i);
        std::snprintf(data, sizeof data, "entry %05u\n", i);
        size_t k = std::strlen(data);
        auto h = rar5FileHeader(name, k, crc32Update(0, reinterpret_cast<const uint8_t*>(data), k));
        b.insert(b.end(), h.begin(), h.end());
        b.insert(b.end(), data, data + k);
    }
    auto e = rar5End();
    b.insert(b.end(), e.begin(), e.end());
    return b;
}

std::vector<uint8_t> rar4Block(uint8_t type, uint16_t flags, const std::vector<uint8_t>& body) {
    std::vector<uint8_t> h = {type};
    put16(h, flags);
    put16(h, static_cast<uint32_t>(7 + body.size()));
    h.insert(h.end(), body.begin(), body.end());
    std::vector<uint8_t> out;
    put16(out, crc32Update(0, h.data(), h.size()) & 0xFFFF);
    out.insert(out.end(), h.begin(), h.end());
    return out;
}

std::vector<uint8_t> manyRar4(uint32_t n) {
    const uint8_t sig[] = {0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x00};
    std::vector<uint8_t> b(sig, sig + 7);
    auto m = rar4Block(0x73, 0, std::vector<uint8_t>(6, 0));
    b.insert(b.end(), m.begin(), m.end());
    char name[64], data[64];
    for (uint32_t i = 0; i < n; ++i) {
        std::snprintf(name, sizeof name, "d%02u\\f%05u.txt", i % 50, i);
        std::snprintf(data, sizeof data, "entry %05u\n", i);
        uint32_t k = static_cast<uint32_t>(std::strlen(data));
        std::vector<uint8_t> body;
        put32(body, k);
        put32(body, k);
        body.push_back(3);
        put32(body, crc32Update(0, reinterpret_cast<const uint8_t*>(data), k));
        put32(body, 0x58A63800); // 2024-05-06 07:00:00, DOS
        body.push_back(20);
        body.push_back(0x30);
        put16(body, static_cast<uint32_t>(std::strlen(name)));
        put32(body, 0100644);
        body.insert(body.end(), name, name + std::strlen(name));
        auto h = rar4Block(0x74, 0x8000, body);
        b.insert(b.end(), h.begin(), h.end());
        b.insert(b.end(), data, data + k);
    }
    auto e = rar4Block(0x7B, 0x4000, {});
    b.insert(b.end(), e.begin(), e.end());
    return b;
}

std::vector<uint8_t> readFile(const std::string& path) {
    std::ifstream f(path, std::ios::binary);
    if (!f) throw std::runtime_error("cannot read " + path);
    return std::vector<uint8_t>(std::istreambuf_iterator<char>(f),
                                std::istreambuf_iterator<char>());
}

Rope ropeOf(Store& store, const std::vector<uint8_t>& b) {
    return ropeFromBytes(store, b.data(), b.size());
}

RunResult run(Store& store, const char* id, const RawParams& p, const Rope& in,
              const char* password = nullptr) {
    RunInputs ri;
    ri["in"] = in;
    if (password)
        ri["password"] =
            ropeFromBytes(store, reinterpret_cast<const uint8_t*>(password), std::strlen(password));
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

    // Listing 20,000 entries (7z, RAR5 and RAR4: task 147)
    for (const char* fmt : {"zip", "tar", "7z", "rar5", "rar4"}) {
        std::string f = fmt;
        std::vector<uint8_t> b = f == "zip"    ? manyZip(20000)
                                 : f == "tar"  ? manyTar(20000)
                                 : f == "7z"   ? many7z(20000)
                                 : f == "rar5" ? manyRar5(20000)
                                               : manyRar4(20000);
        const char* param = f == "7z" ? "sevenZip" : f.rfind("rar", 0) == 0 ? "rar" : fmt;
        Rope a = ropeOf(store, b);
        double best = 1e18;
        for (int k = 0; k < 5; ++k) {
            auto t = Clock::now();
            RunResult r = run(store, "compress.archive.list", {{"format", s(param)}}, a);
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

    // A stored RAR5 entry and a 7z Copy one of n MiB, the same rounds shared (task 147)
    for (const char* fmt : {"rar5", "7z"}) {
        bool rar = std::string(fmt) == "rar5";
        std::vector<uint8_t> head, tail;
        if (rar) {
            head = rar5Head();
            auto h = rar5FileHeader("big.txt", size, crc);
            head.insert(head.end(), h.begin(), h.end());
            tail = rar5End();
        } else {
            tail = sevenZipHeader({"big.txt"}, {size}, {crc});
            head = sevenZipStart(size, tail);
        }
        Rope a = ropeOf(store, head);
        for (uint64_t k = 0; k < rounds; ++k) a = Rope::concat(a, round);
        a = Rope::concat(a, ropeOf(store, tail));
        RawParams p{{"format", s(rar ? "rar" : "sevenZip")}, {"entry", s("big.txt")}};
        auto t = Clock::now();
        RunResult r = run(store, "compress.archive.extract", p, a);
        double ms = msSince(t);
        if (r.outputs.at(0).size() != size) throw std::runtime_error("the stored entry's size");
        results.push_back(line(std::string("Extract file, ") +
                                   (rar ? "RAR5 stored, " : "7z Copy, ") +
                                   std::to_string(size >> 20) + " MiB (its CRC-32)",
                               ms, size, "output"));
        RunInputs ri;
        ri["in"] = a;
        t = Clock::now();
        auto win = runFrom(store, *findOp("compress.archive.extract"), p, ri, size / 2, 65536);
        ms = msSince(t);
        if (!win || win->size() != 65536) throw std::runtime_error("the window");
        results.push_back(line(
            std::string("Extract file, ") + fmt + ": a 64 KiB window at the middle", ms, 0, ""));
    }

    // 7-Zip's LZMA2, decoded by libarchive (task 147): an entry alone, and one after another in
    // its solid block, in rounds
#ifdef _MSC_VER
#pragma warning(push)
#pragma warning(disable : 4996) // getenv: only read here, on the runner's thread
#endif
    const char* dir = std::getenv("BM_BENCH_7Z");
#ifdef _MSC_VER
#pragma warning(pop)
#endif
    if (dir) {
        struct Case {
            const char* file;
            const char* entry;
            const char* label;
            uint64_t decoded;     // the block's bytes decoded for one round of the entry
            const char* password; // 7zAES's (task 147 fix 1)
        };
        for (const Case& k :
             {Case{"words.7z", "words.txt", "7z LZMA2, its own block", unit, nullptr},
              Case{"words-solid.7z", "b.txt",
                   "7z LZMA2, solid: the block's second (its first decoded too)", 2 * unit,
                   nullptr},
              Case{"words-aes.7z", "words.txt", "7z 7zAES and LZMA2, its own block", unit,
                   "bench"}}) {
            Rope a = ropeOf(store, readFile(std::string(dir) + "/" + k.file));
            RawParams p{{"format", s("sevenZip")}, {"entry", s(k.entry)}};
            double ms = 0;
            uint64_t out = 0, decoded = 0;
            while (out < (mib << 20) && ms < 20000) {
                auto t = Clock::now();
                RunResult r = run(store, "compress.archive.extract", p, a, k.password);
                ms += msSince(t);
                out += r.outputs.at(0).size();
                decoded += k.decoded;
            }
            results.push_back(line(std::string("Extract file, ") + k.label + ", " +
                                       std::to_string(out >> 20) + " MiB in rounds of 64",
                                   ms, out, "output"));
            results.push_back(
                line(std::string("  the same, the bytes decoded"), ms, decoded, "decoded"));
        }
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
