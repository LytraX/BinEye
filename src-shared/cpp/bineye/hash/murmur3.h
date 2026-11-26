// MurmurHash3 (task 149), written here from Austin Appleby's reference (MurmurHash3.cpp in
// SMHasher, public domain): x86_32, x86_128 and x64_128. Streaming: the reference hashes a whole
// buffer, its blocks, then the tail and the length; here update() takes pieces of any size, keeps
// the part of a block a piece ends in (at most 15 bytes) for the next, and final() does the tail
// and the length. So nothing but that remainder is ever held.
//
// - Words are read little-endian, as the reference does on the machines it targets, so the result
//   is the same on every machine.
// - The length the finalization mixes in is the reference's `len`: an int there, so it says nothing
//   past 2^31 - 1 bytes. Here the x86 variants mix in the length modulo 2^32 (their state words are
//   32 bits) and x64_128 the whole 64-bit length, as Python's mmh3 does.
// - The output is what the reference writes to its `out` buffer: the state words little-endian (4,
//   16 or 16 bytes).
// Checked by SMHasher's verification values (fast_hash_tests.cpp) and fast-hash-oracle.py.
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace bineye::hash {

class Murmur3 {
public:
    enum class Variant : uint8_t { X86_32, X86_128, X64_128 };

    explicit Murmur3(Variant v, uint32_t seed) : v_(v) {
        h32_[0] = h32_[1] = h32_[2] = h32_[3] = seed;
        h64_[0] = h64_[1] = seed;
    }

    static size_t sizeOf(Variant v) { return v == Variant::X86_32 ? 4 : 16; }
    size_t size() const { return sizeOf(v_); }

    void update(const uint8_t* p, size_t n) {
        const size_t block = blockSize();
        count_ += n;
        if (have_) {
            size_t take = n < block - have_ ? n : block - have_;
            std::memcpy(buf_ + have_, p, take);
            have_ += take;
            p += take;
            n -= take;
            if (have_ < block) return;
            blockOf(buf_);
            have_ = 0;
        }
        for (; n >= block; p += block, n -= block) blockOf(p);
        if (n) {
            std::memcpy(buf_, p, n);
            have_ = n;
        }
    }

    // The digest into `out` (size() bytes); the object is spent
    void final(uint8_t* out) {
        switch (v_) {
        case Variant::X86_32:
            final32(out);
            break;
        case Variant::X86_128:
            final86x128(out);
            break;
        case Variant::X64_128:
            final64x128(out);
            break;
        }
    }

private:
    static uint32_t rotl32(uint32_t x, int r) { return (x << r) | (x >> (32 - r)); }
    static uint64_t rotl64(uint64_t x, int r) { return (x << r) | (x >> (64 - r)); }
    static uint32_t le32(const uint8_t* p) {
        return uint32_t(p[0]) | uint32_t(p[1]) << 8 | uint32_t(p[2]) << 16 | uint32_t(p[3]) << 24;
    }
    static uint64_t le64(const uint8_t* p) {
        return uint64_t(le32(p)) | uint64_t(le32(p + 4)) << 32;
    }
    static void put32(uint8_t* out, uint32_t v) {
        for (int i = 0; i < 4; ++i) out[i] = static_cast<uint8_t>(v >> (8 * i));
    }
    static void put64(uint8_t* out, uint64_t v) {
        for (int i = 0; i < 8; ++i) out[i] = static_cast<uint8_t>(v >> (8 * i));
    }
    static uint32_t fmix32(uint32_t h) {
        h ^= h >> 16;
        h *= 0x85ebca6bu;
        h ^= h >> 13;
        h *= 0xc2b2ae35u;
        h ^= h >> 16;
        return h;
    }
    static uint64_t fmix64(uint64_t k) {
        k ^= k >> 33;
        k *= 0xff51afd7ed558ccdull;
        k ^= k >> 33;
        k *= 0xc4ceb9fe1a85ec53ull;
        k ^= k >> 33;
        return k;
    }

    static constexpr uint32_t c1_32 = 0xcc9e2d51u, c2_32 = 0x1b873593u;
    static constexpr uint32_t c1_128 = 0x239b961bu, c2_128 = 0xab0e9789u, c3_128 = 0x38b34ae5u,
                              c4_128 = 0xa1e38b93u;
    static constexpr uint64_t c1_64 = 0x87c37b91114253d5ull, c2_64 = 0x4cf5ad432745937full;

    size_t blockSize() const { return v_ == Variant::X86_32 ? 4 : 16; }

    void blockOf(const uint8_t* p) {
        switch (v_) {
        case Variant::X86_32: {
            uint32_t k1 = le32(p);
            k1 *= c1_32;
            k1 = rotl32(k1, 15);
            k1 *= c2_32;
            uint32_t& h1 = h32_[0];
            h1 ^= k1;
            h1 = rotl32(h1, 13);
            h1 = h1 * 5 + 0xe6546b64u;
            break;
        }
        case Variant::X86_128: {
            uint32_t k1 = le32(p), k2 = le32(p + 4), k3 = le32(p + 8), k4 = le32(p + 12);
            uint32_t &h1 = h32_[0], &h2 = h32_[1], &h3 = h32_[2], &h4 = h32_[3];
            k1 *= c1_128;
            k1 = rotl32(k1, 15);
            k1 *= c2_128;
            h1 ^= k1;
            h1 = rotl32(h1, 19);
            h1 += h2;
            h1 = h1 * 5 + 0x561ccd1bu;
            k2 *= c2_128;
            k2 = rotl32(k2, 16);
            k2 *= c3_128;
            h2 ^= k2;
            h2 = rotl32(h2, 17);
            h2 += h3;
            h2 = h2 * 5 + 0x0bcaa747u;
            k3 *= c3_128;
            k3 = rotl32(k3, 17);
            k3 *= c4_128;
            h3 ^= k3;
            h3 = rotl32(h3, 15);
            h3 += h4;
            h3 = h3 * 5 + 0x96cd1c35u;
            k4 *= c4_128;
            k4 = rotl32(k4, 18);
            k4 *= c1_128;
            h4 ^= k4;
            h4 = rotl32(h4, 13);
            h4 += h1;
            h4 = h4 * 5 + 0x32ac3b17u;
            break;
        }
        case Variant::X64_128: {
            uint64_t k1 = le64(p), k2 = le64(p + 8);
            uint64_t &h1 = h64_[0], &h2 = h64_[1];
            k1 *= c1_64;
            k1 = rotl64(k1, 31);
            k1 *= c2_64;
            h1 ^= k1;
            h1 = rotl64(h1, 27);
            h1 += h2;
            h1 = h1 * 5 + 0x52dce729u;
            k2 *= c2_64;
            k2 = rotl64(k2, 33);
            k2 *= c1_64;
            h2 ^= k2;
            h2 = rotl64(h2, 31);
            h2 += h1;
            h2 = h2 * 5 + 0x38495ab5u;
            break;
        }
        }
    }

    void final32(uint8_t* out) {
        uint32_t& h1 = h32_[0];
        const uint8_t* tail = buf_;
        uint32_t k1 = 0;
        switch (have_ & 3) {
        case 3:
            k1 ^= uint32_t(tail[2]) << 16;
            [[fallthrough]];
        case 2:
            k1 ^= uint32_t(tail[1]) << 8;
            [[fallthrough]];
        case 1:
            k1 ^= tail[0];
            k1 *= c1_32;
            k1 = rotl32(k1, 15);
            k1 *= c2_32;
            h1 ^= k1;
        }
        h1 ^= static_cast<uint32_t>(count_);
        h1 = fmix32(h1);
        put32(out, h1);
    }

    void final86x128(uint8_t* out) {
        uint32_t &h1 = h32_[0], &h2 = h32_[1], &h3 = h32_[2], &h4 = h32_[3];
        const uint8_t* tail = buf_;
        uint32_t k1 = 0, k2 = 0, k3 = 0, k4 = 0;
        switch (have_ & 15) {
        case 15:
            k4 ^= uint32_t(tail[14]) << 16;
            [[fallthrough]];
        case 14:
            k4 ^= uint32_t(tail[13]) << 8;
            [[fallthrough]];
        case 13:
            k4 ^= uint32_t(tail[12]);
            k4 *= c4_128;
            k4 = rotl32(k4, 18);
            k4 *= c1_128;
            h4 ^= k4;
            [[fallthrough]];
        case 12:
            k3 ^= uint32_t(tail[11]) << 24;
            [[fallthrough]];
        case 11:
            k3 ^= uint32_t(tail[10]) << 16;
            [[fallthrough]];
        case 10:
            k3 ^= uint32_t(tail[9]) << 8;
            [[fallthrough]];
        case 9:
            k3 ^= uint32_t(tail[8]);
            k3 *= c3_128;
            k3 = rotl32(k3, 17);
            k3 *= c4_128;
            h3 ^= k3;
            [[fallthrough]];
        case 8:
            k2 ^= uint32_t(tail[7]) << 24;
            [[fallthrough]];
        case 7:
            k2 ^= uint32_t(tail[6]) << 16;
            [[fallthrough]];
        case 6:
            k2 ^= uint32_t(tail[5]) << 8;
            [[fallthrough]];
        case 5:
            k2 ^= uint32_t(tail[4]);
            k2 *= c2_128;
            k2 = rotl32(k2, 16);
            k2 *= c3_128;
            h2 ^= k2;
            [[fallthrough]];
        case 4:
            k1 ^= uint32_t(tail[3]) << 24;
            [[fallthrough]];
        case 3:
            k1 ^= uint32_t(tail[2]) << 16;
            [[fallthrough]];
        case 2:
            k1 ^= uint32_t(tail[1]) << 8;
            [[fallthrough]];
        case 1:
            k1 ^= uint32_t(tail[0]);
            k1 *= c1_128;
            k1 = rotl32(k1, 15);
            k1 *= c2_128;
            h1 ^= k1;
        }
        const uint32_t len = static_cast<uint32_t>(count_);
        h1 ^= len;
        h2 ^= len;
        h3 ^= len;
        h4 ^= len;
        h1 += h2;
        h1 += h3;
        h1 += h4;
        h2 += h1;
        h3 += h1;
        h4 += h1;
        h1 = fmix32(h1);
        h2 = fmix32(h2);
        h3 = fmix32(h3);
        h4 = fmix32(h4);
        h1 += h2;
        h1 += h3;
        h1 += h4;
        h2 += h1;
        h3 += h1;
        h4 += h1;
        put32(out, h1);
        put32(out + 4, h2);
        put32(out + 8, h3);
        put32(out + 12, h4);
    }

    void final64x128(uint8_t* out) {
        uint64_t &h1 = h64_[0], &h2 = h64_[1];
        const uint8_t* tail = buf_;
        uint64_t k1 = 0, k2 = 0;
        switch (have_ & 15) {
        case 15:
            k2 ^= uint64_t(tail[14]) << 48;
            [[fallthrough]];
        case 14:
            k2 ^= uint64_t(tail[13]) << 40;
            [[fallthrough]];
        case 13:
            k2 ^= uint64_t(tail[12]) << 32;
            [[fallthrough]];
        case 12:
            k2 ^= uint64_t(tail[11]) << 24;
            [[fallthrough]];
        case 11:
            k2 ^= uint64_t(tail[10]) << 16;
            [[fallthrough]];
        case 10:
            k2 ^= uint64_t(tail[9]) << 8;
            [[fallthrough]];
        case 9:
            k2 ^= uint64_t(tail[8]);
            k2 *= c2_64;
            k2 = rotl64(k2, 33);
            k2 *= c1_64;
            h2 ^= k2;
            [[fallthrough]];
        case 8:
            k1 ^= uint64_t(tail[7]) << 56;
            [[fallthrough]];
        case 7:
            k1 ^= uint64_t(tail[6]) << 48;
            [[fallthrough]];
        case 6:
            k1 ^= uint64_t(tail[5]) << 40;
            [[fallthrough]];
        case 5:
            k1 ^= uint64_t(tail[4]) << 32;
            [[fallthrough]];
        case 4:
            k1 ^= uint64_t(tail[3]) << 24;
            [[fallthrough]];
        case 3:
            k1 ^= uint64_t(tail[2]) << 16;
            [[fallthrough]];
        case 2:
            k1 ^= uint64_t(tail[1]) << 8;
            [[fallthrough]];
        case 1:
            k1 ^= uint64_t(tail[0]);
            k1 *= c1_64;
            k1 = rotl64(k1, 31);
            k1 *= c2_64;
            h1 ^= k1;
        }
        h1 ^= count_;
        h2 ^= count_;
        h1 += h2;
        h2 += h1;
        h1 = fmix64(h1);
        h2 = fmix64(h2);
        h1 += h2;
        h2 += h1;
        put64(out, h1);
        put64(out + 8, h2);
    }

    Variant v_;
    uint32_t h32_[4];
    uint64_t h64_[2];
    uint64_t count_ = 0;
    uint8_t buf_[16]{};
    size_t have_ = 0;
};

} // namespace bineye::hash
