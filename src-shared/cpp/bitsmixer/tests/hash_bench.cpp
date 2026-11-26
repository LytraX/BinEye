// Task 136's speed numbers (never in CI): `--bench-hash <out.json> [--bench-mib <n>]` in the test
// runner, natively and in WebAssembly. Each op runs whole by runOp, its input fed as its pieces
// lie:
// - the hashes and checksums on 1 GiB (n MiB): 64 MiB of random bytes as a rope, repeated (its
//   pieces shared, never copied), so the time is the op's, not a generator's;
// - PBKDF2-HMAC-SHA256 at 600,000 iterations (OWASP's 2023 count), 32 bytes;
// - scrypt with N = 2^14, r = 8, p = 1 (16 MiB), 64 bytes.
// Times are wall clock, one run each (the inputs are large), in ms, with MB/s for the hashes.
#include "check.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"

#include <nlohmann/json.hpp>

#include <chrono>
#include <cstdio>
#include <fstream>
#include <random>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

using Clock = std::chrono::steady_clock;

double msSince(Clock::time_point a) {
    return std::chrono::duration<double, std::milli>(Clock::now() - a).count();
}

json timeOp(Store& store, const char* opId, const char* label, const RawParams& params,
            const Rope& in) {
    const OpSpec* op = findOp(opId);
    RunInputs ri;
    ri["in"] = in;
    auto a = Clock::now();
    RunResult r = runOp(store, *op, params, ri);
    double ms = msSince(a);
    json j = {{"op", opId},
              {"case", label},
              {"inBytes", in.size()},
              {"outBytes", r.outputs.at(0).size()},
              {"ms", ms}};
    if (in.size() >= (1u << 20)) j["MBps"] = (in.size() / 1e6) / (ms / 1000);
    std::printf(
        "%-28s %10.1f ms%s\n", label, ms,
        in.size() >= (1u << 20)
            ? (" " + std::to_string(static_cast<int>(j["MBps"].get<double>())) + " MB/s").c_str()
            : "");
    std::fflush(stdout);
    return j;
}

} // namespace

void runHashBench(const std::string& path, uint64_t mib) {
    StoreConfig c;
    c.memoryBudget = 512ull << 20;
    c.spillLimit = 0;
    Store store(c);
    // 64 MiB of random bytes, repeated to `mib` MiB
    const size_t unit = 64u << 20;
    std::vector<uint8_t> bytes(unit);
    std::mt19937_64 rng(136);
    for (size_t i = 0; i < unit; i += 8) {
        uint64_t v = rng();
        for (int k = 0; k < 8; ++k) bytes[i + k] = static_cast<uint8_t>(v >> (8 * k));
    }
    Rope piece = ropeFromBytes(store, bytes.data(), bytes.size());
    std::vector<uint8_t>().swap(bytes);
    Rope big;
    for (uint64_t m = 0; m < mib; m += 64) big.append(piece);
    auto s = RawParam::ofString;
    json results = json::array();
    results.push_back(timeOp(store, "hash.md5.digest", "MD5", {}, big));
    results.push_back(timeOp(store, "hash.sha1.digest", "SHA-1", {}, big));
    results.push_back(
        timeOp(store, "hash.sha2.digest", "SHA-256", {{"variant", s("sha256")}}, big));
    results.push_back(
        timeOp(store, "hash.sha2.digest", "SHA-512", {{"variant", s("sha512")}}, big));
    results.push_back(
        timeOp(store, "hash.sha3.digest", "SHA3-256", {{"variant", s("sha3v256")}}, big));
    results.push_back(timeOp(store, "hash.blake2.blake2b", "BLAKE2b-512", {}, big));
    results.push_back(timeOp(store, "hash.blake3.digest", "BLAKE3", {}, big));
    results.push_back(timeOp(store, "hash.hmac.digest", "HMAC-SHA-256",
                             {{"hash", s("sha256")}, {"key", RawParam::ofBytes({1, 2, 3})}}, big));
    // Task 146
    results.push_back(timeOp(store, "hash.md4.digest", "MD4", {}, big));
    results.push_back(timeOp(store, "hash.ripemd160.digest", "RIPEMD-160", {}, big));
    results.push_back(timeOp(store, "hash.whirlpool.digest", "Whirlpool", {}, big));
    results.push_back(timeOp(store, "hash.hmac.digest", "HMAC-RIPEMD-160",
                             {{"hash", s("ripemd160")}, {"key", RawParam::ofBytes({1, 2, 3})}},
                             big));
    results.push_back(timeOp(store, "hash.crc.checksum", "CRC-32/ISO-HDLC",
                             {{"preset", s("crc32IsoHdlc")}}, big));
    results.push_back(
        timeOp(store, "hash.crc.checksum", "CRC-32C (ISCSI)", {{"preset", s("crc32Iscsi")}}, big));
    results.push_back(timeOp(store, "hash.adler32.checksum", "Adler-32", {}, big));
    // Task 149: the fast hashes, beside CRC-32 and BLAKE3 above
    for (const char* v : {"xxh32", "xxh64", "xxh3v64", "xxh3v128"}) {
        std::string label = std::string("xxHash ") + v;
        results.push_back(timeOp(store, "hash.xxhash.digest", label.c_str(),
                                 {{"variant", s(v)}, {"seed", s("0")}}, big));
    }
    for (const char* v : {"x86v32", "x86v128", "x64v128"}) {
        std::string label = std::string("MurmurHash3 ") + v;
        results.push_back(timeOp(store, "hash.murmur3.digest", label.c_str(),
                                 {{"variant", s(v)}, {"seed", RawParam::ofInt(0)}}, big));
    }
    for (const char* v : {"fnv1v32", "fnv1av32", "fnv1v64", "fnv1av64"}) {
        std::string label = std::string("FNV ") + v;
        results.push_back(
            timeOp(store, "hash.fnv.digest", label.c_str(), {{"variant", s(v)}}, big));
    }
    const uint8_t pw[] = {'p', 'a', 's', 's', 'w', 'o', 'r', 'd'};
    Rope password = ropeFromBytes(store, pw, sizeof pw);
    results.push_back(timeOp(store, "kdf.pbkdf2.derive", "PBKDF2-SHA256, 600,000",
                             {{"salt", RawParam::ofBytes(std::vector<uint8_t>(16, 7))},
                              {"iterations", RawParam::ofInt(600000)},
                              {"hash", s("sha256")},
                              {"length", RawParam::ofInt(32)}},
                             password));
    results.push_back(timeOp(store, "kdf.scrypt.derive", "scrypt N=2^14 r=8 p=1",
                             {{"salt", RawParam::ofBytes(std::vector<uint8_t>(16, 7))},
                              {"n", RawParam::ofInt(16384)},
                              {"r", RawParam::ofInt(8)},
                              {"p", RawParam::ofInt(1)},
                              {"length", RawParam::ofInt(64)}},
                             password));
    std::ofstream(path, std::ios::binary) << results.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test
