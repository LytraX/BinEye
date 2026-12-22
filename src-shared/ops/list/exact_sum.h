#pragma once
// Exact sums of numbers and of their squares in fixed point, and the mean, the variance and the
// standard deviation rounded once from them, to nearest, ties to even (ENGINE.md, "The reducers").
//
// Every number value is a whole multiple of 2^-1074 below 2^1024, so its value in that unit has at
// most 2098 bits and its square, in units of 2^-2148, 4196. 2^24 items (list::kMaxItems) add 24.
#include "core/numeric.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <vector>

namespace bineye::bitsmixer::fold {
using namespace bineye::numeric;

// Magnitudes: 32-bit limbs, little-endian
using Limbs = std::vector<uint32_t>;

inline unsigned bitLength(const Limbs& m) {
    for (size_t i = m.size(); i-- > 0;)
        if (m[i]) {
            unsigned b = 32;
            while (!(m[i] >> (b - 1))) --b;
            return static_cast<unsigned>(i) * 32 + b;
        }
    return 0;
}

inline bool bitAt(const Limbs& m, unsigned i) {
    return ((m[i / 32] >> (i % 32)) & 1u) != 0;
}

inline bool anyBelow(const Limbs& m, unsigned bits) {
    for (unsigned i = 0; i < bits / 32; ++i)
        if (m[i]) return true;
    return bits % 32 && (m[bits / 32] & ((1u << (bits % 32)) - 1)) != 0;
}

// m divided by d (below 2^32) in place; the remainder
inline uint64_t divideBy(Limbs& m, uint64_t d) {
    uint64_t rem = 0;
    for (size_t i = m.size(); i-- > 0;) {
        uint64_t cur = (rem << 32) | m[i];
        m[i] = static_cast<uint32_t>(cur / d);
        rem = cur % d;
    }
    return rem;
}

// The square of `n` limbs into `out` (2n limbs)
inline void squareInto(const uint32_t* a, size_t n, uint32_t* out) {
    std::fill(out, out + 2 * n, 0u);
    for (size_t i = 0; i < n; ++i) {
        uint64_t carry = 0;
        if (!a[i]) continue;
        for (size_t j = 0; j < n; ++j) {
            uint64_t x = uint64_t{a[i]} * a[j] + out[i + j] + carry;
            out[i + j] = static_cast<uint32_t>(x);
            carry = x >> 32;
        }
        out[i + n] = static_cast<uint32_t>(carry);
    }
}

// (m + a fraction, above 0 when `sticky`) * 2^exp, rounded once to binary64. With a fraction, m
// has more bits than a double keeps, so the fraction only ever breaks a tie
inline double roundOnce(const Limbs& m, int exp, bool sticky) {
    unsigned len = bitLength(m);
    // The result's last bit: 53 bits kept, or down to the smallest subnormal
    int last = std::max(static_cast<int>(len) - 53 + exp, -1074);
    int drop = last - exp;
    uint64_t top = 0;
    for (unsigned i = len; i-- > 0 && static_cast<int>(i) >= drop;)
        top = (top << 1) | (bitAt(m, i) ? 1 : 0);
    if (drop <= 0) return std::ldexp(static_cast<double>(top), exp);
    auto cut = static_cast<unsigned>(drop);
    if (cut <= len && bitAt(m, cut - 1) && (sticky || (top & 1) || anyBelow(m, cut - 1))) ++top;
    return std::ldexp(static_cast<double>(top), last);
}

// A signed fixed-point sum: two's complement in 32-bit limbs, the unit 2^-1074
class ExactSum {
public:
    static constexpr unsigned kLimbs = 72; // 2304 bits: 2^1024 * 2^1074 * 2^24 and a sign

    void addInteger(const wide::Int& v) {
        // v * 2^1074, sign-extended: the wide integer's limbs from limb 33, shifted by 18
        add(v.w.data(), wide::kLimbs, wide::isNegative(v), 1074);
    }

    void addFloat(double d) {
        uint64_t bits = bitsOf(d);
        int e = static_cast<int>((bits >> 52) & 0x7FF);
        uint64_t m = bits & ((uint64_t{1} << 52) - 1);
        if (e) m |= uint64_t{1} << 52;
        if (!m) return; // ±0 adds nothing (the exact mean of zeros is +0)
        unsigned shift = static_cast<unsigned>((e ? e : 1) - 1); // |d| * 2^1074 = m << shift
        bool neg = (bits >> 63) != 0;
        if (neg) m = ~m + 1;
        uint32_t limbs[2] = {static_cast<uint32_t>(m), static_cast<uint32_t>(m >> 32)};
        add(limbs, 2, neg, shift);
    }

    bool negative() const { return (w_[kLimbs - 1] >> 31) != 0; }

    Limbs magnitude() const {
        Limbs m(w_.begin(), w_.end());
        if (negative()) {
            uint64_t carry = 1;
            for (auto& l : m) {
                uint64_t x = uint64_t{static_cast<uint32_t>(~l)} + carry;
                l = static_cast<uint32_t>(x);
                carry = x >> 32;
            }
        }
        return m;
    }

