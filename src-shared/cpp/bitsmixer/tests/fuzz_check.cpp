// The Check monitor's byte ops (task 134): a libFuzzer target. The fuzzer's bytes: a mode byte,
// three parameter bytes, then the rest. Every value is laid out as a rope cut at places the
// parameter bytes pick, in a store of 4 KiB chunks, so the ops' windows (their spans) end anywhere.
//
// - Mode 0, Equal: A is the rest; B is A, or A with a byte changed, cut short, or one byte longer
//   (the first parameter byte says which, the second where). Equal must be A == B, and Same for
//   the length of their common start, as std::mismatch finds it.
// - Mode 1, Contains bytes: the pattern is the rest's first 1 to 8 bytes, the input what follows,
//   with the pattern planted at a place the parameters pick (or not); Where from the parameters.
//   It must agree with std::search, and with a comparison of the input's ends.
// - Mode 2, Is valid UTF-8: the rest; it must agree with an own decoder written apart from the
//   op's (a code point read whole, then checked for overlong, surrogate and range).
// The rules: no crash, no leak, no hang (libFuzzer's -timeout), and the agreements above.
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
    std::fprintf(stderr, "check: %s\n", what);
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

// Cuts for a value of n bytes, from a seed: a few places, sorted, inside it
std::vector<size_t> cutsOf(size_t n, uint64_t seed) {
    std::vector<size_t> cuts;
    if (n < 2) return cuts;
    uint64_t x = seed * 0x9E3779B97F4A7C15ull + 1;
    size_t count = static_cast<size_t>(seed % 7);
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

Rope ropeOf(const std::vector<uint8_t>& v, uint64_t seed) {
    return ropeFromBytesCut(store(), v.data(), v.size(), cutsOf(v.size(), seed));
}

RunResult run(const char* id, const RawParams& params, const RunInputs& in) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    try {
        return runOp(store(), *op, params, in);
    } catch (const OpError&) {
        fail("the op refused its input");
    }
}

bool boolOf(const Rope& r) {
    std::vector<uint8_t> b = readAll(r);
    if (b.size() != 1 || b[0] > 1) fail("not a bool");
    return b[0] == 1;
}

// An unsigned integer number value's value (an integer kind, unsigned, up to 64 bits read)
uint64_t countOf(const Rope& r) {
    std::vector<uint8_t> b = readAll(r);
    if (b.size() < 5 || b[0] != 0 || b[1] != 0) fail("not an unsigned integer");
    uint64_t v = 0;
    for (size_t k = 4; k < b.size() && k < 12; ++k) v |= uint64_t{b[k]} << (8 * (k - 4));
    for (size_t k = 12; k < b.size(); ++k) {
        if (b[k]) fail("a count past 64 bits");
    }
    return v;
}

void equal(const uint8_t* p, size_t n, uint8_t how, uint8_t where, uint8_t seed) {
    std::vector<uint8_t> a(p, p + n), b = a;
    size_t at = n ? (static_cast<size_t>(where) * 131) % n : 0;
    switch (how % 4) {
    case 1:
        if (n) b[at] ^= static_cast<uint8_t>(1 + (seed % 255));
        break;
    case 2:
        b.resize(at);
        break;
    case 3:
        b.push_back(seed);
        break;
    default:
        break;
    }
    RunInputs in;
    in["a"] = ropeOf(a, seed);
    in["b"] = ropeOf(b, seed + 1u);
    RunResult r = run("bytes.test.equal", {}, in);
    if (boolOf(r.outputs.at(0)) != (a == b)) fail("Equal isn't ==");
    size_t common = std::min(a.size(), b.size());
    size_t same = static_cast<size_t>(
        std::mismatch(a.begin(), a.begin() + static_cast<std::ptrdiff_t>(common), b.begin()).first -
        a.begin());
    if (countOf(r.outputs.at(1)) != same) fail("Same for isn't the common start");
}

void contains(const uint8_t* p, size_t n, uint8_t a, uint8_t b, uint8_t c) {
    size_t m = 1 + a % 8;
    if (n < m) return;
    std::vector<uint8_t> pat(p, p + m), data(p + m, p + n);
    if (!data.empty() && (b & 1)) {
        size_t at = (static_cast<size_t>(c) * 97) % data.size();
        for (size_t k = 0; k < m && at + k < data.size(); ++k) data[at + k] = pat[k];
    }
    static const char* kWhere[] = {"anywhere", "start", "end"};
    int where = (b >> 1) % 3;
    RawParams params;
    params["pattern"] = RawParam::ofBytes(pat);
    params["where"] = RawParam::ofString(kWhere[where]);
    RunInputs in;
    in["in"] = ropeOf(data, c);
    bool got = boolOf(run("bytes.test.contains", params, in).outputs.at(0));
    bool want = false;
    if (where == 0) {
        want = std::search(data.begin(), data.end(), pat.begin(), pat.end()) != data.end();
    } else if (data.size() >= m) {
        auto from = where == 1 ? data.begin() : data.end() - static_cast<std::ptrdiff_t>(m);
        want = std::equal(pat.begin(), pat.end(), from);
    }
    if (got != want) fail("Contains bytes disagrees with std::search");
}

// An own UTF-8 check: each code point read whole, then judged
bool validUtf8(const std::vector<uint8_t>& v) {
    size_t i = 0;
    while (i < v.size()) {
        uint8_t b = v[i];
        size_t len = b < 0x80             ? 1
                     : (b & 0xE0) == 0xC0 ? 2
                     : (b & 0xF0) == 0xE0 ? 3
                     : (b & 0xF8) == 0xF0 ? 4
                                          : 0;
        if (!len || i + len > v.size()) return false;
        uint32_t cp = len == 1 ? b : len == 2 ? (b & 0x1F) : len == 3 ? (b & 0x0F) : (b & 0x07);
        for (size_t k = 1; k < len; ++k) {
            if ((v[i + k] & 0xC0) != 0x80) return false;
            cp = (cp << 6) | (v[i + k] & 0x3F);
        }
        static const uint32_t kMin[] = {0, 0, 0x80, 0x800, 0x10000};
        if (cp < kMin[len] || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return false;
        i += len;
    }
    return true;
}

void utf8(const uint8_t* p, size_t n, uint8_t seed) {
    std::vector<uint8_t> v(p, p + n);
    RunInputs in;
    in["in"] = ropeOf(v, seed);
    if (boolOf(run("text.test.utf8", {}, in).outputs.at(0)) != validUtf8(v))
        fail("Is valid UTF-8 disagrees with the own decoder");
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 4) return 0;
    const uint8_t* rest = data + 4;
    size_t n = size - 4;
    switch (data[0] % 3) {
    case 0:
        equal(rest, n, data[1], data[2], data[3]);
        break;
    case 1:
        contains(rest, n, data[1], data[2], data[3]);
        break;
    default:
        utf8(rest, n, data[3]);
        break;
    }
    return 0;
}
