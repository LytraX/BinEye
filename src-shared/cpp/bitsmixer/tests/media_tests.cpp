// Parse media's reads (task 145): it reads the structure, never the payload. A TIFF with one strip
// of 1 GiB and a PNG with one IDAT of 1 GiB (their data a 64 MiB round shared 16 times, so they
// cost no memory) and a 20 MB camera JPEG (the vectors' camera JPEG, its scan data grown) are
// parsed, and the bytes each run reads of its input (media::Result::touched) must be kilobytes,
// not the file. Task 157's audio the same way: a 1 GiB WAV, a 1 GiB M4A with moov after mdat (the
// vectors' own, its mdat grown), a 200 MB CBR MP3 with no Xing header (its frames walked: 4 bytes
// read a frame), and a 200 MB Ogg Vorbis (the vectors' header pages, then pages of our own: its
// granule found in the last 65,307 bytes). `--bench-media <out.json>`: their times, best of 5
// (never in CI).
#include "check.h"
#include "core/store.h"
#include "engine/run.h"
#include "media/media.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstring>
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

// The vectors' file whose name starts with `prefix`
bool vectorFile(const std::string& opsDir, const std::string& prefix, std::vector<uint8_t>& b) {
    fs::path dir = fs::path(opsDir) / "parse" / "media-parse" / "vectors";
    std::error_code ec;
    for (auto& e : fs::directory_iterator(dir, ec)) {
        if (e.path().filename().string().rfind(prefix, 0) != 0) continue;
        b = readFile(e.path());
        return !b.empty();
    }
    return false;
}

uint32_t rd32be(const uint8_t* p) {
    return (uint32_t{p[0]} << 24) | (uint32_t{p[1]} << 16) | (uint32_t{p[2]} << 8) | p[3];
}

// A WAV: RIFF, a 16-bit stereo fmt, and the data chunk's header for `size` bytes
std::vector<uint8_t> wavHead(uint64_t size) {
    std::vector<uint8_t> b = {'R', 'I', 'F', 'F'};
    le32(b, static_cast<uint32_t>(size + 36));
    for (char ch : std::string("WAVEfmt ")) b.push_back(static_cast<uint8_t>(ch));
    le32(b, 16);
    le16(b, 1);
    le16(b, 2);
    le32(b, 48000);
    le32(b, 48000 * 4);
    le16(b, 4);
    le16(b, 16);
    for (char ch : std::string("data")) b.push_back(static_cast<uint8_t>(ch));
    le32(b, static_cast<uint32_t>(size));
    return b;
}

// The vectors' M4A with moov after mdat: its ftyp (the head) and moov (the tail)
bool m4aParts(const std::string& opsDir, std::vector<uint8_t>& head, std::vector<uint8_t>& tail) {
    std::vector<uint8_t> b;
    if (!vectorFile(opsDir, "m4a-moov-after-mdat", b)) return false;
    size_t at = 0;
    while (at + 8 <= b.size()) {
        uint32_t n = rd32be(&b[at]);
        if (n < 8 || at + n > b.size()) return false;
        std::string t(reinterpret_cast<const char*>(&b[at + 4]), 4);
        auto from = b.begin() + static_cast<std::ptrdiff_t>(at);
        auto to = b.begin() + static_cast<std::ptrdiff_t>(at + n);
        if (t == "ftyp") head.assign(from, to);
        if (t == "moov") tail.assign(from, to);
        at += n;
    }
    return !head.empty() && !tail.empty();
}

// Ogg's page CRC (RFC 3533: 0x04C11DB7, from 0, the CRC field as 0)
uint32_t oggCrc(const std::vector<uint8_t>& p) {
    uint32_t crc = 0;
    for (size_t i = 0; i < p.size(); ++i) {
        crc ^= uint32_t{i >= 22 && i < 26 ? uint8_t{0} : p[i]} << 24;
        for (int k = 0; k < 8; ++k) crc = (crc & 0x80000000u) ? (crc << 1) ^ 0x04C11DB7u : crc << 1;
    }
    return crc;
}

// An Ogg page of `serial`: 255 segments of 255 bytes from `data` at `from`, its granule
std::vector<uint8_t> oggPage(uint32_t serial, uint32_t seq, uint64_t granule, uint8_t flags,
                             const std::vector<uint8_t>& data, size_t from) {
    std::vector<uint8_t> p = {'O', 'g', 'g', 'S', 0, flags};
    for (int k = 0; k < 8; ++k) p.push_back(static_cast<uint8_t>(granule >> (8 * k)));
    le32(p, serial);
    le32(p, seq);
    le32(p, 0);
    p.push_back(255);
    for (int k = 0; k < 255; ++k) p.push_back(255);
    for (size_t k = 0; k < 255 * 255; ++k) p.push_back(data[(from + k) % data.size()]);
    uint32_t crc = oggCrc(p);
    for (int k = 0; k < 4; ++k) p[22 + k] = static_cast<uint8_t>(crc >> (8 * k));
    return p;
}

