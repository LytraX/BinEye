// Wide integers: wide.h says what's here.
#include "core/wide.h"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace bineye::wide {

namespace {

constexpr unsigned kWidths[] = {8, 16, 32, 64, 128, 256, 512, 1024};

Int magnitude(const Int& v) {
    return isNegative(v) ? negate(v) : v;
}

// Unsigned compare of two non-negative values
int compareMag(const Int& a, const Int& b) {
    for (unsigned i = kLimbs; i-- > 0;) {
        if (a.w[i] != b.w[i]) return a.w[i] < b.w[i] ? -1 : 1;
    }
    return 0;
}

// a -= b, both non-negative, a >= b
void subMag(Int& a, const Int& b) {
    uint64_t borrow = 0;
    for (unsigned i = 0; i < kLimbs; ++i) {
        uint64_t x = uint64_t{a.w[i]} - b.w[i] - borrow;
        a.w[i] = static_cast<uint32_t>(x);
        borrow = (x >> 63) & 1;
    }
}

} // namespace

Int fromU64(uint64_t v) {
    Int r;
    r.w[0] = static_cast<uint32_t>(v);
    r.w[1] = static_cast<uint32_t>(v >> 32);
    return r;
}

Int fromI64(int64_t v) {
    Int r = fromU64(static_cast<uint64_t>(v));
    if (v < 0)
        for (unsigned i = 2; i < kLimbs; ++i) r.w[i] = 0xFFFFFFFFu;
    return r;
}

Int fromPattern(const uint8_t* le, unsigned width, bool isSigned) {
    Int r;
    unsigned n = width / 8;
    for (unsigned i = 0; i < n; ++i) r.w[i / 4] |= uint32_t{le[i]} << (8 * (i % 4));
    if (isSigned && n && (le[n - 1] & 0x80)) {
        // Sign-extended past the width
        for (unsigned i = n; i < kBits / 8; ++i) r.w[i / 4] |= uint32_t{0xFF} << (8 * (i % 4));
    }
    return r;
}

void toPattern(const Int& v, unsigned width, uint8_t* le) {
    for (unsigned i = 0; i < width / 8; ++i)
        le[i] = static_cast<uint8_t>(v.w[i / 4] >> (8 * (i % 4)));
}

Int wrap(const Int& v, unsigned width, bool isSigned) {
    uint8_t buf[kBits / 8];
    toPattern(v, width, buf);
    return fromPattern(buf, width, isSigned);
}

bool isNegative(const Int& v) {
    return (v.w[kLimbs - 1] >> 31) != 0;
}

bool isZero(const Int& v) {
    return std::all_of(v.w.begin(), v.w.end(), [](uint32_t x) { return x == 0; });
}

int compare(const Int& a, const Int& b) {
    bool na = isNegative(a), nb = isNegative(b);
    if (na != nb) return na ? -1 : 1;
    // Same sign: two's complement compares as unsigned
    return compareMag(a, b);
}

Int add(const Int& a, const Int& b) {
    Int r;
    uint64_t carry = 0;
    for (unsigned i = 0; i < kLimbs; ++i) {
        uint64_t x = uint64_t{a.w[i]} + b.w[i] + carry;
        r.w[i] = static_cast<uint32_t>(x);
        carry = x >> 32;
    }
    return r;
}

Int sub(const Int& a, const Int& b) {
    return add(a, negate(b));
}

Int negate(const Int& a) {
    Int r;
    uint64_t carry = 1;
    for (unsigned i = 0; i < kLimbs; ++i) {
        uint64_t x = uint64_t{static_cast<uint32_t>(~a.w[i])} + carry;
        r.w[i] = static_cast<uint32_t>(x);
        carry = x >> 32;
    }
    return r;
}

Int absolute(const Int& a) {
    return magnitude(a);
}

