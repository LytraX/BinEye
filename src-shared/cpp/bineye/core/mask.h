#pragma once
// Masking (bitsmixer-sources.md 8): bytes XORed with a keystream, so an antivirus doesn't take a
// spill file or an embedded entry for the sample it holds. It isn't encryption, and nothing here
// claims it is: the seed of an embedded entry sits in the manifest next to it.
//
// The keystream, "splitmix64-xor-v1" (docs/en/architecture/bitsmixer/DOCUMENT.md, "Masking"): a
// 128-bit seed (s0, s1); the 8 bytes at offset 8*i are, little-endian,
//   mix(s0 + (i + 1) * 0x9E3779B97F4A7C15) ^ s1
// where mix is splitmix64's finaliser. A byte's key depends only on its offset, so any window of
// a masked entry is unmasked alone (random access), and the same call masks and unmasks.
#include <cstddef>
#include <cstdint>
#include <string>

namespace bineye {

struct MaskKey {
    uint64_t s0 = 0, s1 = 0;
    bool operator==(const MaskKey& o) const { return s0 == o.s0 && s1 == o.s1; }
};

inline uint64_t maskMix(uint64_t z) {
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
}

inline uint64_t maskWord(const MaskKey& k, uint64_t i) {
    return maskMix(k.s0 + (i + 1) * 0x9E3779B97F4A7C15ull) ^ k.s1;
}

// XORs p[0..n) with the keystream at `offset` (the position of p[0] in the masked whole)
inline void maskXor(const MaskKey& k, uint64_t offset, uint8_t* p, size_t n) {
    size_t done = 0;
    // The head, to an 8-byte boundary
    while (done < n && ((offset + done) & 7)) {
        uint64_t o = offset + done;
        p[done++] ^= static_cast<uint8_t>(maskWord(k, o >> 3) >> (8 * (o & 7)));
    }
    // Whole words, byte by byte from each (no alignment or endianness assumed for p)
    uint64_t i = (offset + done) >> 3;
    for (; done + 8 <= n; done += 8, ++i) {
        uint64_t w = maskWord(k, i);
        for (int b = 0; b < 8; ++b) p[done + b] ^= static_cast<uint8_t>(w >> (8 * b));
    }
    // The tail
    if (done < n) {
        uint64_t w = maskWord(k, i);
        for (int b = 0; done < n; ++b) p[done++] ^= static_cast<uint8_t>(w >> (8 * b));
    }
}

// The seed as written in a manifest: 32 lowercase hex digits, s0 then s1, each big-endian
std::string maskKeyHex(const MaskKey& k);
// false if `hex` isn't 32 hex digits
bool parseMaskKey(const std::string& hex, MaskKey& out);
// A fresh key from the OS's random source
MaskKey randomMaskKey();

} // namespace bineye