    // The sum divided by `count`, rounded once to binary64
    double mean(uint64_t count) const {
        // Two limbs under the unit: the quotient then has the bits roundOnce asks for
        Limbs m = magnitude();
        m.insert(m.begin(), 2, 0u);
        bool sticky = divideBy(m, count) != 0;
        double r = roundOnce(m, -1074 - 64, sticky);
        return negative() ? -r : r;
    }

private:
    // Adds `src` (n limbs, two's complement, sign `neg` beyond them) shifted left by `shift` bits
    void add(const uint32_t* src, unsigned n, bool neg, unsigned shift) {
        unsigned limb = shift / 32, bits = shift % 32;
        uint32_t fill = neg ? 0xFFFFFFFFu : 0;
        // The low limbs below the shift are zeros, so the sign fill starts there too
        uint64_t carry = 0;
        for (unsigned i = limb; i < kLimbs; ++i) {
            unsigned k = i - limb;
            uint32_t lo = k < n ? src[k] : fill;
            uint32_t prev = k == 0 ? 0 : (k - 1 < n ? src[k - 1] : fill);
            uint32_t v = bits ? (lo << bits) | (prev >> (32 - bits)) : lo;
            uint64_t x = uint64_t{w_[i]} + v + carry;
            w_[i] = static_cast<uint32_t>(x);
            carry = x >> 32;
        }
    }

    std::array<uint32_t, kLimbs> w_{};
};

// The sum of the squares, the unit 2^-2148
class ExactSquares {
public:
    static constexpr unsigned kLimbs = 133; // 4256 bits: 4196 + 24, and room for a carry

    void addInteger(const wide::Int& v) {
        wide::Int m = wide::absolute(v);
        unsigned n = wide::kLimbs;
        while (n && !m.w[n - 1]) --n;
        addSquare(m.w.data(), n, 2 * 1074);
    }

    void addFloat(double d) {
        uint64_t bits = bitsOf(d);
        int e = static_cast<int>((bits >> 52) & 0x7FF);
        uint64_t m = bits & ((uint64_t{1} << 52) - 1);
        if (e) m |= uint64_t{1} << 52;
        uint32_t limbs[2] = {static_cast<uint32_t>(m), static_cast<uint32_t>(m >> 32)};
        addSquare(limbs, 2, 2 * static_cast<unsigned>((e ? e : 1) - 1));
    }

    const std::array<uint32_t, kLimbs>& limbs() const { return w_; }

private:
    void addSquare(const uint32_t* a, unsigned n, unsigned shift) {
        uint32_t square[2 * wide::kLimbs];
        squareInto(a, n, square);
        unsigned limb = shift / 32, bits = shift % 32;
        uint64_t carry = 0;
        for (unsigned k = 0; limb + k < kLimbs && (k <= 2 * n || carry); ++k) {
            uint32_t lo = k < 2 * n ? square[k] : 0;
            uint32_t prev = k && k - 1 < 2 * n ? square[k - 1] : 0;
            uint32_t v = bits ? (lo << bits) | (prev >> (32 - bits)) : lo;
            uint64_t x = uint64_t{w_[limb + k]} + v + carry;
            w_[limb + k] = static_cast<uint32_t>(x);
            carry = x >> 32;
        }
    }

    std::array<uint32_t, kLimbs> w_{};
};

// The variance, (n·Σx² - (Σx)²) / (n·d), or its square root, each rounded once from the exact
// value; `d` is n for a population and n - 1 for a sample
inline double deviation(const ExactSum& sum, const ExactSquares& squares, uint64_t n, uint64_t d,
                        bool root) {
    // Eight limbs under the unit: the quotient, whatever n and d are, then has over 200 bits
    constexpr size_t kUnder = 8;
    Limbs s = sum.magnitude();
    Limbs square(2 * s.size());
    squareInto(s.data(), s.size(), square.data());
    Limbs v(kUnder + square.size(), 0u);
    uint64_t carry = 0;
    int64_t borrow = 0;
    for (size_t i = 0; i < square.size(); ++i) {
        uint64_t x = carry;
        if (i < ExactSquares::kLimbs) x += uint64_t{squares.limbs()[i]} * n;
        carry = x >> 32;
        int64_t y = static_cast<int64_t>(x & 0xFFFFFFFFu) - square[i] + borrow;
        v[kUnder + i] = static_cast<uint32_t>(y);
        borrow = y < 0 ? -1 : 0;
    }
    int exp = -2 * 1074 - 32 * static_cast<int>(kUnder);
    bool sticky = divideBy(v, n) != 0;
    sticky = (divideBy(v, d) != 0) || sticky;
    unsigned len = bitLength(v);
    if (!root || !len) return roundOnce(v, exp, sticky);

    // The root of the top 125 or 126 bits, 63 bits long; what's left below is above 0 or not.
    // An even number of bits is dropped, so the exponent halves
    unsigned drop = len > 126 ? len - 126 : 0;
    drop += drop & 1;
    sticky = sticky || anyBelow(v, drop);
    wide::Int top;
    for (unsigned i = drop; i < len; ++i)
        if (bitAt(v, i)) top.w[(i - drop) / 32] |= 1u << ((i - drop) % 32);
    uint64_t r = 0;
    for (unsigned b = 63; b-- > 0;) {
        wide::Int t = wide::fromU64(r | (uint64_t{1} << b));
        if (wide::compare(wide::mul(t, t), top) <= 0) r |= uint64_t{1} << b;
    }
    wide::Int whole = wide::fromU64(r);
    sticky = sticky || wide::compare(wide::mul(whole, whole), top) != 0;
    return roundOnce({static_cast<uint32_t>(r), static_cast<uint32_t>(r >> 32)},
                     (exp + static_cast<int>(drop)) / 2, sticky);
}

} // namespace bineye::bitsmixer::fold
