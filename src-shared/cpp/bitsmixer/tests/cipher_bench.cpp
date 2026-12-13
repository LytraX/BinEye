// The ciphers' speed numbers (never in CI): `--bench-cipher <out.json> [--bench-mib <n>]` in the
// test runner, natively and in WebAssembly. Each op runs whole by runOp, its input fed as its
// pieces lie:
// - the ciphers on 1 GiB (n MiB) in rounds of 128 MiB (64 MiB of random bytes as a rope, twice,
//   its pieces shared), each round's output dropped before the next: a cipher's output is its
//   input's size, and the WebAssembly engine's memory is 512 MiB. MB/s over all the rounds;
// - GCM's and ChaCha20-Poly1305's decryption of random bytes: the whole pass, its tag refused at
//   the end (the time is the pass's and the check's);
// - ML-KEM-768, ML-DSA-65, X25519 and each of SLH-DSA's twelve sets, per operation: each run many
//   times (an SLH-DSA s set's signature a few), the mean in microseconds.
#include "check.h"
#include "cipher/pq.h"
#include "cipher/slhdsa.h"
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

// An op over `total` bytes, in rounds of the round rope; its own errors at the end count as done
json timeCipher(Store& store, const char* opId, const char* label, const RawParams& params,
                const Rope& round, uint64_t total) {
    const OpSpec* op = findOp(opId);
    double ms = 0;
    uint64_t done = 0;
    std::string refused;
    while (done < total) {
        RunInputs ri;
        ri["in"] = round;
        auto a = Clock::now();
        try {
            RunResult r = runOp(store, *op, params, ri);
        } catch (const OpError& e) {
            refused = e.id().name; // the AEADs' tag on random bytes
        }
        ms += msSince(a);
        done += round.size();
    }
    double mbps = (done / 1e6) / (ms / 1000);
    std::printf("%-34s %10.1f ms %8.0f MB/s%s\n", label, ms, mbps,
                refused.empty() ? "" : (" (" + refused + " at the end)").c_str());
    std::fflush(stdout);
    json j = {{"op", opId}, {"case", label}, {"bytes", done}, {"ms", ms}, {"MBps", mbps}};
    if (!refused.empty()) j["refusedAtEnd"] = refused;
    return j;
}

// A small op `n` times; the mean
json timeEach(Store& store, const char* opId, const char* label, const RawParams& params,
              const RunInputs& ri, int n, std::vector<Rope>* outputs = nullptr) {
    const OpSpec* op = findOp(opId);
    auto a = Clock::now();
    RunResult last;
    for (int k = 0; k < n; ++k) last = runOp(store, *op, params, ri);
    double us = msSince(a) * 1000 / n;
    if (outputs) *outputs = last.outputs;
    std::printf("%-34s %10.1f us per operation (%d runs)\n", label, us, n);
    std::fflush(stdout);
    return {{"op", opId}, {"case", label}, {"runs", n}, {"usPerOp", us}};
}

} // namespace

