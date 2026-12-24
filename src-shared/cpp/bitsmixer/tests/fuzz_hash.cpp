// The hashes, HMAC and the checksums (MD4, RIPEMD-160, Whirlpool, and HMAC on
// them; CMAC; xxHash, MurmurHash3 and FNV, each variant, seeds from the parameter bytes): a
// libFuzzer target. The fuzzer's bytes: a mode
// byte, three parameter bytes, then the rest, the input. Each mode is one op with its parameters
// (every hash and variant, HMAC on every hash with a key cut from the input, every CRC preset and
// a Custom model from the parameter bytes, Adler-32, every kind of Checksum); it runs:
// - whole: the input as one rope, fed as its pieces lie;
// - in pieces of 1 to N bytes, N and the seed from the parameter bytes (FeedPlan::Random), on the
//   input as a rope cut at places they pick, in a store of 4 KiB chunks.
// The rules: no crash, no leak, no hang, and the same output both ways (a streaming op's output
// must not depend on where its input is cut).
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
    std::fprintf(stderr, "hash: %s\n", what);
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
    size_t count = static_cast<size_t>(seed % 9);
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

const char* const kHashes[] = {"md5",      "sha1",       "sha224",     "sha256",    "sha384",
                               "sha512",   "sha512t224", "sha512t256", "sha3v224",  "sha3v256",
                               "sha3v384", "sha3v512",   "md4",        "ripemd160", "whirlpool"};
const char* const kCrc[] = {"crc32IsoHdlc", "crc32Iscsi",   "crc32Bzip2",  "crc32Mpeg2",
                            "crc32Jamcrc",  "crc24Openpgp", "crc16Arc",    "crc16Ibm3740",
                            "crc16Xmodem",  "crc16Modbus",  "crc16Kermit", "crc16Usb",
                            "crc8Smbus",    "crc8MaximDow", "crc64Xz",     "crc64Ecma182"};

struct Case {
    const char* op;
    RawParams params;
};

