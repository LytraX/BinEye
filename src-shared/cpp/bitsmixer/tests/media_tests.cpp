// Parse media's reads: it reads the structure, never the payload. A TIFF with one strip
// of 1 GiB and a PNG with one IDAT of 1 GiB (their data a 64 MiB round shared 16 times, so they
// cost no memory) and a 20 MB camera JPEG (the vectors' camera JPEG, its scan data grown) are
// parsed, and the bytes each run reads of its input (media::Result::touched) must be kilobytes,
// not the file. The audio the same way: a 1 GiB WAV, a 1 GiB M4A with moov after mdat (the
// vectors' own, its mdat grown), a 200 MB CBR MP3 with no Xing header (its frames walked: 4 bytes
// read a frame), and a 200 MB Ogg Vorbis (the vectors' header pages, then pages of our own: its
// granule found in the last 65,307 bytes). The video: a 1 GiB MP4 with moov after mdat (the
// vectors' MP4, its mdat grown), a 1 GiB Matroska with a SeekHead to its Tags after the Clusters
// and one without (its 1,024 Clusters of 1 MiB skipped by their sizes), and a 1 GiB OpenDML AVI
// (the vectors' hdrl, a RIFF AVI and an AVIX RIFF of 512 MiB of movi each). `--bench-media
// <out.json>`: their times, best of 5 (never in CI). The Text encoding: an MP3 whose ID3v2.3 text
// of encoding 0 and ID3v1 are Windows-1253 Greek, made here (media-oracle.py --generated makes the
// full records when the tests run, never committed: made.json is near 1 MB), read with the Text
// encoding and without. ASF: a 1 GiB WMV (the vectors' WMV that
// Windows' MediaTranscoder wrote: its Header Object, a Data Object of 1 GiB, its Simple Index), and
// a WMA made here (File Properties, a WMA 2 stream, a Content Description in Greek, an Extended
// Content Description with WM/AlbumTitle, WM/TrackNumber and WM/Picture), its record checked.
// A baseline JPEG whose 16 MiB scan has a stuffed FF 00 every 200 bytes and a
// restart marker every 4 KiB, its EOI, then a second JPEG of 1 MiB (as MPF stores one) and bytes
// after it, so the file doesn't end with EOI and the scan is searched: each byte of it read once,
// the whole file's bytes and one window at most. An MPF file (made here: a primary and a large
// thumbnail, each with a 16 MiB scan) is read by its index: its scan data ends at the first image's
// EOI, its second image is a node with its markers, bytes after it give the trailing warning, and
// neither scan is read.
#include "check.h"
#include "core/store.h"
#include "engine/run.h"
#include "media/media.h"
#include "text/encodings.h"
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

