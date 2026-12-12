// Normalise Unicode and Remove Diacritics under libFuzzer + AddressSanitizer (bm-fuzz-normalize).
// The fuzzer's bytes: a mode byte, a cuts byte, then the input. Every value is a rope cut at places
// the cuts byte picks, in a store of 4 KiB chunks, so a character or a combining run crosses
// pieces anywhere; each op also runs fed one byte at a time and in random pieces.
// - Bytes that aren't UTF-8: both ops refuse them in words (an OpError), never anything else.
// - UTF-8 text, for the form the mode byte picks: the output doesn't depend on the pieces; it is
//   unicode::normalize's of the text's code points; the form is idempotent (F(F(x)) = F(x));
//   NFC(NFD(x)) = NFC(x) and NFKC(NFKD(x)) = NFKC(x); Remove Diacritics, with Keep the Greek
//   dialytika as the mode byte picks, is unicode::normalize's and idempotent too.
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
    std::fprintf(stderr, "normalize: %s\n", what);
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

// Piece lengths for a value of n bytes, from a seed: up to six, each 1 or more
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
    return cuts;
}

const char* const kForms[] = {"nfc", "nfd", "nfkc", "nfkd"};
const unicode::Form kFormOf[] = {unicode::Form::NFC, unicode::Form::NFD, unicode::Form::NFKC,
                                 unicode::Form::NFKD};

// The op's output, or nothing when it refuses in words; the same whatever the pieces
std::optional<Bytes> run(const char* id, const RawParams& params, const Bytes& in, uint64_t seed) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs ins;
    ins["in"] = ropeFromBytesCut(store(), in.data(), in.size(), cutsOf(in.size(), seed));
    std::optional<Bytes> first;
    for (int feed = 0; feed < 3; ++feed) {
        RunOptions o;
        if (feed == 1) o.feed = {FeedPlan::Kind::Fixed, 1, 0};
        if (feed == 2) o.feed = {FeedPlan::Kind::Random, 9, seed};
        std::optional<Bytes> got;
        try {
            got = readAll(runOp(store(), *op, params, ins, o).outputs.at(0));
        } catch (const OpError&) {
        }
        if (feed == 0)
            first = got;
        else if (got != first)
            fail("the output depends on the pieces");
    }
    return first;
}

std::optional<std::vector<uint32_t>> codePoints(const Bytes& b) {
    std::vector<uint32_t> out;
    for (size_t i = 0; i < b.size();) {
        auto d = unicode::decode(b.data() + i, b.size() - i);
        if (!d.valid) return std::nullopt;
        out.push_back(d.cp);
        i += static_cast<size_t>(d.len);
    }
    return out;
}

Bytes utf8(const std::vector<uint32_t>& cps) {
    std::string s;
    for (uint32_t c : cps) unicode::append(s, c);
    return Bytes(s.begin(), s.end());
}

Bytes form(int f, const Bytes& in, uint64_t seed) {
    RawParams p;
    p["form"] = RawParam::ofString(kForms[f]);
    auto out = run("text.unicode.normalize", p, in, seed);
    if (!out) fail("Normalise Unicode refused UTF-8 text");
    return *out;
}

void one(uint8_t mode, uint8_t seed, const Bytes& in) {
    int f = mode & 3;
    auto cps = codePoints(in);
    if (!cps) {
        RawParams p;
        p["form"] = RawParam::ofString(kForms[f]);
        if (run("text.unicode.normalize", p, in, seed)) fail("Normalise Unicode took bad UTF-8");
        RawParams r{{"keepDialytika", RawParam::ofBool((mode & 8) != 0)}};
        if (run("text.unicode.remove-diacritics", r, in, seed))
            fail("Remove Diacritics took bad UTF-8");
        return;
    }
    Bytes out = form(f, in, seed);
    if (out != utf8(unicode::normalize(*cps, kFormOf[f])))
        fail("the op isn't unicode::normalize's");
    if (form(f, out, seed * 3u + 1) != out) fail("a form isn't idempotent");
    // The decomposed form composed again is the composed form
    int composed = f & 2, decomposed = composed | 1;
    Bytes c = f == composed ? out : form(composed, in, seed);
    if (form(composed, form(decomposed, in, seed), seed + 5u) != c)
        fail("NFC(NFD(x)) isn't NFC(x), or NFKC(NFKD(x)) isn't NFKC(x)");
    if (mode & 4) {
        bool keep = (mode & 8) != 0;
        RawParams p{{"keepDialytika", RawParam::ofBool(keep)}};
        auto r = run("text.unicode.remove-diacritics", p, in, seed);
        if (!r) fail("Remove Diacritics refused UTF-8 text");
        if (*r != utf8(unicode::normalize(*cps, unicode::Form::NFC, true, keep)))
            fail("Remove Diacritics isn't unicode::normalize's");
        auto again = run("text.unicode.remove-diacritics", p, *r, seed + 9u);
        if (!again || *again != *r) fail("Remove Diacritics isn't idempotent");
    }
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 2) return 0;
    Bytes in(data + 2, data + size);
    one(data[0], data[1], in);
    return 0;
}
