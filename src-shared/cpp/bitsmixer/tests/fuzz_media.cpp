// Parse media: a libFuzzer target. The fuzzer's bytes: a mode byte, then the rest. The
// mode's low 3 bits pick a format (JPEG, PNG, GIF, WebP, TIFF, BMP, HEIF; 7 is Detect on the bytes
// as they are), and bit 7 the audio ones instead (MP3, FLAC, Ogg, WAV, AIFF, M4A, an
// mp42 ftyp), whose signature the target puts in front of the rest, so Detect always takes that
// format and its reader gets the hostile bytes; bit 3 picks big-endian TIFF (an unsynchronised
// ID3v2.3, RF64, AIFF-C), bit 4 BigTIFF (an ID3v2.4 tag of 2,048 bytes), bits 5 and 6 Most entries
// (4, 64, 4,096, the default). The video: bit 7 with Detect's 7 picks one of 14 to 21 by
// bits 3 to 5 (MP4, MOV, QuickTime without ftyp, 3GP, Matroska, WebM, AVI, FLV); FLV's
// with bit 6 is ASF instead (22: its Header Object's GUID, a size past the end, so the rest is its
// objects, and the count bit 4 picks: 6 or the most).
// BM_FUZZ_MEDIA_FORMAT=0..22 fixes the format (for a run of 60 s per format), and
// BM_FUZZ_MEDIA_TEXT=<an encoding's id> sets the Text encoding (windows-1253, shift_jis,
// utf-16le...), so the readers' ISO-8859-1 and ASCII text goes through its decoder. The rules: no
// crash, no leak, no hang; the same outcome on a rope cut at places (its outputs' bytes, or its
// error and values); the record is one Format JSON writes; the bytes read stay within a few times
// the input (media::Result::touched); and the limits hold. The seeds (scripts/bitsmixer/fuzz.mjs)
// are the vectors' files, so JPEG's include the MPF ones: an index of two and three images in both
// byte orders, and the bad ones (an offset past the file, an image that isn't one, overlapping
// images, a count above the entries).
#include "core/store.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "media/media.h"
#include "record/format.h"
#include "record/record.h"
#include "text/encodings.h"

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
    std::fprintf(stderr, "media: %s\n", what);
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
    const OpSpec* op = findOp("parse.media.parse");
    if (!op) fail("the op isn't in the table");
    Out r;
    RunInputs inputs;
    inputs["in"] = ropeFromBytesCut(store(), in.data(), in.size(),
                                    cut ? cutsOf(in.size(), seed) : std::vector<size_t>{});
    try {
        RunResult res = runOp(store(), *op, params, inputs);
        for (auto& o : res.outputs) r.values.push_back(readAll(o));
    } catch (const OpError& e) {
        r.error = e.id().name;
        for (auto& v : e.values()) r.error += " " + v.name + "=" + v.value;
    }
    return r;
}

