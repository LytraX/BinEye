// scrypt (RFC 7914): own code for its steps, on hash/digest.h's PBKDF2-HMAC-SHA256 (OpenSSL's
// SHA-256). OpenSSL's scrypt runs in one call; this one runs in steps (ENGINE.md, "Slices"):
// - B = PBKDF2-HMAC-SHA256(P, S, 1, p × 128 × r)                        (section 6, step 1)
// - each of B's p blocks through scryptROMix (section 5): N BlockMix calls filling V, then N
//   reading it back, a step about its budget's BlockMix calls (each 128 × r bytes of Salsa20/8)
// - DK = PBKDF2-HMAC-SHA256(P, B, 1, dkLen)                              (section 6, step 3)
// The words are little-endian, as section 4 reads them. Header-only, for the ops that link OpenSSL.
#pragma once

#include "core/op_memory.h"
#include "hash/digest.h"

#include <cstdint>
#include <cstring>
#include <utility>
#include <vector>

namespace bineye::hash {

namespace scrypt {

inline uint32_t rotl(uint32_t x, int n) {
    return (x << n) | (x >> (32 - n));
}

// Salsa20/8's core (section 3) on 16 words, in place
inline void salsa208(uint32_t b[16]) {
    uint32_t x[16];
    std::memcpy(x, b, sizeof x);
    for (int i = 0; i < 8; i += 2) {
        x[4] ^= rotl(x[0] + x[12], 7), x[8] ^= rotl(x[4] + x[0], 9);
        x[12] ^= rotl(x[8] + x[4], 13), x[0] ^= rotl(x[12] + x[8], 18);
        x[9] ^= rotl(x[5] + x[1], 7), x[13] ^= rotl(x[9] + x[5], 9);
        x[1] ^= rotl(x[13] + x[9], 13), x[5] ^= rotl(x[1] + x[13], 18);
        x[14] ^= rotl(x[10] + x[6], 7), x[2] ^= rotl(x[14] + x[10], 9);
        x[6] ^= rotl(x[2] + x[14], 13), x[10] ^= rotl(x[6] + x[2], 18);
        x[3] ^= rotl(x[15] + x[11], 7), x[7] ^= rotl(x[3] + x[15], 9);
        x[11] ^= rotl(x[7] + x[3], 13), x[15] ^= rotl(x[11] + x[7], 18);
        x[1] ^= rotl(x[0] + x[3], 7), x[2] ^= rotl(x[1] + x[0], 9);
        x[3] ^= rotl(x[2] + x[1], 13), x[0] ^= rotl(x[3] + x[2], 18);
        x[6] ^= rotl(x[5] + x[4], 7), x[7] ^= rotl(x[6] + x[5], 9);
        x[4] ^= rotl(x[7] + x[6], 13), x[5] ^= rotl(x[4] + x[7], 18);
        x[11] ^= rotl(x[10] + x[9], 7), x[8] ^= rotl(x[11] + x[10], 9);
        x[9] ^= rotl(x[8] + x[11], 13), x[10] ^= rotl(x[9] + x[8], 18);
        x[12] ^= rotl(x[15] + x[14], 7), x[13] ^= rotl(x[12] + x[15], 9);
        x[14] ^= rotl(x[13] + x[12], 13), x[15] ^= rotl(x[14] + x[13], 18);
    }
    for (int i = 0; i < 16; ++i) b[i] += x[i];
}

// scryptBlockMix (section 4) of 2r 64-byte blocks, as words: `in` to `out`
inline void blockMix(const uint32_t* in, uint32_t* out, size_t r) {
    uint32_t x[16];
    std::memcpy(x, in + (2 * r - 1) * 16, 64);
    for (size_t i = 0; i < 2 * r; ++i) {
        for (int k = 0; k < 16; ++k) x[k] ^= in[i * 16 + k];
        salsa208(x);
        // Y_i: the even ones first, then the odd
        size_t at = (i % 2 == 0) ? (i / 2) : (r + i / 2);
        std::memcpy(out + at * 16, x, 64);
    }
}

inline uint32_t le32(const uint8_t* p) {
    return uint32_t(p[0]) | (uint32_t(p[1]) << 8) | (uint32_t(p[2]) << 16) | (uint32_t(p[3]) << 24);
}

} // namespace scrypt

// Which of RFC 7914's limits (section 2) the numbers break
enum class ScryptLimit {
    none,
    notPowerOfTwo, // N is a power of two over 1
    rp,            // r × p < 2^30
    nr,            // N < 2^(128 × r / 8)
};

class Scrypt {
public:
    static ScryptLimit limitOf(uint64_t n, uint64_t r, uint64_t p) {
        if (n < 2 || (n & (n - 1)) != 0) return ScryptLimit::notPowerOfTwo;
        if (r * p >= (uint64_t{1} << 30)) return ScryptLimit::rp;
        // r = 1 allows N up to 2^15; r >= 4, every N of 64 bits
        if (r < 4 && n >= (uint64_t{1} << (16 * r))) return ScryptLimit::nr;
        return ScryptLimit::none;
    }

