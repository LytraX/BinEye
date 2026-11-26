// FNV-1 and FNV-1a (task 149), written here from Fowler, Noll and Vo's description (Noll's FNV page
// and the IETF's draft-eastlake-fnv): 32 and 64 bits. One byte at a time, so streaming is the state
// alone. The digest is the hash's bytes big-endian, as the authors write their test values.
#pragma once

#include <cstddef>
#include <cstdint>

namespace bineye::hash {

class Fnv {
public:
    enum class Variant : uint8_t { Fnv1_32, Fnv1a_32, Fnv1_64, Fnv1a_64 };

    static constexpr uint32_t kOffset32 = 0x811C9DC5u;
    static constexpr uint32_t kPrime32 = 0x01000193u;
    static constexpr uint64_t kOffset64 = 0xCBF29CE484222325ull;
    static constexpr uint64_t kPrime64 = 0x00000100000001B3ull;

    explicit Fnv(Variant v) : v_(v) {}

    static size_t sizeOf(Variant v) {
        return v == Variant::Fnv1_32 || v == Variant::Fnv1a_32 ? 4 : 8;
    }
    size_t size() const { return sizeOf(v_); }

    void update(const uint8_t* p, size_t n) {
        switch (v_) {
        case Variant::Fnv1_32:
            for (size_t i = 0; i < n; ++i) h32_ = (h32_ * kPrime32) ^ p[i];
            break;
        case Variant::Fnv1a_32:
            for (size_t i = 0; i < n; ++i) h32_ = (h32_ ^ p[i]) * kPrime32;
            break;
        case Variant::Fnv1_64:
            for (size_t i = 0; i < n; ++i) h64_ = (h64_ * kPrime64) ^ p[i];
            break;
        case Variant::Fnv1a_64:
            for (size_t i = 0; i < n; ++i) h64_ = (h64_ ^ p[i]) * kPrime64;
            break;
        }
    }

    // The digest into `out` (size() bytes, big-endian)
    void final(uint8_t* out) const {
        size_t n = size();
        uint64_t v = n == 4 ? h32_ : h64_;
        for (size_t i = 0; i < n; ++i) out[i] = static_cast<uint8_t>(v >> (8 * (n - 1 - i)));
    }

private:
    Variant v_;
    uint32_t h32_ = kOffset32;
    uint64_t h64_ = kOffset64;
};

} // namespace bineye::hash
