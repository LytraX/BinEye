// The ciphers and the post-quantum ops: a libFuzzer target. The fuzzer's bytes: a mode
// byte, three parameter bytes, then the rest, the input. The keys, IVs and nonces come from the
// parameter bytes (a splitmix64 stream), so every case is deterministic.
// - Modes 0 to 7: a round trip. AES encrypt in each mode (ECB, CBC, CTR, GCM, CFB, OFB; a key of
//   16, 24 or 32 bytes; PKCS #7 or none), ChaCha20, ChaCha20-Poly1305: the encryption whole and
//   in pieces of 1 to N bytes on a rope cut at places, the same both ways; then the decryption
//   (with GCM's and Poly1305's tag from the encryption), whole and in pieces, the input again.
// - Modes 8 to 11: hostile input. AES decrypt in each mode and ChaCha20-Poly1305 decrypt of the
//   bytes with a tag from them; ML-KEM decapsulate and ML-DSA verify of a key, a ciphertext and a
//   signature cut from them (each of the set's own length, or not): an error or an output, never
//   a crash; the AEADs' tags never match by chance.
// - Modes 12 to 14: DES and 3DES (each variant, ECB, CBC, CFB, OFB, PKCS #7 or none, a
//   weak key now and then) and Blowfish (a key of 1 to 72 bytes) there and back, whole and in
//   pieces; DES and Blowfish decrypt of hostile bytes, whole and in pieces the same, refused only
//   for not whole blocks or a bad padding.
// - Mode 15: X25519 with a hostile public key (the first 32 bytes, or fewer): the length refused,
// an
//   all-zero secret refused, or the same secret with the private key clamped and the public key's
//   top bit changed.
// - Mode 16: SLH-DSA verify, in each set, of a public key and a signature cut from the bytes, each
//   of the set's length or not: never valid, its Reason never empty.
// The rules: no crash, no leak, no hang.
#include "cipher/pq.h"
#include "cipher/slhdsa.h"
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
    std::fprintf(stderr, "cipher: %s\n", what);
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

// Bytes from a seed: splitmix64
std::vector<uint8_t> stream(uint64_t seed, size_t n) {
    std::vector<uint8_t> out(n);
    uint64_t x = seed;
    for (size_t i = 0; i < n; i += 8) {
        uint64_t z = (x += 0x9E3779B97F4A7C15ull);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
        z ^= z >> 31;
        for (size_t k = 0; k < 8 && i + k < n; ++k) out[i + k] = static_cast<uint8_t>(z >> (8 * k));
    }
    return out;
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

struct Out {
    std::vector<std::vector<uint8_t>> values;
    std::string error; // an OpError's name, else empty
};

// One run: whole (`pieces` 0), or fed in pieces of 1 to `pieces` bytes on a rope cut at places
Out run(const char* id, const RawParams& params, const std::vector<uint8_t>& in, size_t pieces,
        uint8_t seed, RunInputs more = {}) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs inputs = std::move(more);
    inputs["in"] = ropeFromBytesCut(store(), in.data(), in.size(),
                                    pieces ? cutsOf(in.size(), seed) : std::vector<size_t>{});
    RunOptions o;
    if (pieces) {
        o.feed.kind = FeedPlan::Kind::Random;
        o.feed.size = pieces;
        o.feed.seed = seed;
    }
    Out r;
    try {
        RunResult res = runOp(store(), *op, params, inputs, o);
        for (auto& v : res.outputs) r.values.push_back(readAll(v));
    } catch (const OpError& e) {
        r.error = e.id().name;
    }
    return r;
}

const char* const kModes[] = {"ecb", "cbc", "ctr", "gcm", "cfb", "ofb"};