// The signature that makes Detect take the format, before the fuzzer's bytes
std::vector<uint8_t> signature(int format, uint8_t mode) {
    switch (format) {
    case 0:
        return {0xFF, 0xD8, 0xFF};
    case 1:
        return {0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 0, 0, 0, 13, 'I', 'H', 'D', 'R'};
    case 2:
        return {'G', 'I', 'F', '8', '9', 'a'};
    case 3:
        return {'R', 'I', 'F', 'F', 0, 0, 0, 0, 'W', 'E', 'B', 'P'};
    case 4:
        if (mode & 0x10)
            return (mode & 8) ? std::vector<uint8_t>{'M', 'M', 0, '+', 0, 8, 0, 0}
                              : std::vector<uint8_t>{'I', 'I', '+', 0, 8, 0, 0, 0};
        return (mode & 8) ? std::vector<uint8_t>{'M', 'M', 0, '*'}
                          : std::vector<uint8_t>{'I', 'I', '*', 0};
    case 5:
        return {'B', 'M', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 124, 0, 0, 0};
    case 6:
        return {0, 0, 0, 24, 'f', 't', 'y', 'p', 'h', 'e', 'i', 'c',
                0, 0, 0, 0,  'm', 'i', 'f', '1', 'h', 'e', 'i', 'c'};
    // Audio. MP3: an empty ID3v2.4 tag (the rest is frames), an unsynchronised ID3v2.3
    // of 2,048 bytes, or an ID3v2.4 of 2,048 (the rest is its frames, then the audio)
    case 7:
        if (mode & 8) return {'I', 'D', '3', 3, 0, 0x80, 0, 0, 0x10, 0};
        if (mode & 0x10) return {'I', 'D', '3', 4, 0, 0, 0, 0, 0x10, 0};
        return {'I', 'D', '3', 4, 0, 0, 0, 0, 0, 0};
    case 8:
        return {'f', 'L', 'a', 'C', 0, 0, 0, 34};
    case 9:
        return {'O', 'g', 'g', 'S', 0};
    case 10:
        return (mode & 8)
                   ? std::vector<uint8_t>{'R',  'F',  '6', '4', 0xFF, 0xFF,
                                          0xFF, 0xFF, 'W', 'A', 'V',  'E'}
                   : std::vector<uint8_t>{'R', 'I', 'F', 'F', 0, 0, 0, 0, 'W', 'A', 'V', 'E'};
    case 11:
        return {'F', 'O', 'R', 'M', 0,   0,
                0,   0,   'A', 'I', 'F', static_cast<uint8_t>((mode & 8) ? 'C' : 'F')};
    case 12:
        return {0,   0,   0, 20, 'f', 't', 'y', 'p', 'M', '4',
                'A', ' ', 0, 0,  0,   0,   'M', '4', 'A', ' '};
    case 13:
        return {0, 0, 0, 16, 'f', 't', 'y', 'p', 'm', 'p', '4', '2', 0, 0, 0, 0};
    // Video. MP4 (isom), MOV (qt), QuickTime without ftyp (a moov of size 0: to the
    // end, so the rest is its boxes), 3GP; Matroska and WebM (the EBML header, then a Segment of
    // unknown size: the rest is its elements); AVI; FLV with audio and video
    case 14:
        return {0, 0, 0, 16, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm', 0, 0, 0, 0};
    case 15:
        return {0, 0, 0, 16, 'f', 't', 'y', 'p', 'q', 't', ' ', ' ', 0, 0, 0, 0};
    case 16:
        return {0, 0, 0, 0, 'm', 'o', 'o', 'v'};
    case 17:
        return {0, 0, 0, 16, 'f', 't', 'y', 'p', '3', 'g', 'p', '6', 0, 0, 0, 0};
    case 18:
    case 19: {
        std::vector<uint8_t> b = {0x1A, 0x45, 0xDF, 0xA3};
        std::string doc = format == 18 ? "matroska" : "webm";
        b.push_back(static_cast<uint8_t>(0x80 | (3 + doc.size())));
        b.insert(b.end(), {0x42, 0x82, static_cast<uint8_t>(0x80 | doc.size())});
        b.insert(b.end(), doc.begin(), doc.end());
        b.insert(b.end(), {0x18, 0x53, 0x80, 0x67, 0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF});
        return b;
    }
    case 20:
        return {'R', 'I', 'F', 'F', 0xFF, 0xFF, 0xFF, 0x7F, 'A', 'V', 'I', ' '};
    case 21:
        return {'F', 'L', 'V', 1, 5, 0, 0, 0, 9, 0, 0, 0, 0};
    // ASF's Header Object, its size past the end, its object count
    case 22: {
        std::vector<uint8_t> b = {0x30, 0x26, 0xB2, 0x75, 0x8E, 0x66, 0xCF, 0x11,
                                  0xA6, 0xD9, 0x00, 0xAA, 0x00, 0x62, 0xCE, 0x6C,
                                  0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x7F};
        uint8_t n = (mode & 0x10) ? 0xFF : 6;
        b.insert(b.end(), {n, n, n, n, 1, 2});
        return b;
    }
    default:
        return {};
    }
}

int fixedFormat() {
#ifdef _MSC_VER
#pragma warning(push)
#pragma warning(disable : 4996) // getenv: read once, on the fuzzer's thread
#endif
    static int f = [] {
        const char* e = std::getenv("BM_FUZZ_MEDIA_FORMAT");
        if (!e || !*e) return -1;
        int v = std::atoi(e);
        return v >= 0 && v <= 22 ? v : -1;
    }();
#ifdef _MSC_VER
#pragma warning(pop)
#endif
    return f;
}

// BM_FUZZ_MEDIA_TEXT's encoding id, "" for the default
const std::string& fixedText() {
#ifdef _MSC_VER
#pragma warning(push)
#pragma warning(disable : 4996) // getenv: read once, on the fuzzer's thread
#endif
    static std::string t = [] {
        const char* e = std::getenv("BM_FUZZ_MEDIA_TEXT");
        return std::string(e && text::findEncoding(e) ? e : "");
    }();
#ifdef _MSC_VER
#pragma warning(pop)
#endif
    return t;
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 1) return 0;
    uint8_t mode = data[0];
    int format = fixedFormat() >= 0 ? fixedFormat() : mode & 7;
    if (fixedFormat() < 0 && format != 7 && (mode & 0x80)) format += 7;
    if (fixedFormat() < 0 && format == 7 && (mode & 0x80)) format = 14 + ((mode >> 3) & 7);
    if (fixedFormat() < 0 && format == 21 && (mode & 0x40)) format = 22;
    std::vector<uint8_t> in = signature(format, mode);
    // A BMP's DIB size and a WebP's RIFF size from the fuzzer's bytes, when it has some
    in.insert(in.end(), data + 1, data + size);
    static const int64_t limits[] = {4, 64, 4096, 1000000};
    RawParams p{{"format", RawParam::ofString("detect")},
                {"maxEntries", RawParam::ofInt(limits[(mode >> 5) & 3])}};
    if (!fixedText().empty()) p["textEncoding"] = RawParam::ofString(fixedText());
    Out whole = run(p, in, false, mode);
    Out cut = run(p, in, true, mode + size);
    if (!(whole == cut)) {
        std::fprintf(stderr, "whole: %s / cut: %s\n", whole.error.c_str(), cut.error.c_str());
        fail("the outcome differs on a cut rope");
    }
    if (!whole.error.empty()) {
        // Only the op's own errors and its limit: never an engine error
        return 0;
    }
    // The record is one Format JSON writes, minified
    Rope rec = ropeFromBytesCut(store(), whole.values.at(0).data(), whole.values.at(0).size(), {});
    record::Reader r(rec);
    if (!r.valid()) fail("the record isn't one");
    {
        ChunkSink sink(store(), UINT64_MAX);
        record::FormatOptions o;
        o.pretty = false;
        record::FormatRun f(r, o);
        try {
            while (!f.step(UINT64_MAX, sink)) {
            }
        } catch (const std::exception&) {
            fail("Format JSON can't write the record");
        }
        sink.finish();
    }
    // The bytes read: the structure, read once or twice (HEIF's boxes; an XMP packet), never far
    // past the input's own size
    {
        Rope whole2 = ropeFromBytesCut(store(), in.data(), in.size(), {});
        ChunkSink out(store());
        media::Detected d = media::detect(whole2);
        if (d.found) {
            try {
                media::Options o;
                o.maxEntries = static_cast<uint64_t>(limits[(mode >> 5) & 3]);
                if (!fixedText().empty()) o.textEncoding = text::findEncoding(fixedText());
                media::Result res = media::parse(d.format, whole2, store(), UINT64_MAX, out, o);
                if (res.touched > 8 * in.size() + 4096) fail("it read more than 8 times its input");
            } catch (const media::MediaError&) {
            } catch (const media::LimitReached&) {
            }
        }
        out.finish();
    }
    return 0;
}
