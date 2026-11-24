// The post-quantum ops' shared pieces (task 139, ENGINE.md "ML-KEM and ML-DSA"): FIPS 203's and
// FIPS 204's parameter sets with their encodings' sizes, OpenSSL 3's keys made from those raw
// encodings and read back as them, and FIPS 204's message representative μ. Header-only, for the
// ops in src-shared/ops/pq, which link OpenSSL.
//
// Every random value is an input (a seed, ML-KEM's m, ML-DSA's rnd), never drawn here: the ops are
// cached by their inputs, so the same inputs must give the same outputs.
#pragma once

#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/params.h>

#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <vector>

namespace bineye::cipher {

// FIPS 203 table 3: the encodings' sizes of ML-KEM-512, -768, -1024
struct KemSet {
    const char* name; // OpenSSL's and the standard's: "ML-KEM-768"
    size_t ek, dk, ct;
};
inline const KemSet& kemSet(int index) {
    static const KemSet sets[] = {{"ML-KEM-512", 800, 1632, 768},
                                  {"ML-KEM-768", 1184, 2400, 1088},
                                  {"ML-KEM-1024", 1568, 3168, 1568}};
    if (index < 0 || index > 2) throw std::runtime_error("unknown ML-KEM set");
    return sets[index];
}

// FIPS 204 table 2: the encodings' sizes of ML-DSA-44, -65, -87
struct DsaSet {
    const char* name; // "ML-DSA-65"
    size_t pk, sk, sig;
};
inline const DsaSet& dsaSet(int index) {
    static const DsaSet sets[] = {{"ML-DSA-44", 1312, 2560, 2420},
                                  {"ML-DSA-65", 1952, 4032, 3309},
                                  {"ML-DSA-87", 2592, 4896, 4627}};
    if (index < 0 || index > 2) throw std::runtime_error("unknown ML-DSA set");
    return sets[index];
}

// A size as the errors write it: 1,184
inline std::string grouped(uint64_t n) {
    std::string s = std::to_string(n);
    for (int i = static_cast<int>(s.size()) - 3; i > 0; i -= 3)
        s.insert(static_cast<size_t>(i), ",");
    return s;
}

// One OpenSSL key, freed with its owner
class Pkey {
public:
    Pkey() = default;
    explicit Pkey(EVP_PKEY* k) : k_(k) {}
    Pkey(const Pkey&) = delete;
    Pkey& operator=(const Pkey&) = delete;
    Pkey(Pkey&& o) noexcept : k_(o.k_) { o.k_ = nullptr; }
    Pkey& operator=(Pkey&& o) noexcept {
        if (this != &o) {
            if (k_) EVP_PKEY_free(k_);
            k_ = o.k_;
            o.k_ = nullptr;
        }
        return *this;
    }
    ~Pkey() {
        if (k_) EVP_PKEY_free(k_);
    }
    EVP_PKEY* get() const { return k_; }
    explicit operator bool() const { return k_ != nullptr; }

private:
    EVP_PKEY* k_ = nullptr;
};

// One context, freed with its owner
class PkeyCtx {
public:
    explicit PkeyCtx(EVP_PKEY_CTX* c) : c_(c) {
        if (!c_) throw std::runtime_error("OpenSSL gave no key context");
    }
    PkeyCtx(const PkeyCtx&) = delete;
    PkeyCtx& operator=(const PkeyCtx&) = delete;
    ~PkeyCtx() { EVP_PKEY_CTX_free(c_); }
    EVP_PKEY_CTX* get() const { return c_; }

private:
    EVP_PKEY_CTX* c_;
};

// A key pair from its seed (ML-KEM's d ‖ z, ML-DSA's ξ): OpenSSL's "seed" parameter of its key
// generation, which runs the standards' KeyGen_internal
inline Pkey keyFromSeed(const char* name, const std::vector<uint8_t>& seed) {
    PkeyCtx ctx(EVP_PKEY_CTX_new_from_name(nullptr, name, nullptr));
    if (EVP_PKEY_keygen_init(ctx.get()) != 1)
        throw std::runtime_error(std::string("OpenSSL has no ") + name);
    OSSL_PARAM ps[] = {
        OSSL_PARAM_construct_octet_string(OSSL_PKEY_PARAM_ML_KEM_SEED,
                                          const_cast<uint8_t*>(seed.data()), seed.size()),
        OSSL_PARAM_construct_end()};
    if (EVP_PKEY_CTX_set_params(ctx.get(), ps) != 1)
        throw std::runtime_error("OpenSSL refused the seed");
    EVP_PKEY* k = nullptr;
    if (EVP_PKEY_generate(ctx.get(), &k) != 1 || !k)
        throw std::runtime_error("OpenSSL's key generation failed");
    return Pkey(k);
}

// A key from its raw encoding: "pub" (an encapsulation or public key) or "priv" (a decapsulation
// or private key). An empty Pkey when OpenSSL refuses it (its checks: FIPS 203's of ek and dk)
inline Pkey keyFromRaw(const char* name, bool isPrivate, const std::vector<uint8_t>& raw) {
    PkeyCtx ctx(EVP_PKEY_CTX_new_from_name(nullptr, name, nullptr));
    if (EVP_PKEY_fromdata_init(ctx.get()) != 1)
        throw std::runtime_error(std::string("OpenSSL has no ") + name);
    OSSL_PARAM ps[] = {OSSL_PARAM_construct_octet_string(
                           isPrivate ? OSSL_PKEY_PARAM_PRIV_KEY : OSSL_PKEY_PARAM_PUB_KEY,
                           const_cast<uint8_t*>(raw.data()), raw.size()),
                       OSSL_PARAM_construct_end()};
    EVP_PKEY* k = nullptr;
    if (EVP_PKEY_fromdata(ctx.get(), &k, isPrivate ? EVP_PKEY_PRIVATE_KEY : EVP_PKEY_PUBLIC_KEY,
                          ps) != 1 ||
        !k) {
        return Pkey();
    }
    return Pkey(k);
}

// A key's raw encoding, "pub" or "priv"
inline std::vector<uint8_t> rawOf(const Pkey& k, bool isPrivate, size_t size) {
    std::vector<uint8_t> out(size);
    size_t got = 0;
    if (EVP_PKEY_get_octet_string_param(
            k.get(), isPrivate ? OSSL_PKEY_PARAM_PRIV_KEY : OSSL_PKEY_PARAM_PUB_KEY, out.data(),
            out.size(), &got) != 1 ||
        got != size) {
        throw std::runtime_error("OpenSSL gave no key encoding");
    }
    return out;
}

// SHAKE256, fed in pieces: FIPS 204's H
class Shake256 {
public:
    Shake256() : md_(EVP_MD_fetch(nullptr, "SHAKE256", nullptr)), ctx_(EVP_MD_CTX_new()) {
        if (!md_ || !ctx_ || EVP_DigestInit_ex2(ctx_, md_, nullptr) != 1)
            throw std::runtime_error("OpenSSL has no SHAKE256");
    }
    Shake256(const Shake256&) = delete;
    Shake256& operator=(const Shake256&) = delete;
    ~Shake256() {
        EVP_MD_CTX_free(ctx_);
        EVP_MD_free(md_);
    }
    void update(const uint8_t* p, size_t n) {
        if (n && EVP_DigestUpdate(ctx_, p, n) != 1) throw std::runtime_error("SHAKE256 failed");
    }
    void finish(uint8_t* out, size_t n) {
        if (EVP_DigestFinalXOF(ctx_, out, n) != 1) throw std::runtime_error("SHAKE256 failed");
    }

private:
    EVP_MD* md_;
    EVP_MD_CTX* ctx_;
};

// FIPS 204 algorithm 2 (pure ML-DSA.Sign) and 3 (Verify) with algorithm 7's line 6: μ =
// H(tr ‖ M', 64), M' = 0 ‖ |ctx| ‖ ctx ‖ M. Started with tr and the context; the message is fed in
// pieces; OpenSSL then signs or verifies μ ("mu"), as the standard's external-μ form allows
class MlDsaMu {
public:
    MlDsaMu(const uint8_t tr[64], const std::vector<uint8_t>& context) {
        h_.update(tr, 64);
        uint8_t head[2] = {0, static_cast<uint8_t>(context.size())};
        h_.update(head, 2);
        h_.update(context.data(), context.size());
    }
    void update(const uint8_t* p, size_t n) { h_.update(p, n); }
    void finish(uint8_t mu[64]) { h_.finish(mu, 64); }

private:
    Shake256 h_;
};

// tr = H(pk, 64) (FIPS 204 algorithm 8's line 6); in the private key it's at bytes 64 to 127
inline void trOfPublicKey(const std::vector<uint8_t>& pk, uint8_t tr[64]) {
    Shake256 h;
    h.update(pk.data(), pk.size());
    h.finish(tr, 64);
}

} // namespace bineye::cipher