// A round trip: the same output whole and in pieces, there and back
void roundTrip(const char* there, const char* back, const RawParams& p, const RawParams& q,
               const std::vector<uint8_t>& in, size_t pieces, uint8_t seed, bool tagged) {
    Out e1 = run(there, p, in, 0, seed);
    Out e2 = run(there, p, in, pieces, seed);
    if (e1.error != e2.error || e1.values != e2.values) fail("encrypting in pieces differs");
    if (!e1.error.empty()) {
        // Only a block mode with no padding refuses its input: not whole blocks
        if (e1.error != "notBlocks") fail("the encryption refused its input");
        return;
    }
    RawParams dq = q;
    if (tagged) dq["tag"] = RawParam::ofBytes(e1.values.at(1));
    Out d1 = run(back, dq, e1.values.at(0), 0, seed);
    Out d2 = run(back, dq, e1.values.at(0), pieces, seed);
    if (!d1.error.empty() || d1.error != d2.error) fail("the decryption refused the encryption");
    if (d1.values.at(0) != in || d2.values.at(0) != in) fail("there and back isn't the input");
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 4) return 0;
    uint8_t mode = data[0], a = data[1], b = data[2], c = data[3];
    std::vector<uint8_t> in(data + 4, data + size);
    uint64_t seed = (uint64_t{a} << 16) | (uint64_t{b} << 8) | c;
    size_t pieces = 1 + (static_cast<size_t>(b) * 13 + c) % 300;
    auto bytes = [](std::vector<uint8_t> v) { return RawParam::ofBytes(std::move(v)); };
    auto s = RawParam::ofString;
    size_t keyLen = a % 3 == 0 ? 16 : a % 3 == 1 ? 24 : 32;
    const int m12 = mode % 17;
    switch (m12) {
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
    case 5: {
        const char* m = kModes[m12];
        RawParams p{{"mode", s(m)}, {"key", bytes(stream(seed, keyLen))}};
        if (m12 == 3) {
            p["nonce"] = bytes(stream(seed + 1, 1 + b % 60));
            p["aad"] = bytes(stream(seed + 2, c % 40));
        } else if (m12 != 0) {
            p["iv"] = bytes(stream(seed + 1, 16));
        }
        if (m12 < 2) p["padding"] = s(a & 8 ? "none" : "pkcs7");
        RawParams q = p;
        if (m12 == 3) p["tagLength"] = RawParam::ofInt(12 + b % 5);
        roundTrip("cipher.aes.encrypt", "cipher.aes.decrypt", p, q, in, pieces, c, m12 == 3);
        break;
    }
    case 6: {
        RawParams p{{"key", bytes(stream(seed, 32))},
                    {"nonce", bytes(stream(seed + 1, 12))},
                    {"counter", RawParam::ofInt(b & 1 ? 4294967295 - c : c)}};
        Out e1 = run("cipher.chacha20.crypt", p, in, 0, c);
        Out e2 = run("cipher.chacha20.crypt", p, in, pieces, c);
        if (e1.error != e2.error || e1.values != e2.values) fail("ChaCha20 in pieces differs");
        if (!e1.error.empty()) {
            if (e1.error != "counterOverflow") fail("ChaCha20 refused its input");
            break;
        }
        Out back = run("cipher.chacha20.crypt", p, e1.values.at(0), pieces, c);
        if (back.values.at(0) != in) fail("ChaCha20 twice isn't the input");
        break;
    }
    case 7: {
        RawParams p{{"key", bytes(stream(seed, 32))},
                    {"nonce", bytes(stream(seed + 1, 12))},
                    {"aad", bytes(stream(seed + 2, c % 40))}};
        roundTrip("cipher.chacha20.poly1305-encrypt", "cipher.chacha20.poly1305-decrypt", p, p, in,
                  pieces, c, true);
        break;
    }
    case 8: {
        // AES decrypt of hostile bytes, a tag cut from them for GCM: an error or an output
        const char* m = kModes[a % 6];
        RawParams p{{"mode", s(m)}, {"key", bytes(stream(seed, keyLen))}};
        if (a % 6 == 3) {
            p["nonce"] = bytes(stream(seed + 1, 12));
            std::vector<uint8_t> tag(16, b);
            for (size_t i = 0; i < 16 && i < in.size(); ++i) tag[i] = in[i];
            p["tag"] = bytes(tag);
        } else if (a % 6 != 0) {
            p["iv"] = bytes(stream(seed + 1, 16));
        }
        Out w = run("cipher.aes.decrypt", p, in, 0, c);
        Out k = run("cipher.aes.decrypt", p, in, pieces, c);
        if (w.error != k.error || w.values != k.values) fail("decrypting in pieces differs");
        if (a % 6 == 3 && w.error != "badTag") fail("a forged GCM tag was taken");
        break;
    }
    case 9: {
        std::vector<uint8_t> tag(16, b);
        for (size_t i = 0; i < 16 && i < in.size(); ++i) tag[i] = in[i];
        RawParams p{{"key", bytes(stream(seed, 32))},
                    {"nonce", bytes(stream(seed + 1, 12))},
                    {"tag", bytes(tag)}};
        Out w = run("cipher.chacha20.poly1305-decrypt", p, in, pieces, c);
        if (w.error != "badTag") fail("a forged Poly1305 tag was taken");
        break;
    }
    case 10: {
        // ML-KEM decapsulate: a decapsulation key and a ciphertext cut from the bytes, of the
        // set's lengths when b says so (OpenSSL's checks of the key; implicit rejection)
        const char* sets[] = {"mlkem512", "mlkem768", "mlkem1024"};
        const size_t dk[] = {1632, 2400, 3168}, ct[] = {768, 1088, 1568};
        size_t k = a % 3;
        size_t dn = b & 1 ? dk[k] : std::min<size_t>(in.size(), 4000);
        size_t cn = b & 2 ? ct[k] : static_cast<size_t>(c) * 7;
        std::vector<uint8_t> d = stream(seed, dn), t = stream(seed + 1, cn);
        for (size_t i = 0; i < in.size(); ++i) {
            if (i < d.size())
                d[i] ^= in[i];
            else if (i - d.size() < t.size())
                t[i - d.size()] ^= in[i];
        }
        if (b & 4) {
            // A real decapsulation key (from the seed) and a hostile ciphertext of its length:
            // implicit rejection gives a secret, never an error
            const OpSpec* kg = findOp("pq.mlkem.keygen");
            RunResult r = runOp(store(), *kg,
                                {{"set", s(sets[k])}, {"seed", bytes(stream(seed, 64))}}, {}, {});
            d = readAll(r.outputs.at(1));
            t.resize(ct[k]);
        }
        RunInputs more;
        more["dk"] = ropeFromBytesCut(store(), d.data(), d.size(), {});
        more["ciphertext"] = ropeFromBytesCut(store(), t.data(), t.size(), {});
        const OpSpec* op = findOp("pq.mlkem.decapsulate");
        try {
            RunResult r = runOp(store(), *op, {{"set", s(sets[k])}}, more, {});
            if (r.outputs.at(0).size() != 32) fail("a secret that isn't 32 bytes");
        } catch (const OpError&) {
            if (b & 4) fail("a real key's decapsulation refused a ciphertext of its length");
        }
        break;
    }
    case 12:
    case 13: {
        // DES / 3DES (12) or Blowfish (13) there and back
        const char* m64[] = {"ecb", "cbc", "cfb", "ofb"};
        const char* mm = m64[b % 4];
        bool des = m12 == 12;
        RawParams p{{"mode", s(mm)}};
        if (des) {
            const char* variants[] = {"des", "tdes2key", "tdes3key"};
            size_t v = a % 3;
            std::vector<uint8_t> key = stream(seed, 8 * (v + 1));
            // Now and then a weak key (FIPS 74): accepted, as any other
            if (c % 7 == 0) std::fill(key.begin(), key.begin() + 8, uint8_t{0x01});
            p["variant"] = s(variants[v]);
            p["key"] = bytes(key);
        } else {
            p["key"] = bytes(stream(seed, 1 + a % 72));
        }
        if (b % 4 != 0) p["iv"] = bytes(stream(seed + 1, 8));
        if (b % 4 < 2) p["padding"] = s(a & 8 ? "none" : "pkcs7");
        roundTrip(des ? "cipher.des.encrypt" : "cipher.blowfish.encrypt",
                  des ? "cipher.des.decrypt" : "cipher.blowfish.decrypt", p, p, in, pieces, c,
                  false);
        break;
    }
    case 14: {
        // DES or Blowfish decrypt of hostile bytes: whole and in pieces the same, and only the
        // two refusals of their input
        const char* m64[] = {"ecb", "cbc", "cfb", "ofb"};
        bool des = a & 1;
        RawParams p{{"mode", s(m64[b % 4])}};
        if (des) {
            p["variant"] = s("tdes3key");
            p["key"] = bytes(stream(seed, 24));
        } else {
            p["key"] = bytes(stream(seed, 1 + b % 72));
        }
        if (b % 4 != 0) p["iv"] = bytes(stream(seed + 1, 8));
        if (b % 4 < 2) p["padding"] = s(a & 2 ? "none" : "pkcs7");
        const char* id = des ? "cipher.des.decrypt" : "cipher.blowfish.decrypt";
        Out w = run(id, p, in, 0, c);
        Out k = run(id, p, in, pieces, c);
        if (w.error != k.error || w.values != k.values) fail("decrypting in pieces differs");
        if (!w.error.empty() && w.error != "notBlocks" && w.error != "badPadding")
            fail("a decryption refused its input for another reason");
        break;
    }
    case 15: {
        std::vector<uint8_t> sk = stream(seed, 32),
                             pk(in.begin(), in.begin() + std::min<size_t>(in.size(), 32));
        if (b & 1) pk.resize(32, c);
        auto agree = [&](const std::vector<uint8_t>& k, const std::vector<uint8_t>& u) {
            Out r;
            RunInputs ri;
            ri["privateKey"] = ropeFromBytesCut(store(), k.data(), k.size(), {});
            ri["publicKey"] = ropeFromBytesCut(store(), u.data(), u.size(), {});
            try {
                r.values.push_back(
                    readAll(runOp(store(), *findOp("pki.x25519.agree"), {}, ri, {}).outputs.at(0)));
            } catch (const OpError& e) {
                r.error = e.id().name;
            }
            return r;
        };
        Out w = agree(sk, pk);
        if (pk.size() != 32) {
            if (w.error != "publicKeyLength") fail("X25519 took a public key of another length");
            break;
        }
        if (!w.error.empty() && w.error != "zeroSecret") fail("X25519 refused a 32-byte key");
        if (w.error.empty() && w.values.at(0) == std::vector<uint8_t>(32))
            fail("X25519 gave an all-zero secret");
        sk[0] &= 248, sk[31] = static_cast<uint8_t>((sk[31] & 127) | 64);
        pk[31] ^= 128;
        Out k = agree(sk, pk);
        if (w.error != k.error || w.values != k.values)
            fail("X25519's clamping or masking differs");
        break;
    }
    case 16: {
        const OpSpec* op = findOp("pq.slhdsa.verify");
        const size_t k = a % 12;
        const auto& set = cipher::slhSet(static_cast<int>(k));
        std::vector<uint8_t> key = stream(seed, b & 1 ? set.pk : 1 + b);
        std::vector<uint8_t> sg = stream(seed + 1, b & 2 ? set.sig : 1 + c);
        for (size_t i = 0; i < in.size() && i < sg.size(); ++i) sg[i] ^= in[i];
        RunInputs more;
        more["publicKey"] = ropeFromBytesCut(store(), key.data(), key.size(), {});
        more["signature"] = ropeFromBytesCut(store(), sg.data(), sg.size(), {});
        Out w = run(
            "pq.slhdsa.verify",
            {{"set", s(op->params.at(0).values.at(k))}, {"context", bytes(stream(seed + 2, c))}},
            in, pieces, c, more);
        if (key.size() != set.pk) {
            if (w.error != "pkLength") fail("SLH-DSA took a public key of another length");
        } else if (!w.error.empty()) {
            fail("SLH-DSA verify refused its input");
        } else if (w.values.at(0) != std::vector<uint8_t>{0} || w.values.at(1).empty()) {
            fail("a forged SLH-DSA signature verified, or has no reason");
        }
        break;
    }
    default: {
        // ML-DSA verify: a public key and a signature cut from the bytes, the message the rest
        const char* sets[] = {"mldsa44", "mldsa65", "mldsa87"};
        const size_t pk[] = {1312, 1952, 2592}, sig[] = {2420, 3309, 4627};
        size_t k = a % 3;
        std::vector<uint8_t> key = stream(seed, b & 1 ? pk[k] : 1 + b);
        std::vector<uint8_t> sg = stream(seed + 1, b & 2 ? sig[k] : 1 + c);
        for (size_t i = 0; i < in.size() && i < sg.size(); ++i) sg[i] ^= in[i];
        RunInputs more;
        more["publicKey"] = ropeFromBytesCut(store(), key.data(), key.size(), {});
        more["signature"] = ropeFromBytesCut(store(), sg.data(), sg.size(), {});
        Out w = run("pq.mldsa.verify", {{"set", s(sets[k])}}, in, pieces, c, more);
        if (w.error.empty() && (w.values.at(0).size() != 1 || w.values.at(0)[0] != 0))
            fail("a forged ML-DSA signature verified");
        break;
    }
    }
    return 0;
}
