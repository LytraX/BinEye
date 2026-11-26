// Blowfish (Schneier, 1993), written here (task 146): OpenSSL 3 keeps it in its legacy provider
// (ENGINE.md, "The legacy algorithms"). A 64-bit block, its halves big-endian as Eric Young's
// published vectors and OpenSSL's BF_* read them, and a key of 1 to 72 bytes, as the ops take
// (OpenSSL's range, task 146 fix 1): the key is fed cyclically into the P-array's 18 words, so past
// 72 bytes nothing more would be used. Checked against Eric Young's set and the system's openssl.
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace bineye::cipher {

class Blowfish {
public:
    static constexpr size_t kBlock = 8;

    Blowfish() = default;
    Blowfish(const Blowfish&) = delete;
    Blowfish& operator=(const Blowfish&) = delete;
    ~Blowfish() { clear(); }

    void setKey(const uint8_t* key, size_t n) {
        static const uint32_t pi[18 + 4 * 256] = {
#include "cipher/blowfish_pi.inc"
        };
        std::memcpy(p_, pi, sizeof p_);
        std::memcpy(s_, pi + 18, sizeof s_);
        // The key's bytes, cycled, XORed into the P-array a big-endian word at a time
        size_t j = 0;
        for (int i = 0; i < 18; ++i) {
            uint32_t w = 0;
            for (int b = 0; b < 4; ++b) {
                w = w << 8 | key[j];
                j = j + 1 == n ? 0 : j + 1;
            }
            p_[i] ^= w;
        }
        // Then the P-array and the S-boxes replaced by the encryption of zeros, chained
        uint32_t l = 0, r = 0;
        for (int i = 0; i < 18; i += 2) {
            encrypt(l, r);
            p_[i] = l, p_[i + 1] = r;
        }
        for (int k = 0; k < 4; ++k)
            for (int i = 0; i < 256; i += 2) {
                encrypt(l, r);
                s_[k][i] = l, s_[k][i + 1] = r;
            }
    }

    void encryptBlock(const uint8_t* in, uint8_t* out) const {
        uint32_t l = load(in), r = load(in + 4);
        encrypt(l, r);
        store(out, l), store(out + 4, r);
    }
    void decryptBlock(const uint8_t* in, uint8_t* out) const {
        uint32_t l = load(in), r = load(in + 4);
        decrypt(l, r);
        store(out, l), store(out + 4, r);
    }

    void clear() {
        volatile uint8_t* p = reinterpret_cast<volatile uint8_t*>(this);
        for (size_t i = 0; i < sizeof *this; ++i) p[i] = 0;
    }

private:
    static uint32_t load(const uint8_t* p) {
        return uint32_t(p[0]) << 24 | uint32_t(p[1]) << 16 | uint32_t(p[2]) << 8 | p[3];
    }
    static void store(uint8_t* p, uint32_t v) {
        p[0] = uint8_t(v >> 24), p[1] = uint8_t(v >> 16), p[2] = uint8_t(v >> 8), p[3] = uint8_t(v);
    }
    uint32_t f(uint32_t x) const {
        return ((s_[0][x >> 24] + s_[1][(x >> 16) & 0xff]) ^ s_[2][(x >> 8) & 0xff]) +
               s_[3][x & 0xff];
    }
    void encrypt(uint32_t& l, uint32_t& r) const {
        uint32_t a = l, b = r;
        for (int i = 0; i < 16; i += 2) {
            a ^= p_[i];
            b ^= f(a);
            b ^= p_[i + 1];
            a ^= f(b);
        }
        l = b ^ p_[17];
        r = a ^ p_[16];
    }
    void decrypt(uint32_t& l, uint32_t& r) const {
        uint32_t a = l, b = r;
        for (int i = 17; i > 1; i -= 2) {
            a ^= p_[i];
            b ^= f(a);
            b ^= p_[i - 1];
            a ^= f(b);
        }
        l = b ^ p_[0];
        r = a ^ p_[1];
    }

    uint32_t p_[18]{};
    uint32_t s_[4][256]{};
};

} // namespace bineye::cipher