    // For numbers limitOf() takes, their memory (V's 128 × N × r bytes) checked by the caller.
    // Throws std::bad_alloc when it can't be had
    Scrypt(std::vector<uint8_t> password, std::vector<uint8_t> salt, uint64_t n, size_t r, size_t p,
           size_t length)
        : n_(n), r_(r), p_(p), length_(length), password_(std::move(password)) {
        v_.resize(static_cast<size_t>(n_ * 32 * r_));
        x_.resize(32 * r_);
        t_.resize(32 * r_);
        Pbkdf2 b("SHA2-256", password_, std::move(salt), 1, p_ * 128 * r_);
        b.run(UINT64_MAX);
        b_ = b.key();
    }
    ~Scrypt() {
        if (!v_.empty()) OPENSSL_cleanse(v_.data(), v_.size() * 4);
        if (!b_.empty()) OPENSSL_cleanse(b_.data(), b_.size());
        if (!x_.empty()) OPENSSL_cleanse(x_.data(), x_.size() * 4);
        if (!password_.empty()) OPENSSL_cleanse(password_.data(), password_.size());
        if (!key_.empty()) OPENSSL_cleanse(key_.data(), key_.size());
    }
    Scrypt(const Scrypt&) = delete;
    Scrypt& operator=(const Scrypt&) = delete;

    // BlockMix calls done of all, for the progress
    uint64_t done() const { return (part_ * 2 + (mixing_ ? 1 : 0)) * n_ + i_; }
    uint64_t total() const { return 2 * n_ * p_; }

    // Runs about `budget` BlockMix calls; true once the key is whole
    bool run(uint64_t budget) {
        const size_t words = 32 * r_;
        while (budget && part_ < p_) {
            if (i_ == 0 && !mixing_) {
                // X = B_part, as words
                for (size_t k = 0; k < words; ++k)
                    x_[k] = scrypt::le32(&b_[part_ * 128 * r_ + 4 * k]);
            }
            for (; budget && i_ < n_; --budget, ++i_) {
                if (!mixing_) {
                    std::memcpy(&v_[i_ * words], x_.data(), words * 4);
                    scrypt::blockMix(x_.data(), t_.data(), r_);
                } else {
                    // Integerify: the last 64-byte block's first word (and the next, past 2^32)
                    const uint32_t* last = &x_[(2 * r_ - 1) * 16];
                    uint64_t j = (uint64_t(last[0]) | (uint64_t(last[1]) << 32)) & (n_ - 1);
                    const uint32_t* vj = &v_[j * words];
                    for (size_t k = 0; k < words; ++k) t_[k] = x_[k] ^ vj[k];
                    scrypt::blockMix(t_.data(), x_.data(), r_);
                    continue;
                }
                std::swap(x_, t_);
            }
            if (i_ == n_) {
                if (!mixing_) {
                    mixing_ = true;
                } else {
                    for (size_t k = 0; k < words; ++k) {
                        uint8_t* o = &b_[part_ * 128 * r_ + 4 * k];
                        o[0] = uint8_t(x_[k]), o[1] = uint8_t(x_[k] >> 8);
                        o[2] = uint8_t(x_[k] >> 16), o[3] = uint8_t(x_[k] >> 24);
                    }
                    mixing_ = false;
                    ++part_;
                }
                i_ = 0;
            }
        }
        if (part_ < p_) return false;
        if (key_.empty()) {
            Pbkdf2 dk("SHA2-256", password_, b_, 1, length_);
            dk.run(UINT64_MAX);
            key_ = dk.key();
        }
        return true;
    }
    const std::vector<uint8_t>& key() const { return key_; }

private:
    uint64_t n_ = 0;
    size_t r_ = 0, p_ = 0, length_ = 0;
    std::vector<uint8_t> password_, b_, key_;
    OpVector<uint32_t> v_;
    std::vector<uint32_t> x_, t_;
    size_t part_ = 0;
    uint64_t i_ = 0;
    bool mixing_ = false;
};

} // namespace bineye::hash
