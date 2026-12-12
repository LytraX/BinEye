// Filter bytes, Remove ANSI, Change IP format and MIME header decode under libFuzzer +
// AddressSanitizer, one op a build:
// - bm-fuzz-filter_bytes (BM_FUZZ_FILTER): Filter bytes against a filter written here, and Remove
//   and Keep only splitting the input between them;
// - bm-fuzz-ansi (BM_FUZZ_ANSI): Remove ANSI's output holds no ESC, is a subsequence of the input,
//   and is the input itself when the input holds no ESC;
// - bm-fuzz-ip (BM_FUZZ_IP): Change IP format's output, read back from its form, gives the same
//   dotted lines as the input does;
// - bm-fuzz-mime (BM_FUZZ_MIME): MIME header decode's output is the input itself when no "=?" is
//   in it.
// The fuzzer's bytes: a parameters byte, a cuts byte, then the input. Every op runs on the input
// whole and cut at places the cuts byte picks, in a store of 4 KiB chunks: the two runs give the
// same bytes, or the same refusal at the same offset.
// The rules: no crash, no leak, no hang, and the agreements above.
#include "core/rope.h"
#include "core/store.h"
#include "engine/op_spec.h"
#include "engine/run.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <optional>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "filters: %s\n", what);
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

// A run's result: the output, or the refusal's id and offset
struct Result {
    std::optional<Bytes> out;
    std::string error, offset;
    bool operator==(const Result& o) const {
        return out == o.out && error == o.error && offset == o.offset;
    }
};

Result runCut(const char* id, const RawParams& params, const Bytes& in,
              const std::vector<size_t>& cuts) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs ins;
    ins["in"] = ropeFromBytesCut(store(), in.data(), in.size(), cuts);
    Result r;
    try {
        r.out = readAll(runOp(store(), *op, params, ins).outputs.at(0));
    } catch (const OpError& e) {
        if (e.kind() != OpError::Kind::Input) throw;
        r.error = e.id().name;
        r.offset = e.value("offset");
    }
    return r;
}

// The op on the input whole and cut: the same result both ways
Result run(const char* id, const RawParams& params, const Bytes& in, uint64_t seed) {
    Result whole = runCut(id, params, in, {});
    Result cut = runCut(id, params, in, cutsOf(in.size(), seed));
    if (!(whole == cut)) fail("the result depends on where the input is cut");
    return whole;
}

bool subsequence(const Bytes& small, const Bytes& big) {
    size_t j = 0;
    for (uint8_t b : big)
        if (j < small.size() && small[j] == b) ++j;
    return j == small.size();
}

#if defined(BM_FUZZ_FILTER)
const char* const kWhat[] = {"whiteSpace", "nul", "controls", "nonAscii", "these"};

bool inClass(uint8_t c, int what, const Bytes& set) {
    switch (what) {
    case 0:
        return c == ' ' || (c >= 9 && c <= 13);
    case 1:
        return c == 0;
    case 2:
        return c < 0x20 || c == 0x7F;
    case 3:
        return c >= 0x80;
    default:
        return std::find(set.begin(), set.end(), c) != set.end();
    }
}

void one(uint8_t mode, uint8_t seed, const Bytes& data) {
    int what = mode % 5;
    // These bytes: the set is the input's first bytes, as many as the mode's high bits say
    size_t n = std::min<size_t>(data.size(), (mode >> 3) & 7);
    Bytes set(data.begin(), data.begin() + static_cast<std::ptrdiff_t>(n));
    Bytes in(data.begin() + static_cast<std::ptrdiff_t>(n), data.end());
    RawParams p;
    p["what"] = RawParam::ofString(kWhat[what]);
    if (what == 4) p["bytes"] = RawParam::ofBytes(set);
    p["mode"] = RawParam::ofString("remove");
    Result removed = run("bytes.filter.filter", p, in, seed);
    p["mode"] = RawParam::ofString("keep");
    Result kept = run("bytes.filter.filter", p, in, seed);
    if (!removed.out || !kept.out) fail("Filter bytes refused");
    Bytes wantRemoved, wantKept;
    for (uint8_t c : in) (inClass(c, what, set) ? wantKept : wantRemoved).push_back(c);
    if (*removed.out != wantRemoved) fail("Remove kept another set of bytes");
    if (*kept.out != wantKept) fail("Keep only kept another set of bytes");
}
#elif defined(BM_FUZZ_ANSI)
void one(uint8_t, uint8_t seed, const Bytes& in) {
    Result r = run("text.ansi.remove", RawParams{}, in, seed);
    if (!r.out) fail("Remove ANSI refused");
    const Bytes& out = *r.out;
    if (std::find(out.begin(), out.end(), 0x1B) != out.end()) fail("an ESC was kept");
    if (!subsequence(out, in)) fail("the output isn't the input with bytes removed");
    if (std::find(in.begin(), in.end(), 0x1B) == in.end() && out != in)
        fail("an input with no ESC changed");
}
#elif defined(BM_FUZZ_IP)
const char* const kFrom[] = {"detect", "dotted", "decimal", "hex", "octal"};
const char* const kTo[] = {"dotted", "decimal", "hex", "octal"};

void one(uint8_t mode, uint8_t seed, const Bytes& in) {
    RawParams p;
    p["from"] = RawParam::ofString(kFrom[mode % 5]);
    p["to"] = RawParam::ofString(kTo[(mode / 5) % 4]);
    Result r = run("text.ip.convert", p, in, seed);
    if (!r.out) return;
    // Read back from the form it wrote, and under Detect: the same dotted lines as the input's
    RawParams dotted = p;
    dotted["to"] = RawParam::ofString("dotted");
    Result direct = run("text.ip.convert", dotted, in, seed);
    if (!direct.out) fail("the input reads in one form but not as dotted");
    for (const char* back : {kTo[(mode / 5) % 4], "detect"}) {
        RawParams q;
        q["from"] = RawParam::ofString(back);
        q["to"] = RawParam::ofString("dotted");
        Result again = run("text.ip.convert", q, *r.out, seed * 7u + 1);
        if (!again.out) fail("the op refused what it wrote");
        if (*again.out != *direct.out) fail("read back, the addresses changed");
    }
}
#elif defined(BM_FUZZ_MIME)
void one(uint8_t, uint8_t seed, const Bytes& in) {
    Result r = run("encode.mime.decode", RawParams{}, in, seed);
    bool word = false;
    for (size_t i = 0; i + 1 < in.size(); ++i)
        if (in[i] == '=' && in[i + 1] == '?') word = true;
    if (!word && (!r.out || *r.out != in)) fail("an input with no \"=?\" changed");
}
#else
#error "build with BM_FUZZ_FILTER, BM_FUZZ_ANSI, BM_FUZZ_IP or BM_FUZZ_MIME"
#endif

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 2) return 0;
    Bytes in(data + 2, data + size);
    one(data[0], data[1], in);
    return 0;
}