// The vectors' file whose name starts with `prefix` (an M4A, an MP4): its ftyp (the head) and moov
// (the tail)
bool boxParts(const std::string& opsDir, const char* prefix, std::vector<uint8_t>& head,
              std::vector<uint8_t>& tail) {
    std::vector<uint8_t> b;
    if (!vectorFile(opsDir, prefix, b)) return false;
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

// EBML. A size of `len` bytes (RFC 8794's VINT), and an element of `data`
void vint(std::vector<uint8_t>& b, uint64_t v, int len) {
    v |= uint64_t{1} << (7 * len);
    for (int k = len - 1; k >= 0; --k) b.push_back(static_cast<uint8_t>(v >> (8 * k)));
}

void el(std::vector<uint8_t>& b, uint32_t id, const std::vector<uint8_t>& data) {
    for (int k = 3; k >= 0; --k)
        if (id >> (8 * k)) b.push_back(static_cast<uint8_t>(id >> (8 * k)));
    vint(b, data.size(), 8);
    b.insert(b.end(), data.begin(), data.end());
}

std::vector<uint8_t> uintEl(uint32_t id, uint64_t v) {
    std::vector<uint8_t> d, b;
    for (int k = 7; k >= 0; --k) d.push_back(static_cast<uint8_t>(v >> (8 * k)));
    el(b, id, d);
    return b;
}

std::vector<uint8_t> textEl(uint32_t id, const std::string& t) {
    std::vector<uint8_t> b;
    el(b, id, std::vector<uint8_t>(t.begin(), t.end()));
    return b;
}

std::vector<uint8_t> join(std::initializer_list<std::vector<uint8_t>> parts) {
    std::vector<uint8_t> b;
    for (auto& p : parts) b.insert(b.end(), p.begin(), p.end());
    return b;
}

// A 1 GiB Matroska: 1,024 Clusters of 1 MiB (the round's slices), Info and Tracks before them,
// Tags after; `seek`: a SeekHead first naming Info, Tracks and Tags
Rope mkvBig(Store& store, const Rope& round, bool seek) {
    const uint64_t cluster = 1u << 20, n = 1024;
    double ms = 3600.0 * 1000; // an hour in ms, TimestampScale's 1,000,000 ns
    uint64_t bits;
    std::memcpy(&bits, &ms, 8);
    std::vector<uint8_t> dur;
    for (int k = 7; k >= 0; --k) dur.push_back(static_cast<uint8_t>(bits >> (8 * k)));
    std::vector<uint8_t> durEl, info, tracks, tags, video, entry;
    el(durEl, 0x4489, dur);
    el(info, 0x1549A966, join({uintEl(0x2AD7B1, 1000000), durEl}));
    el(video, 0xE0, join({uintEl(0xB0, 1920), uintEl(0xBA, 1080)}));
    el(entry, 0xAE, join({uintEl(0xD7, 1), uintEl(0x83, 1), textEl(0x86, "V_VP9"), video}));
    el(tracks, 0x1654AE6B, entry);
    std::vector<uint8_t> st, tag;
    el(st, 0x67C8, join({textEl(0x45A3, "TITLE"), textEl(0x4487, "A long film")}));
    el(tag, 0x7373, st);
    el(tags, 0x1254C367, tag);
    // The SeekHead: three Seeks of 8-byte positions (its size is the same whatever they are)
    auto seekHead = [&](uint64_t pi, uint64_t pt, uint64_t pg) {
        std::vector<uint8_t> b, kids;
        auto one = [&](uint32_t id, uint64_t pos) {
            std::vector<uint8_t> s2, idb, e;
            for (int k = 3; k >= 0; --k) idb.push_back(static_cast<uint8_t>(id >> (8 * k)));
            el(s2, 0x53AB, idb);
            auto p = uintEl(0x53AC, pos);
            s2.insert(s2.end(), p.begin(), p.end());
            el(e, 0x4DBB, s2);
            kids.insert(kids.end(), e.begin(), e.end());
        };
        one(0x1549A966, pi);
        one(0x1654AE6B, pt);
        one(0x1254C367, pg);
        el(b, 0x114D9B74, kids);
        return b;
    };
    uint64_t shSize = seek ? seekHead(0, 0, 0).size() : 0;
    const uint64_t clusterHead = 4 + 8;
    uint64_t pi = shSize, pt = pi + info.size(), pc = pt + tracks.size();
    uint64_t pg = pc + n * (clusterHead + cluster);
    std::vector<uint8_t> head;
    el(head, 0x1A45DFA3,
       join({uintEl(0x4286, 1), uintEl(0x42F7, 1), textEl(0x4282, "matroska"), uintEl(0x4287, 4),
             uintEl(0x4285, 2)}));
    for (uint8_t ch : {uint8_t{0x18}, uint8_t{0x53}, uint8_t{0x80}, uint8_t{0x67}})
        head.push_back(ch);
    vint(head, pg + tags.size(), 8);
    if (seek) {
        auto sh = seekHead(pi, pt, pg);
        head.insert(head.end(), sh.begin(), sh.end());
    }
    head.insert(head.end(), info.begin(), info.end());
    head.insert(head.end(), tracks.begin(), tracks.end());
    Rope r = ropeOf(store, head);
    for (uint64_t k = 0; k < n; ++k) {
        std::vector<uint8_t> ch = {0x1F, 0x43, 0xB6, 0x75};
        vint(ch, cluster, 8);
        uint64_t from = (k * cluster) % (round.size() - cluster);
        r = Rope::concat(r, ropeOf(store, ch));
        r = Rope::concat(r, round.slice(from, from + cluster));
    }
    return Rope::concat(r, ropeOf(store, tags));
}

// A 1 GiB OpenDML AVI: the vectors' AVI's hdrl, a RIFF AVI with 512 MiB of movi, an AVIX RIFF
// with 512 MiB more
bool aviBig(Store& store, const std::string& opsDir, const Rope& round, Rope& out) {
    std::vector<uint8_t> b;
    if (!vectorFile(opsDir, "avi-opendml-dmlh-indx-an-avix-riff", b) || b.size() < 20) return false;
    uint32_t hdrlSize = static_cast<uint32_t>(b[16]) | (uint32_t{b[17]} << 8) |
                        (uint32_t{b[18]} << 16) | (uint32_t{b[19]} << 24);
    if (12 + 8 + uint64_t{hdrlSize} > b.size()) return false;
    std::vector<uint8_t> hdrl(b.begin() + 12, b.begin() + 12 + 8 + hdrlSize);
    const uint64_t half = uint64_t{512} << 20;
    auto riff = [&](const char* type, const std::vector<uint8_t>& lead) {
        std::vector<uint8_t> h = {'R', 'I', 'F', 'F'};
        le32(h, static_cast<uint32_t>(4 + lead.size() + 12 + half));
        for (int k = 0; k < 4; ++k) h.push_back(static_cast<uint8_t>(type[k]));
        h.insert(h.end(), lead.begin(), lead.end());
        for (char ch : std::string("LIST")) h.push_back(static_cast<uint8_t>(ch));
        le32(h, static_cast<uint32_t>(4 + half));
        for (char ch : std::string("movi")) h.push_back(static_cast<uint8_t>(ch));
        return h;
    };
    out = big(store, riff("AVI ", hdrl), round, half / round.size(), {});
    out = Rope::concat(out, big(store, riff("AVIX", {}), round, half / round.size(), {}));
    return true;
}

// A GUID's 16 stored bytes from its text (the first three fields little-endian)
std::vector<uint8_t> guid(const char* t) {
    std::vector<uint8_t> v;
    auto nib = [](char c) { return c <= '9' ? c - '0' : (c & ~0x20) - 'A' + 10; };
    for (const char* p = t; *p; ++p) {
        if (*p == '-') continue;
        v.push_back(static_cast<uint8_t>(nib(p[0]) * 16 + nib(p[1])));
        ++p;
    }
    std::swap(v[0], v[3]);
    std::swap(v[1], v[2]);
    std::swap(v[4], v[5]);
    std::swap(v[6], v[7]);
    return v;
}
void le64(std::vector<uint8_t>& b, uint64_t v) {
    le32(b, static_cast<uint32_t>(v));
    le32(b, static_cast<uint32_t>(v >> 32));
}
// An ASF object: its GUID, its size, its body
std::vector<uint8_t> asfObj(const char* g, const std::vector<uint8_t>& body) {
    std::vector<uint8_t> o = guid(g);
    le64(o, 24 + body.size());
    o.insert(o.end(), body.begin(), body.end());
    return o;
}
// UTF-8 to UTF-16LE (the BMP only, as the tests' texts are), with its NUL
std::vector<uint8_t> w16(const std::string& s) {
    std::vector<uint8_t> o;
    for (size_t i = 0; i < s.size();) {
        auto c = static_cast<uint8_t>(s[i]);
        uint32_t cp = c;
        size_t n = c < 0x80 ? 1 : c < 0xE0 ? 2 : 3;
        if (n == 2) cp = ((c & 0x1Fu) << 6) | (static_cast<uint8_t>(s[i + 1]) & 0x3Fu);
        if (n == 3)
            cp = ((c & 0x0Fu) << 12) | ((static_cast<uint8_t>(s[i + 1]) & 0x3Fu) << 6) |
                 (static_cast<uint8_t>(s[i + 2]) & 0x3Fu);
        le16(o, cp);
        i += n;
    }
    le16(o, 0);
    return o;
}

// A 1 GiB WMV: the vectors' WMV's Header Object, a Data Object of 1 GiB of rounds, then the
// file's own objects after its Data Object (its Simple Index)
bool wmvBig(Store& store, const std::string& opsDir, const Rope& round, uint64_t rounds,
            Rope& out) {
    std::vector<uint8_t> b;
    if (!vectorFile(opsDir, "windows-mediatranscoder.wmv", b) || b.size() < 30) return false;
    uint64_t h = 0;
    for (int k = 7; k >= 0; --k) h = (h << 8) | b[16 + static_cast<size_t>(k)];
    if (h + 50 > b.size()) return false;
    uint64_t d = 0;
    for (int k = 7; k >= 0; --k) d = (d << 8) | b[h + 16 + static_cast<size_t>(k)];
    if (h + d > b.size()) return false;
    std::vector<uint8_t> head(b.begin(), b.begin() + static_cast<ptrdiff_t>(h + 50));
    uint64_t size = 50 + rounds * round.size();
    for (int k = 0; k < 8; ++k)
        head[h + 16 + static_cast<size_t>(k)] = static_cast<uint8_t>(size >> (8 * k));
    std::vector<uint8_t> tail(b.begin() + static_cast<ptrdiff_t>(h + d), b.end());
    out = big(store, head, round, rounds, tail);
    return true;
}

// A JPEG whose scan is `scanRounds` rounds of 64 KiB (a stuffed FF 00 every 200
// bytes, a restart marker every 4 KiB), its EOI, a second JPEG of 1 MiB, then `tail` zero bytes
Rope jpegScan(Store& store, uint64_t scanRounds, size_t tail) {
    const std::vector<uint8_t> head = {
        0xFF, 0xD8,                                                            // SOI
        0xFF, 0xC0, 0,    17, 8, 0, 16, 0, 16,   3, 1,    0x22, 0,    2, 0x11, // SOF0, 16 x 16
        1,    3,    0x11, 1,                                                   //
        0xFF, 0xDA, 0,    12, 3, 1, 0,  2, 0x11, 3, 0x11, 0,    0x3F, 0};      // SOS
    std::vector<uint8_t> w(65536);
    for (size_t i = 0; i < w.size(); ++i) w[i] = static_cast<uint8_t>(0x11 + i % 0xD0);
    for (size_t i = 100; i + 1 < w.size(); i += 200) {
        w[i] = 0xFF;
        w[i + 1] = 0x00;
    }
    for (size_t i = 4000, r = 0; i + 1 < w.size(); i += 4096, ++r) {
        w[i] = 0xFF;
        w[i + 1] = static_cast<uint8_t>(0xD0 + r % 8);
    }
    Rope round = ropeOf(store, w);
    std::vector<uint8_t> eoi = {0xFF, 0xD9};
    Rope first = big(store, head, round, scanRounds, eoi);
    Rope second = big(store, head, round, 16, eoi);
    Rope r = Rope::concat(first, second);
    if (tail) r = Rope::concat(r, ropeOf(store, std::vector<uint8_t>(tail, 0)));
    return r;
}

struct Files {
    Rope tiff, png, jpeg, wav, m4a, mp3, ogg;
    Rope mp4, mkvSeek, mkvWalk, avi; // the video
    Rope wmv;                        // ASF
    Rope jpegScan;                   // a JPEG's scan searched for EOI
    uint64_t tiffSize = 0, pngSize = 0, jpegSize = 0, mp3Frames = 0;
    bool haveJpeg = false, haveM4a = false, haveOgg = false, haveMp4 = false, haveAvi = false,
         haveWmv = false;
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
    // The audio. The WAV: its data the round
    f.wav = big(store, wavHead(size), round, rounds, {});
    // The M4A: the vectors' ftyp, an mdat of the rounds, the vectors' moov
    std::vector<uint8_t> mh, mt;
    if (boxParts(opsDir, "m4a-moov-after-mdat", mh, mt)) {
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
    // The video. The MP4: the vectors' ftyp, an mdat of the rounds, the vectors' moov
    std::vector<uint8_t> vh, vt;
    if (boxParts(opsDir, "mp4-h-264-rotated-90", vh, vt)) {
        be32(vh, static_cast<uint32_t>(size + 8));
        for (char ch : std::string("mdat")) vh.push_back(static_cast<uint8_t>(ch));
        f.mp4 = big(store, vh, round, rounds, vt);
        f.haveMp4 = true;
    }
    f.mkvSeek = mkvBig(store, round, true);
    f.mkvWalk = mkvBig(store, round, false);
    f.haveAvi = aviBig(store, opsDir, round, f.avi);
    f.haveWmv = wmvBig(store, opsDir, round, rounds, f.wmv);
    f.jpegScan = jpegScan(store, 256, 16);
    return f;
}

// An ID3v2.3 tag with TIT2 of encoding 0, two MPEG-1 Layer III frames (128 kbit/s,
// 44.1 kHz: 417 bytes each) and an ID3v1 tag, its text the bytes given
std::vector<uint8_t> legacyMp3(const std::string& title, const std::string& v1title) {
    std::vector<uint8_t> frame = {'T', 'I', 'T', '2'};
    be32(frame, static_cast<uint32_t>(title.size() + 1));
    frame.insert(frame.end(), {0, 0, 0});
    frame.insert(frame.end(), title.begin(), title.end());
    std::vector<uint8_t> b = {'I', 'D', '3', 3, 0, 0, 0, 0, 0, static_cast<uint8_t>(frame.size())};
    b.insert(b.end(), frame.begin(), frame.end());
    for (int k = 0; k < 2; ++k) {
        std::vector<uint8_t> f(417, 0);
        f[0] = 0xFF;
        f[1] = 0xFB;
        f[2] = 0x90;
        f[3] = 0x44;
        b.insert(b.end(), f.begin(), f.end());
    }
    std::vector<uint8_t> v1(128, 0);
    v1[0] = 'T';
    v1[1] = 'A';
    v1[2] = 'G';
    std::copy(v1title.begin(), v1title.end(), v1.begin() + 3);
    v1[127] = 17;
    b.insert(b.end(), v1.begin(), v1.end());
    return b;
}

bool has(const std::vector<uint8_t>& hay, const std::string& needle) {
    // As bytes: a char above 0x7F is negative where char is signed
    const std::vector<uint8_t> n(needle.begin(), needle.end());
    return std::search(hay.begin(), hay.end(), n.begin(), n.end()) != hay.end();
}

void runTextEncodingTests(Tally& t, Store& store) {
    // "Το τραγούδι" and "ΑΓΝΩΣΤΟΣ" in Windows-1253
    const std::string title = "\xD4\xEF \xF4\xF1\xE1\xE3\xEF\xFD\xE4\xE9";
    const std::string caps = "\xC1\xC3\xCD\xD9\xD3\xD4\xCF\xD3";
    std::vector<uint8_t> mp3 = legacyMp3(title, caps);
    Rope in = ropeOf(store, mp3);
    auto record = [&](const text::Encoding* e) {
        media::Options o;
        o.textEncoding = e;
        ChunkSink out(store);
        media::parse(media::detect(in).format, in, store, UINT64_MAX, out, o);
        return readRope(out.finish());
    };
    const text::Encoding* greek = text::findEncoding("windows-1253");
    t.check(greek != nullptr, "media: the engine has Windows-1253");
    if (!greek) return;
    std::vector<uint8_t> chosen = record(greek), spec = record(nullptr);
    t.check(
        has(chosen,
            "\xCE\xA4\xCE\xBF \xCF\x84\xCF\x81\xCE\xB1\xCE\xB3\xCE\xBF\xCF\x8D\xCE\xB4\xCE\xB9"),
        "media: Windows-1253 chosen reads ID3v2's encoding 0 as Greek");
    t.check(has(chosen, "\xCE\x91\xCE\x93\xCE\x9D\xCE\xA9\xCE\xA3\xCE\xA4\xCE\x9F\xCE\xA3"),
            "media: Windows-1253 chosen reads ID3v1 as Greek");
    t.check(has(chosen, "textEncoding") && has(chosen, "windows-1253"),
            "media: the record says the Text encoding chosen");
    // The default: ISO-8859-1, as the specifications say (mojibake, "ÁÃÍÙÓÔÏÓ")
    t.check(has(spec, "\xC3\x81\xC3\x83\xC3\x8D\xC3\x99\xC3\x93\xC3\x94\xC3\x8F\xC3\x93"),
            "media: the default reads ID3v1 as ISO-8859-1");
    t.check(!has(spec, "textEncoding"), "media: the default record has no textEncoding");
}

// A WMA made here, its record checked
void runAsfTests(Tally& t, Store& store) {
    std::vector<uint8_t> fp = guid("4F2E2A1B-3C4D-4E5F-8091-A2B3C4D5E6F7");
    for (uint64_t v : {uint64_t{0}, uint64_t{0}, uint64_t{1}}) le64(fp, v);
    le64(fp, 51120000); // the play duration, 100 ns
    le64(fp, 20000000); // the send duration
    le64(fp, 3000);     // the preroll, ms
    for (uint32_t v : {2u, 4488u, 4488u, 96000u}) le32(fp, v);
    std::vector<uint8_t> wfx;
    le16(wfx, 0x0161);
    le16(wfx, 2);
    le32(wfx, 44100);
    le32(wfx, 12000);
    le16(wfx, 4459);
    le16(wfx, 16);
    le16(wfx, 0);
    std::vector<uint8_t> sp = guid("F8699E40-5B4D-11CF-A8FD-00805F5C442B");
    std::vector<uint8_t> nec = guid("20FB5700-5B55-11CF-A8FD-00805F5C442B");
    sp.insert(sp.end(), nec.begin(), nec.end());
    le64(sp, 0);
    le32(sp, static_cast<uint32_t>(wfx.size()));
    le32(sp, 0);
    le16(sp, 1);
    le32(sp, 0);
    sp.insert(sp.end(), wfx.begin(), wfx.end());
    // "Το τραγούδι" by "Άγνωστος"
    const std::string titleText =
        "\xCE\xA4\xCE\xBF \xCF\x84\xCF\x81\xCE\xB1\xCE\xB3\xCE\xBF\xCF\x8D\xCE\xB4\xCE\xB9";
    const std::string authorText =
        "\xCE\x86\xCE\xB3\xCE\xBD\xCF\x89\xCF\x83\xCF\x84\xCE\xBF\xCF\x82";
    std::vector<uint8_t> title = w16(titleText), author = w16(authorText), empty = w16("");
    std::vector<uint8_t> cd;
    for (auto* x : {&title, &author, &empty, &empty, &empty})
        le16(cd, static_cast<uint32_t>(x->size()));
    for (auto* x : {&title, &author, &empty, &empty, &empty})
        cd.insert(cd.end(), x->begin(), x->end());
    std::vector<uint8_t> ecd;
    le16(ecd, 3);
    auto attr = [&](const char* name, uint32_t type, const std::vector<uint8_t>& v) {
        std::vector<uint8_t> n = w16(name);
        le16(ecd, static_cast<uint32_t>(n.size()));
        ecd.insert(ecd.end(), n.begin(), n.end());
        le16(ecd, type);
        le16(ecd, static_cast<uint32_t>(v.size()));
        ecd.insert(ecd.end(), v.begin(), v.end());
    };
    attr("WM/AlbumTitle", 0, w16("An album"));
    std::vector<uint8_t> seven;
    le32(seven, 7);
    attr("WM/TrackNumber", 3, seven);
    const std::vector<uint8_t> png = {0x89, 'P', 'N', 'G', 13, 10, 26, 10, 1, 2, 3, 4};
    std::vector<uint8_t> pic = {3};
    le32(pic, static_cast<uint32_t>(png.size()));
    for (const auto& x : {w16("image/png"), w16("Front cover")})
        pic.insert(pic.end(), x.begin(), x.end());
    pic.insert(pic.end(), png.begin(), png.end());
    attr("WM/Picture", 1, pic);
    std::vector<uint8_t> kids = join({asfObj("8CABDCA1-A947-11CF-8EE4-00C00C205365", fp),
                                      asfObj("B7DC0791-A9B7-11CF-8EE6-00C00C205365", sp),
                                      asfObj("75B22633-668E-11CF-A6D9-00AA0062CE6C", cd),
                                      asfObj("D2D0A440-E307-11D2-97F0-00A0C95EA850", ecd)});
    std::vector<uint8_t> hb;
    le32(hb, 4);
    hb.push_back(1);
    hb.push_back(2);
    hb.insert(hb.end(), kids.begin(), kids.end());
    std::vector<uint8_t> file = asfObj("75B22630-668E-11CF-A6D9-00AA0062CE6C", hb);
    std::vector<uint8_t> data = guid("4F2E2A1B-3C4D-4E5F-8091-A2B3C4D5E6F7");
    le64(data, 1);
    le16(data, 0x101);
    data.resize(data.size() + 64);
    std::vector<uint8_t> dobj = asfObj("75B22636-668E-11CF-A6D9-00AA0062CE6C", data);
    file.insert(file.end(), dobj.begin(), dobj.end());
    Rope in = ropeOf(store, file);
    media::Detected d = media::detect(in);
    t.check(d.found && d.format == media::Format::Asf && d.word == "wma",
            "media: Detect calls our WMA an ASF, a wma");
    ChunkSink out(store);
    media::Result r =
        media::parse(media::Format::Asf, in, store, UINT64_MAX, out, media::Options{});
    std::vector<uint8_t> rec = readRope(out.finish());
    t.check(r.format == "wma", "media: our WMA is a wma");
    t.check(has(rec, "\"num\":21120000,\"den\":10000000,\"decimal\":2.112") &&
                has(rec, "\"durationFrom\":\"asf\""),
            "media: our WMA's duration is its play duration less its preroll");
    t.check(has(rec, "\"title\":\"" + titleText + "\"") &&
                has(rec, "\"artist\":\"" + authorText + "\""),
            "media: our WMA's Content Description, UTF-16, as its title and artist");
    t.check(has(rec, "\"album\":\"An album\"") && has(rec, "\"track\":7"),
            "media: our WMA's WM/AlbumTitle and WM/TrackNumber as its album and track");
    t.check(has(rec, "\"codecName\":\"Windows Media Audio 2\"") && has(rec, "\"sampleRate\":44100"),
            "media: our WMA's stream");
    t.check(r.pictures.size() == 1 && r.pictures[0].size == png.size() &&
                r.pictures[0].offset + png.size() <= file.size() &&
                std::equal(png.begin(), png.end(),
                           file.begin() + static_cast<ptrdiff_t>(r.pictures[0].offset)),
            "media: our WMA's WM/Picture is its PNG's range");
    t.check(
        has(rec, "\"description\":\"Front cover\"") && has(rec, "\"typeName\":\"Cover (front)\""),
        "media: our WMA's picture's type and description");
}

// An MPF file (CIPA DC-007, little-endian): a primary image whose APP2 MPF holds an MP Index IFD
// of two entries, its scan `rounds1` rounds of 64 KiB, its EOI; a large thumbnail of `rounds2`
// rounds after it; then `tail` bytes. Both scans look like scans (stuffed FF 00s, restarts), so a
// search would read them
struct MpfFile {
    Rope rope;
    uint64_t sosEnd = 0, first = 0, second = 0;
};
MpfFile mpfFile(Store& store, uint64_t rounds1, uint64_t rounds2, size_t tail) {
    const std::vector<uint8_t> frame = {
        0xFF, 0xC0, 0,    17, 8, 0, 16, 0, 16,   3, 1,    0x22, 0,    2, 0x11, // SOF0, 16 x 16
        1,    3,    0x11, 1,                                                   //
        0xFF, 0xDA, 0,    12, 3, 1, 0,  2, 0x11, 3, 0x11, 0,    0x3F, 0};      // SOS
    std::vector<uint8_t> w(65536);
    for (size_t i = 0; i < w.size(); ++i) w[i] = static_cast<uint8_t>(0x11 + i % 0xD0);
    for (size_t i = 100; i + 1 < w.size(); i += 200) {
        w[i] = 0xFF;
        w[i + 1] = 0x00;
    }
    for (size_t i = 4000, r = 0; i + 1 < w.size(); i += 4096, ++r) {
        w[i] = 0xFF;
        w[i + 1] = static_cast<uint8_t>(0xD0 + r % 8);
    }
    Rope round = ropeOf(store, w);
    const std::vector<uint8_t> eoi = {0xFF, 0xD9};
    // The MP block: its header, the index IFD (MPFVersion, NumberOfImages, MPEntry), no next IFD,
    // then the 32 bytes of MPEntry
    const uint32_t entriesAt = 8 + 2 + 3 * 12 + 4;
    std::vector<uint8_t> mp = {'I', 'I', 42, 0};
    le32(mp, 8);
    le16(mp, 3);
    auto e = [&](uint16_t tag, uint16_t type, uint32_t count, uint32_t value) {
        le16(mp, tag);
        le16(mp, type);
        le32(mp, count);
        le32(mp, value);
    };
    e(0xB000, 7, 4, 0x30303130); // "0100"
    e(0xB001, 4, 1, 2);
    e(0xB002, 7, 32, entriesAt);
    le32(mp, 0);
    std::vector<uint8_t> head1 = {0xFF, 0xD8, 0xFF, 0xE2, 0, 0, 'M', 'P', 'F', 0};
    const uint64_t header = head1.size();
    const size_t segAt = 2;
    const size_t entryPos = head1.size() + mp.size();
    head1.insert(head1.end(), mp.begin(), mp.end());
    head1.resize(head1.size() + 32);
    const size_t segLen = head1.size() - segAt - 2;
    head1[segAt + 2] = static_cast<uint8_t>(segLen >> 8);
    head1[segAt + 3] = static_cast<uint8_t>(segLen);
    head1.insert(head1.end(), frame.begin(), frame.end());
    std::vector<uint8_t> head2 = {0xFF, 0xD8};
    head2.insert(head2.end(), frame.begin(), frame.end());
    MpfFile f;
    f.sosEnd = head1.size();
    f.first = head1.size() + rounds1 * w.size() + 2;
    f.second = head2.size() + rounds2 * w.size() + 2;
    std::vector<uint8_t> entries;
    le32(entries, 0x20030000); // representative, baseline MP primary image
    le32(entries, static_cast<uint32_t>(f.first));
    le32(entries, 0);
    le32(entries, 0);
    le32(entries, 0x00010001); // a large thumbnail
    le32(entries, static_cast<uint32_t>(f.second));
    le32(entries, static_cast<uint32_t>(f.first - header));
    le32(entries, 0);
    std::copy(entries.begin(), entries.end(), head1.begin() + static_cast<ptrdiff_t>(entryPos));
    f.rope = Rope::concat(big(store, head1, round, rounds1, eoi),
                          big(store, head2, round, rounds2, eoi));
    if (tail) f.rope = Rope::concat(f.rope, ropeOf(store, std::vector<uint8_t>(tail, 0x55)));
    return f;
}

void runMpfTests(Tally& t, Store& store) {
    auto record = [&](const Rope& in, media::Result& r) {
        ChunkSink out(store);
        r = media::parse(media::Format::Jpeg, in, store, UINT64_MAX, out, media::Options{});
        return readRope(out.finish());
    };
    auto node = [](const std::string& name, uint64_t offset, uint64_t size) {
        return "\"name\":\"" + name + "\",\"offset\":" + std::to_string(offset) +
               ",\"size\":" + std::to_string(size);
    };
    // 16 MiB scans in both images, nothing after the second
    MpfFile f = mpfFile(store, 256, 256, 0);
    media::Result r;
    std::vector<uint8_t> rec = record(f.rope, r);
    t.check(has(rec, node("scan data", f.sosEnd, f.first - 2 - f.sosEnd)) &&
                has(rec, node("EOI", f.first - 2, 2)),
            "media: an MPF file's scan data ends at its first image's EOI, as its index states");
    t.check(has(rec, node("image 2: large thumbnail (VGA equivalent)", f.first, f.second)),
            "media: an MPF file's second image is a node of its range, named by its type");
    t.check(has(rec, node("SOS", f.first + 2 + 19, 14)) &&
                has(rec, node("EOI", f.first + f.second - 2, 2)),
            "media: an MPF file's second image's markers are read, to its SOS");
    t.check(!has(rec, "\"code\":\"trailing\""),
            "media: an MPF file whose images fill it has no trailing warning");
    t.check(
        r.pictures.size() == 1 && r.pictures[0].offset == f.first && r.pictures[0].size == f.second,
        "media: an MPF file's second image is a picture");
    t.check(r.touched < 64 * 1024, "media: an MPF file of 32 MiB reads " +
                                       std::to_string(r.touched) + " bytes, more than 64 KiB");
    // Bytes after the last image: the warning, and still no search through the scans
    MpfFile g = mpfFile(store, 256, 256, 100);
    rec = record(g.rope, r);
    t.check(has(rec, "\"code\":\"trailing\",\"offset\":" + std::to_string(g.first + g.second)),
            "media: an MPF file's bytes after its last image give the trailing warning");
    t.check(r.touched < 64 * 1024, "media: an MPF file with bytes after it reads " +
                                       std::to_string(r.touched) + " bytes, more than 64 KiB");
    std::printf("media: an MPF file of %llu bytes, its scans 16 MiB each: %llu bytes read\n",
                static_cast<unsigned long long>(g.rope.size()),
                static_cast<unsigned long long>(r.touched));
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
    runTextEncodingTests(t, store);
    runAsfTests(t, store);
    runMpfTests(t, store);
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
    // The audio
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
    // The video
    t.check(f.haveMp4, "media: the vectors' MP4 is there");
    if (f.haveMp4) check("an MP4 with moov after mdat", f.mp4, f.mp4.size());
    check("a Matroska with a SeekHead", f.mkvSeek, f.mkvSeek.size());
    check("a Matroska without a SeekHead (1,024 Clusters skipped)", f.mkvWalk, f.mkvWalk.size());
    t.check(f.haveAvi, "media: the vectors' OpenDML AVI is there");
    if (f.haveAvi) check("an OpenDML AVI", f.avi, f.avi.size());
    // ASF
    t.check(f.haveWmv, "media: the vectors' WMV is there");
    if (f.haveWmv) check("a WMV with a Data Object of 1 GiB", f.wmv, f.wmv.size());
    {
        // Its scan searched for EOI, each byte read once
        Parsed p = parse(store, f.jpegScan);
        std::printf(
            "media: a JPEG with a 16 MiB scan and data after its EOI, %llu bytes: %llu "
            "bytes read\n",
            static_cast<unsigned long long>(f.jpegScan.size()),
            static_cast<unsigned long long>(p.r.touched));
        t.check(p.r.touched <= f.jpegScan.size() + 65536,
                "media: a JPEG's scan search reads " + std::to_string(p.r.touched) +
                    " bytes, more than the file and 64 KiB");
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
    // The video
    if (f.haveMp4)
        row("Parse media, an MP4 of " + std::to_string(f.mp4.size() >> 20) + " MiB, moov last",
            f.mp4, f.mp4.size());
    row("Parse media, a Matroska of " + std::to_string(f.mkvSeek.size() >> 20) + " MiB, SeekHead",
        f.mkvSeek, f.mkvSeek.size());
    row("Parse media, a Matroska of " + std::to_string(f.mkvWalk.size() >> 20) + " MiB, walked",
        f.mkvWalk, f.mkvWalk.size());
    if (f.haveAvi)
        row("Parse media, an OpenDML AVI of " + std::to_string(f.avi.size() >> 20) + " MiB", f.avi,
            f.avi.size());
    if (f.haveWmv)
        row("Parse media, a WMV of " + std::to_string(f.wmv.size() >> 20) + " MiB", f.wmv,
            f.wmv.size());
    row("Parse media, a JPEG, its 16 MiB scan searched", f.jpegScan, f.jpegScan.size());
    std::ofstream o(path);
    o << results.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test
