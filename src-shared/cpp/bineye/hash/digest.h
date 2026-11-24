// The hashes' and the KDFs' shared pieces (task 136, ENGINE.md "Hashes, HMAC and the KDFs"): a
// digest of the trimmed OpenSSL by its name, and HMAC (RFC 2104) on it. Header-only, for the ops in
// src-shared/ops/hash and src-shared/ops/kdf, which link OpenSSL.
//
// HMAC is written here, on OpenSSL's digests, rather than taken from OpenSSL's EVP_MAC, because
// PBKDF2 runs it hundreds of thousands of times: the inner and outer states after the key's block
// are kept, and each HMAC copies them (two compressions per message block, as OpenSSL's own PBKDF2
// does). OpenSSL's PBKDF2, scrypt and HKDF each run in one call, with no place for a cancel or a
// step; the ops here run in steps (ENGINE.md, "Slices").
#pragma once

#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/params.h>

#include <cstdint>
#include <cstring>
#include <stdexcept>
#include <string>
#include <vector>

namespace bineye::hash {

// The digests HMAC, PBKDF2 and HKDF take (their Hash parameter), in the order of its values in
// their op.json: md5, sha1, sha224, sha256, sha384, sha512, sha512t224, sha512t256, sha3v224,
// sha3v256, sha3v384, sha3v512. The generated enum's value is its index here
inline const char* mdOf(int hashIndex) {
    static const char* const names[] = {"MD5",      "SHA1",     "SHA2-224",     "SHA2-256",
                                        "SHA2-384", "SHA2-512", "SHA2-512/224", "SHA2-512/256",
                                        "SHA3-224", "SHA3-256", "SHA3-384",     "SHA3-512"};
    if (hashIndex < 0 || hashIndex >= 12) throw std::runtime_error("unknown digest");
    return names[hashIndex];
}
template <typename E>
const char* mdOf(E hash) {
    return mdOf(static_cast<int>(hash));
}
// The same digest's name as the ops' texts say it, for an error's values
template <typename E>
const char* mdTitle(E hash) {
    static const char* const names[] = {"MD5",      "SHA-1",    "SHA-224",     "SHA-256",
                                        "SHA-384",  "SHA-512",  "SHA-512/224", "SHA-512/256",
                                        "SHA3-224", "SHA3-256", "SHA3-384",    "SHA3-512"};
    int i = static_cast<int>(hash);
    return i >= 0 && i < 12 ? names[i] : "";
}
// A value's bytes, whole (a password, key material: small)
template <typename V>
std::vector<uint8_t> bytesOf(const V& v) {
    std::vector<uint8_t> out(static_cast<size_t>(v.size()));
    if (!out.empty()) v.read(0, out.size(), out.data());
    return out;
}

// One fetched algorithm, freed with its owner
class Md {
public:
    explicit Md(const char* name) : md_(EVP_MD_fetch(nullptr, name, nullptr)) {
        if (!md_) throw std::runtime_error(std::string("OpenSSL has no ") + name);
    }
    ~Md() { EVP_MD_free(md_); }
    Md(const Md&) = delete;
    Md& operator=(const Md&) = delete;
    EVP_MD* get() const { return md_; }
    size_t size() const { return static_cast<size_t>(EVP_MD_get_size(md_)); }
    // The block HMAC pads its key to: SHA-3's rate (FIPS 202 section 7's HMAC, as OpenSSL gives it)
    size_t block() const { return static_cast<size_t>(EVP_MD_get_block_size(md_)); }

private:
    EVP_MD* md_;
};

class MdCtx {
public:
    MdCtx() : ctx_(EVP_MD_CTX_new()) {
        if (!ctx_) throw std::bad_alloc();
    }
    ~MdCtx() { EVP_MD_CTX_free(ctx_); }
    MdCtx(const MdCtx&) = delete;
    MdCtx& operator=(const MdCtx&) = delete;
    EVP_MD_CTX* get() const { return ctx_; }

private:
    EVP_MD_CTX* ctx_;
};

inline void check(int ok, const char* what) {
    if (ok != 1) throw std::runtime_error(std::string("OpenSSL failed: ") + what);
}

// A streaming digest: init, update in pieces of any size, final (an XOF's length given there)
class Digest {
public:
    // `params`: the algorithm's own settings (BLAKE2's digest size), or null
    explicit Digest(const char* name, const OSSL_PARAM* params = nullptr) : md_(name) {
        check(EVP_DigestInit_ex2(ctx_.get(), md_.get(), params), "digest init");
    }
    void update(const uint8_t* p, size_t n) {
        if (n) check(EVP_DigestUpdate(ctx_.get(), p, n), "digest update");
    }
    size_t size() const { return static_cast<size_t>(EVP_MD_CTX_get_size(ctx_.get())); }
    std::vector<uint8_t> final() {
        std::vector<uint8_t> out(EVP_MAX_MD_SIZE);
        unsigned n = 0;
        check(EVP_DigestFinal_ex(ctx_.get(), out.data(), &n), "digest final");
        out.resize(n);
        return out;
    }
    // An extendable-output function's `n` bytes (SHAKE)
    void finalXof(uint8_t* out, size_t n) {
        check(EVP_DigestFinalXOF(ctx_.get(), out, n), "digest final XOF");
    }

private:
    Md md_;
    MdCtx ctx_;
};

// HMAC (RFC 2104) on a digest. The key is hashed first when it's longer than the block (2104's
// section 2); the states after the inner and the outer padded key are kept, so each message
// starts from a copy of them
class Hmac {
public:
    Hmac(const char* name, const uint8_t* key, size_t keyLen) : md_(name) {
        size_t block = md_.block();
        std::vector<uint8_t> k(block, 0);
        if (keyLen > block) {
            MdCtx h;
            unsigned n = 0;
            check(EVP_DigestInit_ex2(h.get(), md_.get(), nullptr), "hmac key init");
            check(EVP_DigestUpdate(h.get(), key, keyLen), "hmac key");
            check(EVP_DigestFinal_ex(h.get(), k.data(), &n), "hmac key final");
        } else if (keyLen) {
            std::memcpy(k.data(), key, keyLen);
        }
        std::vector<uint8_t> pad(block);
        for (size_t i = 0; i < block; ++i) pad[i] = k[i] ^ 0x36;
        check(EVP_DigestInit_ex2(inner0_.get(), md_.get(), nullptr), "hmac inner init");
        check(EVP_DigestUpdate(inner0_.get(), pad.data(), block), "hmac inner pad");
        for (size_t i = 0; i < block; ++i) pad[i] = k[i] ^ 0x5c;
        check(EVP_DigestInit_ex2(outer0_.get(), md_.get(), nullptr), "hmac outer init");
        check(EVP_DigestUpdate(outer0_.get(), pad.data(), block), "hmac outer pad");
        OPENSSL_cleanse(k.data(), k.size());
        OPENSSL_cleanse(pad.data(), pad.size());
        reset();
    }
    size_t size() const { return md_.size(); }
    // A new message, under the same key
    void reset() { check(EVP_MD_CTX_copy_ex(inner_.get(), inner0_.get()), "hmac copy"); }
    void update(const uint8_t* p, size_t n) {
        if (n) check(EVP_DigestUpdate(inner_.get(), p, n), "hmac update");
    }
    // The MAC into `out` (size() bytes); the next message needs reset()
    void final(uint8_t* out) {
        uint8_t in[EVP_MAX_MD_SIZE];
        unsigned n = 0;
        check(EVP_DigestFinal_ex(inner_.get(), in, &n), "hmac inner final");
        check(EVP_MD_CTX_copy_ex(outer_.get(), outer0_.get()), "hmac copy");
        check(EVP_DigestUpdate(outer_.get(), in, n), "hmac outer");
        check(EVP_DigestFinal_ex(outer_.get(), out, &n), "hmac outer final");
    }
    // One whole message
    void mac(const uint8_t* p, size_t n, uint8_t* out) {
        reset();
        update(p, n);
        final(out);
    }

private:
    Md md_;
    MdCtx inner0_, outer0_, inner_, outer_;
};

// PBKDF2 (RFC 8018 section 5.2) with HMAC, a block at a time and its iterations in steps: the
// state of the block under way is kept between calls
class Pbkdf2 {
public:
    Pbkdf2(const char* name, const std::vector<uint8_t>& password, std::vector<uint8_t> salt,
           uint64_t iterations, size_t length)
        : hmac_(name, password.data(), password.size()),
          salt_(std::move(salt)),
          iterations_(iterations),
          length_(length),
          h_(hmac_.size()) {
        out_.reserve(length);
    }
    ~Pbkdf2() {
        OPENSSL_cleanse(u_, sizeof u_);
        OPENSSL_cleanse(t_, sizeof t_);
        if (!out_.empty()) OPENSSL_cleanse(out_.data(), out_.size());
    }
    // Iterations done of the whole (blocks × iterations), for the progress
    uint64_t total() const { return blocks() * iterations_; }
    uint64_t done() const { return done_; }
    bool finished() const { return out_.size() >= length_; }
    // Runs about `budget` iterations; true once the key is whole
    bool run(uint64_t budget) {
        while (!finished() && budget) {
            if (iter_ == 0) {
                // U1 = PRF(P, S || INT(i))
                uint8_t be[4] = {uint8_t(block_ >> 24), uint8_t(block_ >> 16), uint8_t(block_ >> 8),
                                 uint8_t(block_)};
                hmac_.reset();
                hmac_.update(salt_.data(), salt_.size());
                hmac_.update(be, 4);
                hmac_.final(u_);
                std::memcpy(t_, u_, h_);
                iter_ = 1;
                ++done_;
                --budget;
            }
            for (; iter_ < iterations_ && budget; ++iter_, --budget, ++done_) {
                hmac_.mac(u_, h_, u_);
                for (size_t i = 0; i < h_; ++i) t_[i] ^= u_[i];
            }
            if (iter_ == iterations_) {
                size_t take = std::min(h_, length_ - out_.size());
                out_.insert(out_.end(), t_, t_ + take);
                ++block_;
                iter_ = 0;
            }
        }
        return finished();
    }
    const std::vector<uint8_t>& key() const { return out_; }

private:
    uint64_t blocks() const { return (length_ + h_ - 1) / h_; }
    Hmac hmac_;
    std::vector<uint8_t> salt_;
    uint64_t iterations_;
    size_t length_;
    size_t h_;
    uint32_t block_ = 1;
    uint64_t iter_ = 0;
    uint64_t done_ = 0;
    uint8_t u_[EVP_MAX_MD_SIZE]{};
    uint8_t t_[EVP_MAX_MD_SIZE]{};
    std::vector<uint8_t> out_;
};

} // namespace bineye::hash
