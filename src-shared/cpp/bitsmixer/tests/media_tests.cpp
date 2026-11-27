// Parse media's reads (task 145): it reads the structure, never the payload. A TIFF with one strip
// of 1 GiB and a PNG with one IDAT of 1 GiB (their data a 64 MiB round shared 16 times, so they
// cost no memory) and a 20 MB camera JPEG (the vectors' camera JPEG, its scan data grown) are
// parsed, and the bytes each run reads of its input (media::Result::touched) must be kilobytes,
// not the file. `--bench-media <out.json>`: their times, best of 5 (never in CI).
#include "check.h"
#include "core/store.h"
#include "engine/run.h"
#include "media/media.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

namespace {

using Clock = std::chrono::steady_clock;
namespace fs = std::filesystem;

void be32(std::vector<uint8_t>& b, uint32_t v) {
    for (int k = 3; k >= 0; --k) b.push_back(static_cast<uint8_t>(v >> (8 * k)));
}
void le16(std::vector<uint8_t>& b, uint32_t v) {
    b.push_back(static_cast<uint8_t>(v));
    b.push_back(static_cast<uint8_t>(v >> 8));
}
void le32(std::vector<uint8_t>& b, uint32_t v) {
    le16(b, v & 0xFFFF);
    le16(b, v >> 16);
}

Rope ropeOf(Store& store, const std::vector<uint8_t>& b) {
    return ropeFromBytes(store, b.data(), b.size());
}

// `head`, then the round `rounds` times, then `tail`
Rope big(Store& store, const std::vector<uint8_t>& head, const Rope& round, uint64_t rounds,
         const std::vector<uint8_t>& tail) {
    Rope r = ropeOf(store, head);
    for (uint64_t k = 0; k < rounds; ++k) r = Rope::concat(r, round);
    if (!tail.empty()) r = Rope::concat(r, ropeOf(store, tail));
    return r;
}

// A little-endian TIFF: IFD0 with one strip of `size` bytes after it
std::vector<uint8_t> tiffHead(uint64_t size) {
    std::vector<uint8_t> b = {'I', 'I', 42, 0};
    le32(b, 8);
    const int n = 8;
    le16(b, n);
    auto e = [&](uint16_t tag, uint16_t type, uint32_t count, uint32_t value) {
        le16(b, tag);
        le16(b, type);
        le32(b, count);
        le32(b, value);
    };
    uint32_t data = 8 + 2 + n * 12 + 4;
    e(256, 4, 1, 16384);
    e(257, 4, 1, static_cast<uint32_t>(size / 16384));
    e(258, 3, 1, 8);
    e(259, 3, 1, 1);
    e(262, 3, 1, 1);
    e(273, 4, 1, data);
    e(277, 3, 1, 1);
    e(279, 4, 1, static_cast<uint32_t>(size));
    le32(b, 0);
    return b;
}

// A PNG: its signature, IHDR, one IDAT of `size` bytes (its CRC isn't checked: image data)
std::vector<uint8_t> pngHead(uint64_t size) {
    std::vector<uint8_t> b = {0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
    be32(b, 13);
    for (char ch : std::string("IHDR")) b.push_back(static_cast<uint8_t>(ch));
    be32(b, 16384);
    be32(b, static_cast<uint32_t>(size / 16384));
    b.insert(b.end(), {8, 0, 0, 0, 0});
    be32(b, 0); // its CRC: wrong, a warning (the header is all the test needs)
    be32(b, static_cast<uint32_t>(size));
    for (char ch : std::string("IDAT")) b.push_back(static_cast<uint8_t>(ch));
    return b;
}

std::vector<uint8_t> pngTail() {
    std::vector<uint8_t> b;
    be32(b, 0); // IDAT's CRC
    be32(b, 0);
    for (char ch : std::string("IEND")) b.push_back(static_cast<uint8_t>(ch));
    be32(b, 0xAE426082);
    return b;
}

std::vector<uint8_t> readFile(const fs::path& p) {
    std::ifstream f(p, std::ios::binary);
    return std::vector<uint8_t>(std::istreambuf_iterator<char>(f),
                                std::istreambuf_iterator<char>());
}

// The vectors' camera JPEG to its first scan's data, then `scan` and EOI
bool cameraJpeg(const std::string& opsDir, std::vector<uint8_t>& head) {
    fs::path dir = fs::path(opsDir) / "parse" / "media-parse" / "vectors";
    std::error_code ec;
    for (auto& e : fs::directory_iterator(dir, ec)) {
        std::string n = e.path().filename().string();
        if (n.rfind("jpeg-a-camera-s-exif-little-endian", 0) != 0) continue;
        std::vector<uint8_t> b = readFile(e.path());
        // Past SOS's segment
        for (size_t i = 2; i + 4 < b.size();) {
            if (b[i] != 0xFF) return false;
            uint8_t m = b[i + 1];
            size_t len = (size_t{b[i + 2]} << 8) | b[i + 3];
            if (m == 0xDA) {
                head.assign(b.begin(), b.begin() + static_cast<std::ptrdiff_t>(i + 2 + len));
                return true;
            }
            i += 2 + len;
        }
    }
    return false;
}

struct Parsed {
    media::Result r;
    double ms = 0;
};

Parsed parse(Store& store, const Rope& in, int times = 1) {
    Parsed p;
    p.ms = 1e18;
    for (int k = 0; k < times; ++k) {
        ChunkSink out(store);
        auto t = Clock::now();
        media::Detected d = media::detect(in);
        p.r = media::parse(d.format, in, store, UINT64_MAX, out, media::Options{});
        out.finish();
        p.ms = std::min(p.ms, std::chrono::duration<double, std::milli>(Clock::now() - t).count());
    }
    return p;
}

struct Files {
    Rope tiff, png, jpeg;
    uint64_t tiffSize = 0, pngSize = 0, jpegSize = 0;
    bool haveJpeg = false;
};

Files make(Store& store, const std::string& opsDir, uint64_t mib) {
    Files f;
    const uint64_t unit = 64u << 20;
    std::vector<uint8_t> w = generate("random", unit, 145, 0);
    Rope round = ropeOf(store, w);
    uint64_t rounds = std::max<uint64_t>(1, mib / 64);
    uint64_t size = rounds * unit;
    std::vector<uint8_t> th = tiffHead(size);
    f.tiff = big(store, th, round, rounds, {});
    f.tiffSize = f.tiff.size();
    std::vector<uint8_t> ph = pngHead(size);
    f.png = big(store, ph, round, rounds, pngTail());
    f.pngSize = f.png.size();
    // 20 MB of scan data: the random round with every FF stuffed, cut to 20,000,000 bytes
    std::vector<uint8_t> head;
    if (cameraJpeg(opsDir, head)) {
        std::vector<uint8_t> scan;
        scan.reserve(20000000 + 2);
        for (size_t i = 0; scan.size() < 20000000; ++i) {
            uint8_t v = w[i % w.size()];
            scan.push_back(v);
            if (v == 0xFF) scan.push_back(0);
        }
        if (scan.back() == 0xFF) scan.push_back(0);
        scan.push_back(0xFF);
        scan.push_back(0xD9);
        head.insert(head.end(), scan.begin(), scan.end());
        f.jpeg = ropeOf(store, head);
        f.jpegSize = head.size();
        f.haveJpeg = true;
    }
    return f;
}

StoreConfig config() {
    StoreConfig c;
    c.memoryBudget = 448ull << 20;
    c.spillLimit = 0;
    return c;
}

} // namespace

void runMediaTests(Tally& t, const std::string& opsDir) {
    Store store(config());
    Files f = make(store, opsDir, 1024);
    auto check = [&](const char* what, const Rope& in, uint64_t size) {
        Parsed p = parse(store, in);
        std::printf("media: %s of %llu bytes: %llu bytes read\n", what,
                    static_cast<unsigned long long>(size),
                    static_cast<unsigned long long>(p.r.touched));
        t.check(p.r.touched < 64 * 1024, std::string("media: ") + what + " reads " +
                                             std::to_string(p.r.touched) +
                                             " bytes, more than 64 KiB");
    };
    check("a TIFF with one strip", f.tiff, f.tiffSize);
    check("a PNG with one IDAT", f.png, f.pngSize);
    t.check(f.haveJpeg, "media: the vectors' camera JPEG is there");
    if (f.haveJpeg) check("a camera JPEG", f.jpeg, f.jpegSize);
}

void runMediaBench(const std::string& path, const std::string& opsDir, uint64_t mib) {
    Store store(config());
    Files f = make(store, opsDir, mib);
    nlohmann::json results = nlohmann::json::array();
    auto row = [&](const std::string& label, const Rope& in, uint64_t size) {
        Parsed p = parse(store, in, 5);
        std::printf("%-46s %10.3f ms %10llu bytes read\n", label.c_str(), p.ms,
                    static_cast<unsigned long long>(p.r.touched));
        results.push_back({{"case", label}, {"ms", p.ms}, {"bytes", size}, {"read", p.r.touched}});
    };
    if (f.haveJpeg) row("Parse media, a 20 MB camera JPEG", f.jpeg, f.jpegSize);
    row("Parse media, a TIFF of " + std::to_string(f.tiffSize >> 20) + " MiB", f.tiff, f.tiffSize);
    row("Parse media, a PNG of " + std::to_string(f.pngSize >> 20) + " MiB", f.png, f.pngSize);
    std::ofstream o(path);
    o << results.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test
