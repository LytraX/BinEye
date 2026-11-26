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

#include "hash/md4.h"
#include "hash/whirlpool.h"

#include <cstdint>
#include <cstring>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

namespace bineye::hash {

// The digests HMAC, PBKDF2 and HKDF take (their Hash parameter), in the order of its values in
// their op.json: md5, sha1, sha224, sha256, sha384, sha512, sha512t224, sha512t256, sha3v224,
// sha3v256, sha3v384, sha3v512, and HMAC's and PBKDF2's md4, ripemd160, whirlpool (task 146). The
// generated enum's value is its index here. MD4 and Whirlpool are written here (md4.h,
// whirlpool.h): OpenSSL keeps them in its legacy provider, which this build leaves out
constexpr int kDigests = 15;
inline const char* mdOf(int hashIndex) {
    static const char* const names[kDigests] = {
        "MD5",      "SHA1",         "SHA2-224",     "SHA2-256",  "SHA2-384",
        "SHA2-512", "SHA2-512/224", "SHA2-512/256", "SHA3-224",  "SHA3-256",
        "SHA3-384", "SHA3-512",     "MD4",          "RIPEMD160", "WHIRLPOOL"};
    if (hashIndex < 0 || hashIndex >= kDigests) throw std::runtime_error("unknown digest");
    return names[hashIndex];
}
template <typename E>
const char* mdOf(E hash) {
    return mdOf(static_cast<int>(hash));
}
// The same digest's name as the ops' texts say it, for an error's values
template <typename E>
const char* mdTitle(E hash) {
    static const char* const names[kDigests] = {
        "MD5",      "SHA-1",       "SHA-224",     "SHA-256",    "SHA-384",
        "SHA-512",  "SHA-512/224", "SHA-512/256", "SHA3-224",   "SHA3-256",
        "SHA3-384", "SHA3-512",    "MD4",         "RIPEMD-160", "Whirlpool"};
    int i = static_cast<int>(hash);
    return i >= 0 && i < kDigests ? names[i] : "";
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

// The digests written here, by mdOf's name (the rest are OpenSSL's)
enum class OwnHash { none, md4, whirlpool };
inline OwnHash ownHash(const char* name) {
    if (std::strcmp(name, "MD4") == 0) return OwnHash::md4;
    if (std::strcmp(name, "WHIRLPOOL") == 0) return OwnHash::whirlpool;
    return OwnHash::none;
}

// A digest's size and the block HMAC pads its key to, by mdOf's name
inline size_t mdSize(const char* name) {
    switch (ownHash(name)) {
    case OwnHash::md4:
        return Md4::kSize;
    case OwnHash::whirlpool:
        return Whirlpool::kSize;
    default:
        return Md(name).size();
    }
}
inline size_t mdBlock(const char* name) {
    switch (ownHash(name)) {
    case OwnHash::md4:
        return Md4::kBlock;
    case OwnHash::whirlpool:
        return Whirlpool::kBlock;
    default:
        return Md(name).block();
    }
}

// One running digest of mdOf's names: OpenSSL's (`md`), or one written here; copied from another
// of the same digest, as HMAC's kept states are
class HashCtx {
public:
    HashCtx(const Md* md, OwnHash own) : md_(md), own_(own) { init(); }
    HashCtx(const HashCtx&) = delete;
    HashCtx& operator=(const HashCtx&) = delete;
    ~HashCtx() {
        OPENSSL_cleanse(&md4_, sizeof md4_);
        OPENSSL_cleanse(&wp_, sizeof wp_);
    }
    void init() {
        switch (own_) {
        case OwnHash::md4:
            md4_ = Md4{};
            break;
        case OwnHash::whirlpool:
            wp_ = Whirlpool{};
            break;
        default:
            check(EVP_DigestInit_ex2(ctx_.get(), md_->get(), nullptr), "digest init");
        }
    }
    void update(const uint8_t* p, size_t n) {
        if (!n) return;
        switch (own_) {
        case OwnHash::md4:
            md4_.update(p, n);
            break;
        case OwnHash::whirlpool:
            wp_.update(p, n);
            break;
        default:
            check(EVP_DigestUpdate(ctx_.get(), p, n), "digest update");
        }
    }
    // The digest into `out`; the state then needs init() or copyFrom()
    void final(uint8_t* out) {
        unsigned n = 0;
        switch (own_) {
        case OwnHash::md4:
            md4_.final(out);
            break;
        case OwnHash::whirlpool:
            wp_.final(out);
            break;
        default:
            check(EVP_DigestFinal_ex(ctx_.get(), out, &n), "digest final");
        }
    }
    void copyFrom(const HashCtx& o) {
        switch (own_) {
        case OwnHash::md4:
            md4_ = o.md4_;
            break;
        case OwnHash::whirlpool:
            wp_ = o.wp_;
            break;
        default:
            check(EVP_MD_CTX_copy_ex(ctx_.get(), o.ctx_.get()), "digest copy");
        }
    }

private:
    const Md* md_;
    OwnHash own_;
    MdCtx ctx_;
    Md4 md4_;
    Whirlpool wp_;
};

// HMAC (RFC 2104) on a digest. The key is hashed first when it's longer than the block (2104's
// section 2); the states after the inner and the outer padded key are kept, so each message
// starts from a copy of them
class Hmac {
public:
    Hmac(const char* name, const uint8_t* key, size_t keyLen) : own_(ownHash(name)) {
        if (own_ == OwnHash::none) md_.emplace(name);
        const Md* md = md_ ? &*md_ : nullptr;
        size_ = mdSize(name);
        size_t block = mdBlock(name);
        inner0_.emplace(md, own_);
        outer0_.emplace(md, own_);
        inner_.emplace(md, own_);
        outer_.emplace(md, own_);
        std::vector<uint8_t> k(block, 0);
        if (keyLen > block) {
            HashCtx h(md, own_);
            h.update(key, keyLen);
            h.final(k.data());
        } else if (keyLen) {
            std::memcpy(k.data(), key, keyLen);
        }
        std::vector<uint8_t> pad(block);
        for (size_t i = 0; i < block; ++i) pad[i] = k[i] ^ 0x36;
        inner0_->update(pad.data(), block);
        for (size_t i = 0; i < block; ++i) pad[i] = k[i] ^ 0x5c;
        outer0_->update(pad.data(), block);
        OPENSSL_cleanse(k.data(), k.size());
        OPENSSL_cleanse(pad.data(), pad.size());
        reset();
    }
    size_t size() const { return size_; }
    // A new message, under the same key
    void reset() { inner_->copyFrom(*inner0_); }
    void update(const uint8_t* p, size_t n) { inner_->update(p, n); }
    // The MAC into `out` (size() bytes); the next message needs reset()
    void final(uint8_t* out) {
        uint8_t in[EVP_MAX_MD_SIZE];
        inner_->final(in);
        outer_->copyFrom(*outer0_);
        outer_->update(in, size_);
        outer_->final(out);
    }
    // One whole message
    void mac(const uint8_t* p, size_t n, uint8_t* out) {
        reset();
        update(p, n);
        final(out);
    }

private:
    OwnHash own_;
    std::optional<Md> md_;
    size_t size_ = 0;
    std::optional<HashCtx> inner0_, outer0_, inner_, outer_;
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
