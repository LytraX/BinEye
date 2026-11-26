// DES's and 3DES's keys (task 146): the 24-byte key OpenSSL's DES-EDE3 takes for each variant, and
// what's weak about a key. DES's weak and semi-weak keys (FIPS 74 section 3.6, SP 800-67 section
// 3.3.2) are accepted, as the standard does; the ops note them in the status, never refuse them.
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace bineye::cipher {

// Why a key is weak: what the DES ops' weakKey output says
enum class DesWeakness : int {
    none = 0,
    weak = 1,      // a weak DES key: encrypting twice gives the plaintext back
    semiWeak = 2,  // a semi-weak one: its pair decrypts what it encrypts
    singleDes = 3, // a 3DES key whose parts cancel to single DES (K1 = K2, or K2 = K3)
};

// One 8-byte DES key's: the 4 weak and 12 semi-weak keys, their parity bits (each byte's lowest)
// not counted
inline DesWeakness desKeyWeakness(const uint8_t* k) {
    static const uint8_t weak[4][8] = {
        {0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01},
        {0xfe, 0xfe, 0xfe, 0xfe, 0xfe, 0xfe, 0xfe, 0xfe},
        {0xe0, 0xe0, 0xe0, 0xe0, 0xf1, 0xf1, 0xf1, 0xf1},
        {0x1f, 0x1f, 0x1f, 0x1f, 0x0e, 0x0e, 0x0e, 0x0e},
    };
    static const uint8_t semiWeak[12][8] = {
        {0x01, 0xfe, 0x01, 0xfe, 0x01, 0xfe, 0x01, 0xfe},
        {0xfe, 0x01, 0xfe, 0x01, 0xfe, 0x01, 0xfe, 0x01},
        {0x1f, 0xe0, 0x1f, 0xe0, 0x0e, 0xf1, 0x0e, 0xf1},
        {0xe0, 0x1f, 0xe0, 0x1f, 0xf1, 0x0e, 0xf1, 0x0e},
        {0x01, 0xe0, 0x01, 0xe0, 0x01, 0xf1, 0x01, 0xf1},
        {0xe0, 0x01, 0xe0, 0x01, 0xf1, 0x01, 0xf1, 0x01},
        {0x1f, 0xfe, 0x1f, 0xfe, 0x0e, 0xfe, 0x0e, 0xfe},
        {0xfe, 0x1f, 0xfe, 0x1f, 0xfe, 0x0e, 0xfe, 0x0e},
        {0x01, 0x1f, 0x01, 0x1f, 0x01, 0x0e, 0x01, 0x0e},
        {0x1f, 0x01, 0x1f, 0x01, 0x0e, 0x01, 0x0e, 0x01},
        {0xe0, 0xfe, 0xe0, 0xfe, 0xf1, 0xfe, 0xf1, 0xfe},
        {0xfe, 0xe0, 0xfe, 0xe0, 0xfe, 0xf1, 0xfe, 0xf1},
    };
    auto same = [k](const uint8_t* w) {
        for (int i = 0; i < 8; ++i)
            if ((k[i] & 0xfe) != (w[i] & 0xfe)) return false;
        return true;
    };
    for (const auto& w : weak)
        if (same(w)) return DesWeakness::weak;
    for (const auto& w : semiWeak)
        if (same(w)) return DesWeakness::semiWeak;
    return DesWeakness::none;
}

// Two 8-byte keys equal but for their parity bits
inline bool desKeysEqual(const uint8_t* a, const uint8_t* b) {
    for (int i = 0; i < 8; ++i)
        if ((a[i] ^ b[i]) & 0xfe) return false;
    return true;
}

// A key of 8 (DES), 16 (3DES with two keys) or 24 bytes (three keys): the first weakness found,
// a part's own first, then 3DES's parts that cancel
inline DesWeakness desWeakness(const uint8_t* key, size_t n) {
    for (size_t i = 0; i + 8 <= n; i += 8) {
        DesWeakness w = desKeyWeakness(key + i);
        if (w != DesWeakness::none) return w;
    }
    if (n >= 16 && desKeysEqual(key, key + 8)) return DesWeakness::singleDes;
    if (n == 24 && desKeysEqual(key + 8, key + 16)) return DesWeakness::singleDes;
    return DesWeakness::none;
}

// The 24 bytes K1 K2 K3 of OpenSSL's DES-EDE3 for a key of 8 (K K K: E, D, E with one key is single
// DES), 16 (K1 K2 K1: SP 800-67's keying option 2) or 24 bytes
inline void desEde3Key(const uint8_t* key, size_t n, uint8_t out[24]) {
    std::memcpy(out, key, 8);
    std::memcpy(out + 8, n >= 16 ? key + 8 : key, 8);
    std::memcpy(out + 16, n == 24 ? key + 16 : key, 8);
}

} // namespace bineye::cipher