struct Files {
    Rope tiff, png, jpeg, wav, m4a, mp3, ogg;
    uint64_t tiffSize = 0, pngSize = 0, jpegSize = 0, mp3Frames = 0;
    bool haveJpeg = false, haveM4a = false, haveOgg = false;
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
    // Task 157. The WAV: its data the round
    f.wav = big(store, wavHead(size), round, rounds, {});
    // The M4A: the vectors' ftyp, an mdat of the rounds, the vectors' moov
    std::vector<uint8_t> mh, mt;
    if (m4aParts(opsDir, mh, mt)) {
        be32(mh, static_cast<uint32_t>(size + 8));
        for (char ch : std::string("mdat")) mh.push_back(static_cast<uint8_t>(ch));
        f.m4a = big(store, mh, round, rounds, mt);
        f.haveM4a = true;
    }
    {
        // The MP3: frames of 384 bytes (MPEG-1 layer III, 128 kbit/s at 48 kHz, no padding),
        // their data the random round's, a round of 174,762 frames three times (201 MB)
        std::vector<uint8_t> frames;
        const uint64_t n = 174762;
        frames.reserve(static_cast<size_t>(n * 384));
        for (uint64_t k = 0; k < n; ++k) {
            frames.insert(frames.end(), {0xFF, 0xFB, 0x94, 0x64});
            auto from = w.begin() + static_cast<std::ptrdiff_t>((k * 380) % (w.size() - 380));
            frames.insert(frames.end(), from, from + 380);
        }
        Rope fr = ropeOf(store, frames);
        f.mp3 = big(store, {}, fr, 3, {});
        f.mp3Frames = 3 * n;
    }
    std::vector<uint8_t> og;
    if (vectorFile(opsDir, "ogg-vorbis-a-comment-header-over-pages", og) && og.size() > 27) {
        // Its header pages (granule 0 or none), then pages of our own, three rounds of 1,027
        // (201 MB), then the last page with its granule
        std::vector<uint8_t> pagesHead;
        size_t at = 0;
        uint32_t serial = static_cast<uint32_t>(og[14]) | (uint32_t{og[15]} << 8) |
                          (uint32_t{og[16]} << 16) | (uint32_t{og[17]} << 24);
        uint32_t seq = 0;
        while (at + 27 <= og.size()) {
            size_t segs = og[at + 26], data = 0;
            for (size_t k = 0; k < segs; ++k) data += og[at + 27 + k];
            int64_t g = 0;
            std::memcpy(&g, &og[at + 6], 8);
            if (g > 0) break;
            auto from = og.begin() + static_cast<std::ptrdiff_t>(at);
            pagesHead.insert(pagesHead.end(), from,
                             from + static_cast<std::ptrdiff_t>(27 + segs + data));
            at += 27 + segs + data;
            ++seq;
        }
        std::vector<uint8_t> pages;
        for (uint32_t k = 0; k < 1027; ++k) {
            auto p = oggPage(serial, seq + k, 44100ull * (k + 1), 0, w, k * 65025);
            pages.insert(pages.end(), p.begin(), p.end());
        }
        Rope pr = ropeOf(store, pages);
        auto last = oggPage(serial, seq + 3 * 1027, 441000000, 4, w, 7);
        f.ogg = big(store, pagesHead, pr, 3, last);
        f.haveOgg = true;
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
    // Task 157
    check("a WAV with its data", f.wav, f.wav.size());
    t.check(f.haveM4a, "media: the vectors' M4A with moov after mdat is there");
    if (f.haveM4a) check("an M4A with moov after mdat", f.m4a, f.m4a.size());
    t.check(f.haveOgg, "media: the vectors' Ogg Vorbis is there");
    if (f.haveOgg) {
        // Its header pages, then the last 65,307 bytes
        Parsed p = parse(store, f.ogg);
        std::printf("media: an Ogg Vorbis of %llu bytes: %llu bytes read\n",
                    static_cast<unsigned long long>(f.ogg.size()),
                    static_cast<unsigned long long>(p.r.touched));
        t.check(p.r.touched < 64 * 1024 + 65307, "media: an Ogg reads " +
                                                     std::to_string(p.r.touched) +
                                                     " bytes, more than 64 KiB and a page");
    }
    {
        // Its frames walked: their 4-byte headers, and kilobytes more
        Parsed p = parse(store, f.mp3);
        std::printf("media: a CBR MP3 of %llu bytes (%llu frames): %llu bytes read\n",
                    static_cast<unsigned long long>(f.mp3.size()),
                    static_cast<unsigned long long>(f.mp3Frames),
                    static_cast<unsigned long long>(p.r.touched));
        t.check(p.r.touched <= 4 * f.mp3Frames + 64 * 1024,
                "media: a CBR MP3 reads " + std::to_string(p.r.touched) +
                    " bytes, more than its frames' headers and 64 KiB");
    }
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
    row("Parse media, a WAV of " + std::to_string(f.wav.size() >> 20) + " MiB", f.wav,
        f.wav.size());
    if (f.haveM4a)
        row("Parse media, an M4A of " + std::to_string(f.m4a.size() >> 20) + " MiB, moov last",
            f.m4a, f.m4a.size());
    row("Parse media, a CBR MP3 of " + std::to_string(f.mp3.size() / 1000000) + " MB, walked",
        f.mp3, f.mp3.size());
    if (f.haveOgg)
        row("Parse media, an Ogg Vorbis of " + std::to_string(f.ogg.size() / 1000000) + " MB",
            f.ogg, f.ogg.size());
    std::ofstream o(path);
    o << results.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test