Int mul(const Int& a, const Int& b) {
    // The low kBits of the product, two's complement throughout. Only the limbs in use are walked
    unsigned na = kLimbs, nb = kLimbs;
    while (na > 0 && a.w[na - 1] == 0) --na;
    while (nb > 0 && b.w[nb - 1] == 0) --nb;
    Int r;
    for (unsigned i = 0; i < na; ++i) {
        uint64_t carry = 0;
        uint64_t ai = a.w[i];
        if (!ai) continue;
        for (unsigned j = 0; j < nb && i + j < kLimbs; ++j) {
            uint64_t x = ai * b.w[j] + r.w[i + j] + carry;
            r.w[i + j] = static_cast<uint32_t>(x);
            carry = x >> 32;
        }
        for (unsigned k = i + nb; carry && k < kLimbs; ++k) {
            uint64_t x = uint64_t{r.w[k]} + carry;
            r.w[k] = static_cast<uint32_t>(x);
            carry = x >> 32;
        }
    }
    return r;
}

bool divide(const Int& a, const Int& b, Int& q, Int& r) {
    if (isZero(b)) return false;
    Int ma = magnitude(a), mb = magnitude(b);
    q = Int{};
    r = Int{};
    unsigned len = bitLength(ma);
    // Shift and subtract, from the dividend's top bit
    for (unsigned i = len; i-- > 0;) {
        r = shiftLeft(r, 1);
        if (bit(ma, i)) r.w[0] |= 1;
        if (compareMag(r, mb) >= 0) {
            subMag(r, mb);
            q.w[i / 32] |= 1u << (i % 32);
        }
    }
    if (isNegative(a) != isNegative(b)) q = negate(q);
    if (isNegative(a)) r = negate(r);
    return true;
}

Int bitAnd(const Int& a, const Int& b) {
    Int r;
    for (unsigned i = 0; i < kLimbs; ++i) r.w[i] = a.w[i] & b.w[i];
    return r;
}

Int bitOr(const Int& a, const Int& b) {
    Int r;
    for (unsigned i = 0; i < kLimbs; ++i) r.w[i] = a.w[i] | b.w[i];
    return r;
}

Int bitXor(const Int& a, const Int& b) {
    Int r;
    for (unsigned i = 0; i < kLimbs; ++i) r.w[i] = a.w[i] ^ b.w[i];
    return r;
}

Int bitNot(const Int& a) {
    Int r;
    for (unsigned i = 0; i < kLimbs; ++i) r.w[i] = ~a.w[i];
    return r;
}

Int shiftLeft(const Int& a, unsigned n) {
    Int r;
    unsigned limbs = n / 32, bits = n % 32;
    for (unsigned i = kLimbs; i-- > limbs;) {
        uint32_t v = a.w[i - limbs] << bits;
        if (bits && i - limbs > 0) v |= a.w[i - limbs - 1] >> (32 - bits);
        r.w[i] = v;
    }
    return r;
}

Int shiftRight(const Int& a, unsigned n) {
    Int r;
    unsigned limbs = n / 32, bits = n % 32;
    for (unsigned i = 0; i + limbs < kLimbs; ++i) {
        uint32_t v = a.w[i + limbs] >> bits;
        if (bits && i + limbs + 1 < kLimbs) v |= a.w[i + limbs + 1] << (32 - bits);
        r.w[i] = v;
    }
    return r;
}

Int shiftRightArithmetic(const Int& a, unsigned n) {
    return isNegative(a) ? bitNot(shiftRight(bitNot(a), n)) : shiftRight(a, n);
}

bool bit(const Int& a, unsigned i) {
    return ((a.w[i / 32] >> (i % 32)) & 1u) != 0;
}

unsigned bitLength(const Int& a) {
    for (unsigned i = kLimbs; i-- > 0;) {
        if (a.w[i]) {
            unsigned b = 32;
            while (!(a.w[i] >> (b - 1))) --b;
            return i * 32 + b;
        }
    }
    return 0;
}

unsigned popcount(const Int& a) {
    unsigned n = 0;
    for (uint32_t x : a.w) {
        while (x) {
            x &= x - 1;
            ++n;
        }
    }
    return n;
}

bool fits(const Int& v, unsigned width, bool isSigned) {
    if (isSigned) {
        // -2^(w-1) <= v < 2^(w-1): the bits from w - 1 up are all the sign
        bool neg = isNegative(v);
        for (unsigned i = width - 1; i < kBits; ++i)
            if (bit(v, i) != neg) return false;
        return true;
    }
    if (isNegative(v)) return false;
    return bitLength(v) <= width;
}