// The mode's op and parameters; `key` is cut from the input for HMAC and the keyed BLAKE2
Case caseOf(uint8_t mode, uint8_t a, uint8_t b, std::vector<uint8_t>& in) {
    auto s = RawParam::ofString;
    auto takeKey = [&](size_t most) {
        size_t n = std::min<size_t>({in.size(), static_cast<size_t>(a), most});
        std::vector<uint8_t> k(in.begin(), in.begin() + static_cast<long>(n));
        in.erase(in.begin(), in.begin() + static_cast<long>(n));
        return k;
    };
    switch (mode % 20) {
    case 0:
        return {"hash.md5.digest", {}};
    case 1:
        return {"hash.sha1.digest", {}};
    case 2: {
        const char* v[] = {"sha224", "sha256", "sha384", "sha512", "sha512t224", "sha512t256"};
        return {"hash.sha2.digest", {{"variant", s(v[a % 6])}}};
    }
    case 3: {
        const char* v[] = {"sha3v224", "sha3v256", "sha3v384", "sha3v512"};
        return {"hash.sha3.digest", {{"variant", s(v[a % 4])}}};
    }
    case 4:
        return {"hash.shake.digest",
                {{"variant", s(a & 1 ? "shake128" : "shake256")},
                 {"length", RawParam::ofInt(1 + b * 3)}}};
    case 5:
    case 6: {
        bool big = mode % 20 == 5;
        RawParams p{{"length", RawParam::ofInt(1 + b % (big ? 64 : 32))}};
        if (a & 1) p["key"] = RawParam::ofBytes(takeKey(big ? 64 : 32));
        return {big ? "hash.blake2.blake2b" : "hash.blake2.blake2s", p};
    }
    case 7: {
        RawParams p{{"mode", s(a % 3 == 0   ? "hash"
                               : a % 3 == 1 ? "keyed"
                                            : "derive")},
                    {"length", RawParam::ofInt(1 + b * 5)}};
        if (a % 3 == 1) {
            std::vector<uint8_t> k(32, b);
            p["key"] = RawParam::ofBytes(k);
        }
        if (a % 3 == 2) p["context"] = s("BinEye fuzz " + std::to_string(b));
        return {"hash.blake3.digest", p};
    }
    case 8:
        return {"hash.hmac.digest",
                {{"hash", s(kHashes[b % 15])}, {"key", RawParam::ofBytes(takeKey(255))}}};
    case 9:
        return {"hash.crc.checksum", {{"preset", s(kCrc[a % 16])}}};
    case 10: {
        // A Custom model from the parameter bytes: any width, poly, init and reflections
        unsigned w = 1 + a % 64;
        unsigned nb = (w + 7) / 8;
        auto bytesOf = [&](uint64_t v) {
            if (w < 64) v &= (uint64_t{1} << w) - 1;
            std::vector<uint8_t> out(nb);
            for (unsigned i = 0; i < nb; ++i) out[nb - 1 - i] = static_cast<uint8_t>(v >> (8 * i));
            return out;
        };
        uint64_t seed = (uint64_t{a} << 8 | b) * 0x9E3779B97F4A7C15ull;
        return {"hash.crc.checksum",
                {{"preset", s("custom")},
                 {"width", RawParam::ofInt(w)},
                 {"poly", RawParam::ofBytes(bytesOf(seed | 1))},
                 {"init", RawParam::ofBytes(bytesOf(seed >> 7))},
                 {"refin", RawParam::ofBool(b & 1)},
                 {"refout", RawParam::ofBool(b & 2)},
                 {"xorout", RawParam::ofBytes(bytesOf(seed >> 13))}}};
    }
    case 11:
        return {"hash.adler32.checksum", {}};
    case 12:
        return {"hash.md4.digest", {}};
    case 13:
        return {"hash.ripemd160.digest", {}};
    case 14:
        return {"hash.whirlpool.digest", {}};
    case 15: {
        // A seed in the variant's range, small or near its top
        const char* v[] = {"xxh32", "xxh64", "xxh3v64", "xxh3v128"};
        uint64_t seed = (uint64_t{a} << 8 | b) * 0x9E3779B97F4A7C15ull;
        if (a % 4 == 0) seed &= 0xFFFFFFFFull;
        if (b & 1) seed = b;
        return {"hash.xxhash.digest",
                {{"variant", s(v[a % 4])}, {"seed", s(std::to_string(seed))}}};
    }
    case 16: {
        const char* v[] = {"x86v32", "x86v128", "x64v128"};
        uint32_t seed = static_cast<uint32_t>((uint64_t{a} << 8 | b) * 0x9E3779B1u);
        return {"hash.murmur3.digest", {{"variant", s(v[a % 3])}, {"seed", RawParam::ofInt(seed)}}};
    }
    case 17: {
        const char* kinds[] = {"sum8",     "sum16",      "sum32",      "xor8",
                               "internet", "fletcher16", "fletcher32", "fletcher64"};
        const char* complements[] = {"none", "ones", "twos"};
        return {"hash.simple.checksum",
                {{"kind", s(kinds[a % 8])},
                 {"complement", s(complements[b % 3])},
                 {"order", s(b & 128 ? "big" : "little")}}};
    }
    case 18: {
        const char* v[] = {"aes128", "aes192", "aes256", "tdes2key", "tdes3key"};
        const size_t bytes[] = {16, 24, 32, 16, 24};
        std::vector<uint8_t> k(bytes[a % 5]);
        for (size_t i = 0; i < k.size(); ++i) k[i] = static_cast<uint8_t>(b * (i + 1) + a);
        return {"hash.cmac.digest", {{"cipher", s(v[a % 5])}, {"key", RawParam::ofBytes(k)}}};
    }
    default: {
        const char* v[] = {"fnv1v32", "fnv1av32", "fnv1v64", "fnv1av64"};
        return {"hash.fnv.digest", {{"variant", s(v[a % 4])}}};
    }
    }
}

std::vector<uint8_t> runWith(const OpSpec& op, const Case& c, const Rope& in,
                             const RunOptions& options) {
    RunInputs inputs;
    inputs["in"] = in;
    try {
        RunResult r = runOp(store(), op, c.params, inputs, options);
        return readAll(r.outputs.at(0));
    } catch (const OpError&) {
        fail("the op refused its input");
    }
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 4) return 0;
    uint8_t mode = data[0], a = data[1], b = data[2], c = data[3];
    std::vector<uint8_t> in(data + 4, data + size);
    Case k = caseOf(mode, a, b, in);
    const OpSpec* op = findOp(k.op);
    if (!op) fail("an op isn't in the table");
    Rope whole = ropeFromBytesCut(store(), in.data(), in.size(), {});
    std::vector<uint8_t> once = runWith(*op, k, whole, {});
    Rope cut = ropeFromBytesCut(store(), in.data(), in.size(), cutsOf(in.size(), c));
    RunOptions pieces;
    pieces.feed.kind = FeedPlan::Kind::Random;
    pieces.feed.size = 1 + (static_cast<size_t>(b) * 13 + c) % 300;
    pieces.feed.seed = c;
    std::vector<uint8_t> inPieces = runWith(*op, k, cut, pieces);
    if (once != inPieces) fail("pieces don't give the whole's output");
    return 0;
}