void runCipherBench(const std::string& path, uint64_t mib) {
    StoreConfig c;
    c.memoryBudget = 448ull << 20;
    c.spillLimit = 0;
    Store store(c);
    const size_t unit = 64u << 20;
    std::vector<uint8_t> bytes(unit);
    std::mt19937_64 rng(139);
    for (size_t i = 0; i < unit; i += 8) {
        uint64_t v = rng();
        for (int k = 0; k < 8; ++k) bytes[i + k] = static_cast<uint8_t>(v >> (8 * k));
    }
    Rope piece = ropeFromBytes(store, bytes.data(), bytes.size());
    std::vector<uint8_t>().swap(bytes);
    Rope round;
    round.append(piece);
    round.append(piece);
    const uint64_t total = mib << 20;
    auto s = RawParam::ofString;
    auto b = [](size_t n, uint8_t v) { return RawParam::ofBytes(std::vector<uint8_t>(n, v)); };
    json results = json::array();
    for (size_t key : {size_t{16}, size_t{32}}) {
        std::string k = "AES-" + std::to_string(key * 8);
        RawParams base{{"key", b(key, 1)}, {"iv", b(16, 2)}};
        auto with = [&](const char* mode, bool none) {
            RawParams p = base;
            p["mode"] = s(mode);
            if (none) p["padding"] = s("none");
            return p;
        };
        results.push_back(timeCipher(store, "cipher.aes.encrypt", (k + "-ECB encrypt").c_str(),
                                     with("ecb", true), round, total));
        results.push_back(timeCipher(store, "cipher.aes.decrypt", (k + "-ECB decrypt").c_str(),
                                     with("ecb", true), round, total));
        results.push_back(timeCipher(store, "cipher.aes.encrypt", (k + "-CBC encrypt").c_str(),
                                     with("cbc", true), round, total));
        results.push_back(timeCipher(store, "cipher.aes.decrypt", (k + "-CBC decrypt").c_str(),
                                     with("cbc", true), round, total));
        results.push_back(timeCipher(store, "cipher.aes.encrypt", (k + "-CTR").c_str(),
                                     with("ctr", false), round, total));
        RawParams g{{"mode", s("gcm")}, {"key", b(key, 1)}, {"nonce", b(12, 3)}};
        results.push_back(
            timeCipher(store, "cipher.aes.encrypt", (k + "-GCM encrypt").c_str(), g, round, total));
        RawParams gd = g;
        gd["tag"] = b(16, 4);
        results.push_back(timeCipher(store, "cipher.aes.decrypt",
                                     (k + "-GCM decrypt (tag checked)").c_str(), gd, round, total));
    }
    RawParams cc{{"key", b(32, 5)}, {"nonce", b(12, 6)}};
    results.push_back(timeCipher(store, "cipher.chacha20.crypt", "ChaCha20", cc, round, total));
    results.push_back(timeCipher(store, "cipher.chacha20.poly1305-encrypt",
                                 "ChaCha20-Poly1305 encrypt", cc, round, total));
    RawParams cd = cc;
    cd["tag"] = b(16, 7);
    results.push_back(timeCipher(store, "cipher.chacha20.poly1305-decrypt",
                                 "ChaCha20-Poly1305 decrypt (tag checked)", cd, round, total));
    // DES, 3DES and Blowfish beside AES (ECB, CBC both ways, CFB, OFB)
    struct Legacy {
        const char* fam;
        const char* name;
        const char* variant;
        size_t key;
    };
    for (const Legacy& l : {Legacy{"des", "DES", "des", 8}, Legacy{"des", "3DES", "tdes3key", 24},
                            Legacy{"blowfish", "Blowfish", nullptr, 16}}) {
        std::string enc = std::string("cipher.") + l.fam + ".encrypt";
        std::string dec = std::string("cipher.") + l.fam + ".decrypt";
        auto with = [&](const char* mode) {
            RawParams p{{"mode", s(mode)}, {"key", b(l.key, 11)}, {"iv", b(8, 12)}};
            if (l.variant) p["variant"] = s(l.variant);
            if (std::string(mode) == "ecb" || std::string(mode) == "cbc") p["padding"] = s("none");
            return p;
        };
        std::string n = l.name;
        results.push_back(timeCipher(store, enc.c_str(), (n + "-ECB encrypt").c_str(), with("ecb"),
                                     round, total));
        results.push_back(timeCipher(store, dec.c_str(), (n + "-ECB decrypt").c_str(), with("ecb"),
                                     round, total));
        results.push_back(timeCipher(store, enc.c_str(), (n + "-CBC encrypt").c_str(), with("cbc"),
                                     round, total));
        results.push_back(timeCipher(store, dec.c_str(), (n + "-CBC decrypt").c_str(), with("cbc"),
                                     round, total));
        results.push_back(timeCipher(store, enc.c_str(), (n + "-CFB encrypt").c_str(), with("cfb"),
                                     round, total));
        results.push_back(
            timeCipher(store, enc.c_str(), (n + "-OFB").c_str(), with("ofb"), round, total));
    }
    // The post-quantum ops, per operation
    std::vector<Rope> keys;
    results.push_back(timeEach(store, "pq.mlkem.keygen", "ML-KEM-768 key generation",
                               {{"seed", b(64, 8)}}, {}, 2000, &keys));
    RunInputs ek{{"ek", keys.at(0)}};
    std::vector<Rope> enc;
    results.push_back(timeEach(store, "pq.mlkem.encapsulate", "ML-KEM-768 encapsulate",
                               {{"randomness", b(32, 9)}}, ek, 2000, &enc));
    RunInputs dk{{"dk", keys.at(1)}, {"ciphertext", enc.at(0)}};
    results.push_back(
        timeEach(store, "pq.mlkem.decapsulate", "ML-KEM-768 decapsulate", {}, dk, 2000));
    std::vector<Rope> dsa;
    results.push_back(timeEach(store, "pq.mldsa.keygen", "ML-DSA-65 key generation",
                               {{"seed", b(32, 10)}}, {}, 500, &dsa));
    std::vector<uint8_t> msg(1024, 0x4d);
    Rope message = ropeFromBytes(store, msg.data(), msg.size());
    std::vector<Rope> sig;
    results.push_back(timeEach(store, "pq.mldsa.sign", "ML-DSA-65 sign (1 KiB, deterministic)", {},
                               {{"in", message}, {"privateKey", dsa.at(1)}}, 500, &sig));
    results.push_back(
        timeEach(store, "pq.mldsa.verify", "ML-DSA-65 verify (1 KiB)", {},
                 {{"in", message}, {"publicKey", dsa.at(0)}, {"signature", sig.at(0)}}, 500));
    std::vector<Rope> pair;
    results.push_back(timeEach(store, "pki.x25519.keygen", "X25519 key generation",
                               {{"key", b(32, 13)}}, {}, 2000, &pair));
    results.push_back(timeEach(store, "pki.x25519.agree", "X25519 key agreement", {},
                               {{"privateKey", pair.at(1)}, {"publicKey", pair.at(0)}}, 2000));
    const ParamSpec& sets = findOp("pq.slhdsa.sign")->params.at(0);
    for (size_t k = 0; k < sets.values.size(); ++k) {
        const auto& set = cipher::slhSet(static_cast<int>(k));
        const bool slow = std::string(set.name).back() == 's';
        const std::string name = set.name;
        RawParams p{{"set", s(sets.values[k])}};
        RawParams seeded = p;
        seeded["seed"] = b(3 * set.n, 14);
        std::vector<Rope> slh, signature;
        results.push_back(timeEach(store, "pq.slhdsa.keygen", (name + " key generation").c_str(),
                                   seeded, {}, slow ? 3 : 20, &slh));
        results.push_back(timeEach(store, "pq.slhdsa.sign", (name + " sign (1 KiB)").c_str(), p,
                                   {{"in", message}, {"privateKey", slh.at(1)}}, slow ? 3 : 10,
                                   &signature));
        results.push_back(timeEach(
            store, "pq.slhdsa.verify", (name + " verify (1 KiB)").c_str(), p,
            {{"in", message}, {"publicKey", slh.at(0)}, {"signature", signature.at(0)}}, 50));
    }
    std::ofstream(path, std::ios::binary) << results.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test
