// scrypt (RFC 7914): own code for its steps, on hash/digest.h's PBKDF2-HMAC-SHA256 (OpenSSL's
// SHA-256). OpenSSL's scrypt runs in one call; this one runs in steps (ENGINE.md, "Slices"):
// - B = PBKDF2-HMAC-SHA256(P, S, 1, p × 128 × r)                        (section 6, step 1)
// - each of B's p blocks through scryptROMix (section 5): N BlockMix calls filling V, then N
//   reading it back, a step about its budget's BlockMix calls (each 128 × r bytes of Salsa20/8)
// - DK = PBKDF2-HMAC-SHA256(P, B, 1, dkLen)                              (section 6, step 3)
// Its parameters are checked first (N a power of two over 1; r × p < 2^30; N < 2^(128 × r / 8)),
// then its memory, V's 128 × N × r bytes, against the run's memory budget: refused before it
// starts, never clamped. The words are little-endian, as section 4 reads them.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "core/op_memory.h"
#include "core/store.h"
#include "hash/digest.h"

#include <algorithm>
#include <cstring>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::kdf_scrypt_derive;

inline uint32_t rotl(uint32_t x, int n) {
    return (x << n) | (x >> (32 - n));
}

// Salsa20/8's core (section 3) on 16 words, in place
void salsa208(uint32_t b[16]) {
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
void blockMix(const uint32_t* in, uint32_t* out, size_t r) {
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

uint32_t le32(const uint8_t* p) {
    return uint32_t(p[0]) | (uint32_t(p[1]) << 8) | (uint32_t(p[2]) << 16) | (uint32_t(p[3]) << 24);
}

class Scrypt : public WholeOp {
public:
    ~Scrypt() override {
        if (!v_.empty()) OPENSSL_cleanse(v_.data(), v_.size() * 4);
        if (!b_.empty()) OPENSSL_cleanse(b_.data(), b_.size());
        if (!x_.empty()) OPENSSL_cleanse(x_.data(), x_.size() * 4);
        if (!password_.empty()) OPENSSL_cleanse(password_.data(), password_.size());
    }
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }
    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!started_) start(ctx);
        const size_t words = 32 * r_;
        uint64_t budget = std::max<uint64_t>(1, bytes / (128 * r_));
        while (budget && part_ < p_) {
            if (i_ == 0 && !mixing_) {
                // X = B_part, as words
                for (size_t k = 0; k < words; ++k) x_[k] = le32(&b_[part_ * 128 * r_ + 4 * k]);
            }
            for (; budget && i_ < n_; --budget, ++i_) {
                if (!mixing_) {
                    std::memcpy(&v_[i_ * words], x_.data(), words * 4);
                    blockMix(x_.data(), t_.data(), r_);
                } else {
                    // Integerify: the last 64-byte block's first word (and the next, past 2^32)
                    const uint32_t* last = &x_[(2 * r_ - 1) * 16];
                    uint64_t j = (uint64_t(last[0]) | (uint64_t(last[1]) << 32)) & (n_ - 1);
                    const uint32_t* vj = &v_[j * words];
                    for (size_t k = 0; k < words; ++k) t_[k] = x_[k] ^ vj[k];
                    blockMix(t_.data(), x_.data(), r_);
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
            ctx.progress.set(((part_ * 2 + (mixing_ ? 1 : 0)) * n_ + i_), 2 * n_ * p_);
            if (budget) ctx.checkCancel();
        }
        if (part_ < p_) return false;
        hash::Pbkdf2 dk("SHA2-256", password_, b_, 1, length_);
        dk.run(UINT64_MAX);
        ctx.out(spec::outputs::out).write(dk.key().data(), dk.key().size());
        return true;
    }

private:
    void start(OpContext& ctx) {
        started_ = true;
        auto p = spec::readParams(ctx.params);
        n_ = static_cast<uint64_t>(p.n);
        r_ = static_cast<size_t>(p.r);
        p_ = static_cast<size_t>(p.p);
        length_ = static_cast<size_t>(p.length);
        if (n_ < 2 || (n_ & (n_ - 1)) != 0)
            throw InputError(spec::errors::notPowerOfTwo, {{"n", std::to_string(n_)}});
        if (uint64_t(r_) * uint64_t(p_) >= (uint64_t{1} << 30))
            throw InputError(spec::errors::rp, {{"rp", std::to_string(uint64_t(r_) * p_)}});
        // N < 2^(128 × r / 8): r = 1 allows N up to 2^15; r >= 4, every N this takes
        if (r_ < 4 && n_ >= (uint64_t{1} << (16 * r_))) {
            throw InputError(spec::errors::nr,
                             {{"n", std::to_string(n_)}, {"r", std::to_string(r_)}});
        }
        // V's memory against the run's budget (the store's): refused before anything runs
        uint64_t budget = StoreConfig{}.memoryBudget;
        try {
            budget = ctx.store().config().memoryBudget;
        } catch (const std::logic_error&) {
        }
        const uint64_t perN = 128 * uint64_t(r_);
        auto refuse = [&] {
            long double needed = static_cast<long double>(perN) * static_cast<long double>(n_);
            uint64_t shown = needed >= 1.8e19L ? UINT64_MAX : static_cast<uint64_t>(needed);
            throw LimitError(spec::errors::memory,
                             {{"needed", byteCount(shown)}, {"budget", byteCount(budget)}});
        };
        if (n_ > budget / perN) refuse();
        try {
            v_.resize(static_cast<size_t>(n_ * 32 * r_));
        } catch (const std::bad_alloc&) {
            refuse();
        }
        x_.resize(32 * r_);
        t_.resize(32 * r_);
        password_ = hash::bytesOf(ctx.input(spec::inputs::in));
        hash::Pbkdf2 b("SHA2-256", password_, p.salt, 1, p_ * 128 * r_);
        b.run(UINT64_MAX);
        b_ = b.key();
    }

    bool started_ = false;
    uint64_t n_ = 0;
    size_t r_ = 0, p_ = 0, length_ = 0;
    std::vector<uint8_t> password_, b_;
    std::vector<uint32_t, OpAllocator<uint32_t>> v_;
    std::vector<uint32_t> x_, t_;
    size_t part_ = 0;
    uint64_t i_ = 0;
    bool mixing_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(kdf_scrypt_derive, Scrypt)
