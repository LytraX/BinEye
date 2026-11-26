// Whirlpool (ISO/IEC 10118-3:2004, the final version of Barreto and Rijmen's design, 2003), written
// here (task 146): OpenSSL 3 keeps it in its legacy provider (ENGINE.md, "The legacy algorithms").
// Its eight tables are built once, at the first use, from the design's three 4-bit mini-boxes and
// the circulant matrix cir(1, 1, 4, 1, 8, 5, 2, 9) over GF(2^8) mod x^8 + x^4 + x^3 + x^2 + 1, so
// the web worker carries none of their 16 KB. Streaming: update in pieces of any size, final once.
// Checked against ISO/IEC 10118-3's examples, the NESSIE set and the system's openssl.
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace bineye::hash {

class Whirlpool {
public:
    static constexpr size_t kSize = 64;
    static constexpr size_t kBlock = 64;

    Whirlpool() { tables(); }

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

    // The digest into `out` (64 bytes); the object is spent. The length is a 256-bit count of
    // bits: 64 here (2^64 bits is more than any input)
    void final(uint8_t* out) {
        uint64_t bits = count_ * 8;
        static const uint8_t pad[kBlock] = {0x80};
        size_t have = static_cast<size_t>(count_ % kBlock);
        update(pad, have < 32 ? 32 - have : 96 - have);
        uint8_t len[32] = {};
        for (int i = 0; i < 8; ++i) len[31 - i] = static_cast<uint8_t>(bits >> (8 * i));
        update(len, 32);
        for (int i = 0; i < 8; ++i)
            for (int j = 0; j < 8; ++j)
                out[8 * i + j] = static_cast<uint8_t>(h_[i] >> (56 - 8 * j));
    }

private:
    struct Tables {
        // Column t's table: S[x] times the matrix's first row, rotated right by t bytes
        uint64_t c[8][256];
        uint64_t rc[11]; // the round constants, rc[1..10]
    };

    static const Tables& tables() {
        static const Tables t = make();
        return t;
    }

    static Tables make() {
        static const uint8_t e[16] = {1, 11, 9, 12, 13, 6, 15, 3, 14, 8, 7, 4, 10, 2, 5, 0};
        static const uint8_t r[16] = {7, 12, 11, 13, 14, 4, 9, 15, 6, 3, 8, 10, 2, 5, 1, 0};
        uint8_t ei[16];
        for (int i = 0; i < 16; ++i) ei[e[i]] = static_cast<uint8_t>(i);
        auto mul = [](unsigned a, unsigned b) {
            unsigned p = 0;
            for (; b; b >>= 1) {
                if (b & 1) p ^= a;
                a <<= 1;
                if (a & 0x100) a ^= 0x11d;
            }
            return static_cast<uint64_t>(p);
        };
        Tables t{};
        uint8_t s[256];
        for (int u = 0; u < 256; ++u) {
            unsigned h = e[u >> 4], l = ei[u & 15], x = r[h ^ l];
            s[u] = static_cast<uint8_t>(e[h ^ x] << 4 | ei[l ^ x]);
        }
        static const uint8_t row[8] = {1, 1, 4, 1, 8, 5, 2, 9};
        for (int u = 0; u < 256; ++u) {
            uint64_t v = 0;
            for (int j = 0; j < 8; ++j) v = v << 8 | mul(s[u], row[j]);
            for (int k = 0; k < 8; ++k) t.c[k][u] = k ? (v >> (8 * k)) | (v << (64 - 8 * k)) : v;
        }
        for (int k = 1; k <= 10; ++k) {
            uint64_t v = 0;
            for (int j = 0; j < 8; ++j) v = v << 8 | s[8 * (k - 1) + j];
            t.rc[k] = v;
        }
        return t;
    }

    // One round's ρ: γ (the S-box), π (each column k rotated down by k) and θ (the matrix), as the
    // tables' lookups: row i takes byte t of row (i - t) mod 8, with column t's table
    static void rho(const uint64_t* in, uint64_t* out, const uint64_t (*c)[256]) {
        for (int i = 0; i < 8; ++i) {
            out[i] = c[0][in[i] >> 56] ^ c[1][(in[(i + 7) & 7] >> 48) & 0xff] ^
                     c[2][(in[(i + 6) & 7] >> 40) & 0xff] ^ c[3][(in[(i + 5) & 7] >> 32) & 0xff] ^
                     c[4][(in[(i + 4) & 7] >> 24) & 0xff] ^ c[5][(in[(i + 3) & 7] >> 16) & 0xff] ^
                     c[6][(in[(i + 2) & 7] >> 8) & 0xff] ^ c[7][in[(i + 1) & 7] & 0xff];
        }
    }

    void block(const uint8_t* p) {
        const Tables& t = tables();
        uint64_t m[8], k[8], st[8], l[8];
        for (int i = 0; i < 8; ++i) {
            uint64_t v = 0;
            for (int j = 0; j < 8; ++j) v = v << 8 | p[8 * i + j];
            m[i] = v;
            k[i] = h_[i];
            st[i] = v ^ k[i];
        }
        for (int round = 1; round <= 10; ++round) {
            rho(k, l, t.c);
            l[0] ^= t.rc[round];
            std::memcpy(k, l, sizeof k);
            rho(st, l, t.c);
            for (int i = 0; i < 8; ++i) st[i] = l[i] ^ k[i];
        }
        for (int i = 0; i < 8; ++i) h_[i] ^= st[i] ^ m[i];
    }

    uint64_t h_[8] = {};
    uint64_t count_ = 0;
    uint8_t buf_[kBlock]{};
};

} // namespace bineye::hash
