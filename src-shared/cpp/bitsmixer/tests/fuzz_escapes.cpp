// The charcode and escape ops under libFuzzer + AddressSanitizer, one family a build:
// - bm-fuzz-charcode (BM_FUZZ_CHARCODE): To Charcode and From Charcode;
// - bm-fuzz-string_escape (BM_FUZZ_STRING): Escape string and Unescape string;
// - bm-fuzz-unicode_escape (BM_FUZZ_UNICODE): Escape Unicode and Unescape Unicode.
// The fuzzer's bytes: a parameters byte, a cuts byte, then the input. Every value is a rope cut at
// places the cuts byte picks, in a store of 4 KiB chunks, so a character or an escape crosses
// pieces anywhere.
// - The reading op (From Charcode, Unescape string, Unescape Unicode) on the input: a value, or a
//   refusal in words (an OpError), never anything else.
// - The writing op on the input, then the reading op on what it wrote: the input again. The
//   writing op refuses only text that isn't UTF-8 (Escape string's C takes any bytes). Escape
//   string's Non-ASCII too writes ASCII only.
// - Escape Unicode's round trip holds for Everything. For Non-ASCII only it holds when the input
//   reads as itself (no escape of the style in it already), and for U+ when no escaped character
//   is followed by a hex digit (U+ reads up to six).
// The rules: no crash, no leak, no hang, and the agreements above.
#include "core/rope.h"
#include "core/store.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "text/unicode.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <optional>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "escapes: %s\n", what);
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
        c.spill = false;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

using Bytes = std::vector<uint8_t>;

Bytes readAll(const Rope& r) {
    Bytes b(static_cast<size_t>(r.size()));
    if (!b.empty()) r.read(0, b.size(), b.data());
    return b;
}

// Cuts for a value of n bytes, from a seed: up to six places, sorted, inside it
std::vector<size_t> cutsOf(size_t n, uint64_t seed) {
    std::vector<size_t> cuts;
    if (n < 2) return cuts;
    uint64_t x = seed * 0x9E3779B97F4A7C15ull + 1;
    for (size_t k = 0; k < seed % 7; ++k) {
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        cuts.push_back(1 + static_cast<size_t>((x * 0x2545F4914F6CDD1Dull) % (n - 1)));
    }
    std::sort(cuts.begin(), cuts.end());
    cuts.erase(std::unique(cuts.begin(), cuts.end()), cuts.end());
    return cuts;
}

// The op's output, or nothing when it refuses in words
std::optional<Bytes> run(const char* id, const RawParams& params, const Bytes& in, uint64_t seed) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs ins;
    ins["in"] = ropeFromBytesCut(store(), in.data(), in.size(), cutsOf(in.size(), seed));
    try {
        return readAll(runOp(store(), *op, params, ins).outputs.at(0));
    } catch (const OpError&) {
        return std::nullopt;
    }
}

bool validUtf8(const Bytes& b) {
    for (size_t i = 0; i < b.size();) {
        auto d = unicode::decode(b.data() + i, b.size() - i);
        if (!d.valid) return false;
        i += static_cast<size_t>(d.len);
    }
    return true;
}

bool hexDigit(uint8_t c) {
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

// Writes with `there`, reads back with `back`: the input again. Refused only when not UTF-8
void roundTrip(const char* there, const RawParams& tp, const char* back, const RawParams& bp,
               const Bytes& in, uint8_t seed, bool anyBytes) {
    auto mid = run(there, tp, in, seed);
    if (!mid) {
        if (anyBytes || validUtf8(in)) fail("the writing op refused UTF-8 text");
        return;
    }
    auto again = run(back, bp, *mid, seed * 7u + 1);
    if (!again) fail("the reading op refused what the writing op wrote");
    if (*again != in) fail("the round trip changed the input");
}

#if defined(BM_FUZZ_CHARCODE)
const char* const kBases[] = {"dec", "hex", "bin", "oct"};
const char* const kDelims[] = {"space", "comma", "semicolon", "lineBreak", "none"};

void one(uint8_t mode, uint8_t seed, const Bytes& in) {
    RawParams p;
    p["base"] = RawParam::ofString(kBases[mode & 3]);
    p["delimiter"] = RawParam::ofString(kDelims[(mode >> 2) % 5]);
    run("encode.charcode.decode", p, in, seed);
    roundTrip("encode.charcode.encode", p, "encode.charcode.decode", p, in, seed, false);
}
#elif defined(BM_FUZZ_STRING)
const char* const kStyles[] = {"json", "javascript", "c", "python"};

void one(uint8_t mode, uint8_t seed, const Bytes& in) {
    const char* style = kStyles[mode & 3];
    bool nonAscii = (mode & 4) != 0;
    RawParams back;
    back["style"] = RawParam::ofString(style);
    run("encode.string.unescape", back, in, seed);
    RawParams p = back;
    p["what"] = RawParam::ofString(nonAscii ? "nonAscii" : "needed");
    p["quote"] = RawParam::ofString((mode & 8) ? "single" : "double");
    bool c = (mode & 3) == 2;
    roundTrip("encode.string.escape", p, "encode.string.unescape", back, in, seed, c);
    if (nonAscii) {
        auto out = run("encode.string.escape", p, in, seed);
        if (out) {
            for (uint8_t b : *out) {
                if (b >= 0x7F) fail("Non-ASCII too wrote a byte past 0x7E");
            }
        }
    }
}
#elif defined(BM_FUZZ_UNICODE)
const char* const kStyles[] = {"backslash", "uPlus", "percent", "html"};

void one(uint8_t mode, uint8_t seed, const Bytes& in) {
    const char* style = kStyles[mode & 3];
    bool everything = (mode & 4) != 0;
    RawParams back;
    back["style"] = RawParam::ofString(style);
    auto read = run("encode.unicode.unescape", back, in, seed);
    RawParams p = back;
    p["what"] = RawParam::ofString(everything ? "everything" : "nonAscii");
    p["lowerCase"] = RawParam::ofBool((mode & 8) != 0);
    if (!everything) {
        // Text already holding the style's escapes isn't read back as itself
        if (!read || *read != in) {
            run("encode.unicode.escape", p, in, seed);
            return;
        }
        if ((mode & 3) == 1) {
            for (size_t i = 0; i + 1 < in.size(); ++i) {
                bool last = in[i] >= 0x80 && (in[i + 1] & 0xC0) != 0x80;
                if (last && hexDigit(in[i + 1])) {
                    run("encode.unicode.escape", p, in, seed);
                    return;
                }
            }
        }
    }
    roundTrip("encode.unicode.escape", p, "encode.unicode.unescape", back, in, seed, false);
}
#else
#error "build with BM_FUZZ_CHARCODE, BM_FUZZ_STRING or BM_FUZZ_UNICODE"
#endif

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 2) return 0;
    Bytes in(data + 2, data + size);
    one(data[0], data[1], in);
    return 0;
}
