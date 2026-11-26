// MD4 (RFC 1320), written here (task 146): OpenSSL 3 keeps it in its legacy provider, which costs
// the web worker more than this file does (ENGINE.md, "The legacy algorithms"). Streaming: update
// in pieces of any size, final once. Checked against RFC 1320 A.5 and the system's openssl.
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace bineye::hash {

class Md4 {
public:
    static constexpr size_t kSize = 16;
    static constexpr size_t kBlock = 64;

    void update(const uint8_t* p, size_t n) {
        size_t have = static_cast<size_t>(count_ % kBlock);
        count_ += n;
        if (have) {
            size_t take = n < kBlock - have ? n : kBlock - have;
            std::memcpy(buf_ + have, p, take);
            p += take;
            n -= take;
            if (have + take < kBlock) return;
            block(buf_);
        }
        for (; n >= kBlock; p += kBlock, n -= kBlock) block(p);
        if (n) std::memcpy(buf_, p, n);
    }

    // The digest into `out` (16 bytes); the object is spent
    void final(uint8_t* out) {
        uint64_t bits = count_ * 8;
        static const uint8_t pad[kBlock] = {0x80};
        size_t have = static_cast<size_t>(count_ % kBlock);
        update(pad, have < 56 ? 56 - have : 120 - have);
        uint8_t len[8];
        for (int i = 0; i < 8; ++i) len[i] = static_cast<uint8_t>(bits >> (8 * i));
        update(len, 8);
        for (int i = 0; i < 4; ++i)
            for (int j = 0; j < 4; ++j) out[4 * i + j] = static_cast<uint8_t>(h_[i] >> (8 * j));
    }

private:
    static uint32_t rotl(uint32_t x, int s) { return (x << s) | (x >> (32 - s)); }

    void block(const uint8_t* p) {
        uint32_t x[16];
        for (int i = 0; i < 16; ++i)
            x[i] = uint32_t(p[4 * i]) | uint32_t(p[4 * i + 1]) << 8 | uint32_t(p[4 * i + 2]) << 16 |
                   uint32_t(p[4 * i + 3]) << 24;
        uint32_t a = h_[0], b = h_[1], c = h_[2], d = h_[3];
        // Round 1: F(x, y, z) = xy v not(x) z
        static const int s1[4] = {3, 7, 11, 19};
        for (int i = 0; i < 16; ++i) {
            uint32_t t = a + ((b & c) | (~b & d)) + x[i];
            a = d, d = c, c = b, b = rotl(t, s1[i % 4]);
        }
        // Round 2: G(x, y, z) = xy v xz v yz, plus 5A827999, words in columns
        static const int s2[4] = {3, 5, 9, 13};
        for (int i = 0; i < 16; ++i) {
            uint32_t t = a + ((b & c) | (b & d) | (c & d)) + x[(i % 4) * 4 + i / 4] + 0x5a827999u;
            a = d, d = c, c = b, b = rotl(t, s2[i % 4]);
        }
        // Round 3: H(x, y, z) = x xor y xor z, plus 6ED9EBA1, words in bit-reversed order
        static const int s3[4] = {3, 9, 11, 15};
        static const int k3[16] = {0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15};
        for (int i = 0; i < 16; ++i) {
            uint32_t t = a + (b ^ c ^ d) + x[k3[i]] + 0x6ed9eba1u;
            a = d, d = c, c = b, b = rotl(t, s3[i % 4]);
        }
        h_[0] += a, h_[1] += b, h_[2] += c, h_[3] += d;
    }

    uint32_t h_[4] = {0x67452301u, 0xefcdab89u, 0x98badcfeu, 0x10325476u};
    uint64_t count_ = 0;
    uint8_t buf_[kBlock]{};
};

} // namespace bineye::hash