unsigned narrowest(const Int& v) {
    unsigned bits = isNegative(v) ? bitLength(bitNot(v)) + 1 : bitLength(v);
    for (unsigned w : kWidths) {
        if (bits <= w) return w;
    }
    return 0;
}

std::string toDecimal(const Int& v) {
    Int m = magnitude(v);
    std::string digits;
    // Divide by 10^9 a limb at a time
    for (;;) {
        bool any = false;
        uint64_t rem = 0;
        for (unsigned i = kLimbs; i-- > 0;) {
            uint64_t cur = (rem << 32) | m.w[i];
            m.w[i] = static_cast<uint32_t>(cur / 1000000000u);
            rem = cur % 1000000000u;
            if (m.w[i]) any = true;
        }
        for (int k = 0; k < 9; ++k) {
            digits += static_cast<char>('0' + rem % 10);
            rem /= 10;
            if (!any && rem == 0) break;
        }
        if (!any) break;
    }
    while (digits.size() > 1 && digits.back() == '0') digits.pop_back();
    if (isNegative(v)) digits += '-';
    std::reverse(digits.begin(), digits.end());
    return digits;
}

std::string toBase(const Int& v, unsigned base) {
    unsigned shift = base == 16 ? 4 : base == 8 ? 3 : 1;
    unsigned len = bitLength(v);
    if (len == 0) return "0";
    std::string out;
    for (unsigned at = 0; at < len; at += shift) {
        unsigned d = 0;
        for (unsigned k = 0; k < shift; ++k)
            if (at + k < kBits && bit(v, at + k)) d |= 1u << k;
        out += "0123456789ABCDEF"[d];
    }
    while (out.size() > 1 && out.back() == '0') out.pop_back();
    std::reverse(out.begin(), out.end());
    return out;
}

double toDouble(const Int& v, bool& overflow) {
    overflow = false;
    bool neg = isNegative(v);
    Int m = magnitude(v);
    unsigned len = bitLength(m);
    if (len == 0) return 0.0;
    uint64_t top = 0;
    int exp = static_cast<int>(len) - 1;
    if (len <= 53) {
        for (unsigned i = len; i-- > 0;) top = (top << 1) | (bit(m, i) ? 1 : 0);
        top <<= (53 - len);
    } else {
        for (unsigned i = 0; i < 53; ++i) top = (top << 1) | (bit(m, len - 1 - i) ? 1 : 0);
        bool round = bit(m, len - 54);
        bool sticky = false;
        for (unsigned i = 0; i + 54 < len && !sticky; ++i) sticky = bit(m, i);
        if (round && (sticky || (top & 1))) {
            ++top;
            if (top >> 53) {
                top >>= 1;
                ++exp;
            }
        }
    }
    if (exp > 1023) {
        overflow = true;
        return neg ? -HUGE_VAL : HUGE_VAL;
    }
    uint64_t bits = (neg ? uint64_t{1} << 63 : 0) | (uint64_t(exp + 1023) << 52) |
                    (top & ((uint64_t{1} << 52) - 1));
    double d;
    std::memcpy(&d, &bits, 8);
    return d;
}

bool fromDouble(double d, Int& out) {
    if (!std::isfinite(d) || d != std::trunc(d)) return false;
    uint64_t bits;
    std::memcpy(&bits, &d, 8);
    bool neg = bits >> 63;
    int e = static_cast<int>((bits >> 52) & 0x7FF);
    uint64_t frac = bits & ((uint64_t{1} << 52) - 1);
    if (e == 0) {
        // Zero (a subnormal isn't whole)
        out = Int{};
        return true;
    }
    uint64_t mant = frac | (uint64_t{1} << 52);
    int shift = e - 1075; // value = mant * 2^shift
    Int m;
    if (shift >= 0) {
        m = shiftLeft(fromU64(mant), static_cast<unsigned>(shift));
    } else {
        m = fromU64(mant >> (-shift));
    }
    out = neg ? negate(m) : m;
    return true;
}

} // namespace bineye::wide
