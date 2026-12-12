#pragma once
// A natural number of any size, for OID arcs and ASN.1 integers in decimal: 32-bit limbs, least
// significant first. Decimal text in and out is quadratic in the limbs, so its callers bound the
// sizes they convert (oid.h, der.h).
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::pki {

class BigNat {
public:
    BigNat() = default;
    explicit BigNat(uint64_t v) {
        while (v) {
            limbs_.push_back(static_cast<uint32_t>(v));
            v >>= 32;
        }
    }

    bool zero() const { return limbs_.empty(); }
    // The value when it fits in 64 bits
    bool fits64() const { return limbs_.size() <= 2; }
    uint64_t low64() const {
        uint64_t v = 0;
        if (!limbs_.empty()) v = limbs_[0];
        if (limbs_.size() > 1) v |= uint64_t{limbs_[1]} << 32;
        return v;
    }

    void mulAdd(uint32_t m, uint32_t a) {
        uint64_t carry = a;
        for (uint32_t& l : limbs_) {
            uint64_t t = uint64_t{l} * m + carry;
            l = static_cast<uint32_t>(t);
            carry = t >> 32;
        }
        if (carry) limbs_.push_back(static_cast<uint32_t>(carry));
    }
    void add(uint32_t a) { mulAdd(1, a); }

    // Divides in place, returning the remainder
    uint32_t divmod(uint32_t d) {
        uint64_t rem = 0;
        for (size_t i = limbs_.size(); i-- > 0;) {
            uint64_t cur = (rem << 32) | limbs_[i];
            limbs_[i] = static_cast<uint32_t>(cur / d);
            rem = cur % d;
        }
        trim();
        return static_cast<uint32_t>(rem);
    }

    // From decimal digits (only '0'..'9', at least one)
    static BigNat fromDecimal(std::string_view digits) {
        BigNat n;
        size_t first = digits.size() % 9;
        if (first == 0) first = 9;
        size_t at = 0;
        while (at < digits.size()) {
            size_t len = at == 0 ? first : 9;
            uint32_t chunk = 0, scale = 1;
            for (size_t i = 0; i < len; ++i) {
                chunk = chunk * 10 + static_cast<uint32_t>(digits[at + i] - '0');
                scale *= 10;
            }
            n.mulAdd(scale, chunk);
            at += len;
        }
        return n;
    }

    std::string decimal() const {
        if (zero()) return "0";
        BigNat t = *this;
        std::vector<uint32_t> parts;
        while (!t.zero()) parts.push_back(t.divmod(1000000000));
        std::string out = std::to_string(parts.back());
        for (size_t i = parts.size() - 1; i-- > 0;) {
            std::string p = std::to_string(parts[i]);
            out.append(9 - p.size(), '0').append(p);
        }
        return out;
    }

    // Bits: the bit count, and bit i
    size_t bits() const {
        if (zero()) return 0;
        size_t n = (limbs_.size() - 1) * 32;
        for (uint32_t top = limbs_.back(); top; top >>= 1) ++n;
        return n;
    }
    bool bit(size_t i) const {
        size_t l = i / 32;
        return l < limbs_.size() && ((limbs_[l] >> (i % 32)) & 1);
    }
    void setBit(size_t i) {
        size_t l = i / 32;
        if (limbs_.size() <= l) limbs_.resize(l + 1, 0);
        limbs_[l] |= uint32_t{1} << (i % 32);
    }

    // From big-endian bytes
    static BigNat fromBytes(const uint8_t* p, size_t n) {
        BigNat r;
        r.limbs_.assign((n + 3) / 4, 0);
        for (size_t i = 0; i < n; ++i) {
            size_t k = n - 1 - i; // the byte's place from the least significant
            r.limbs_[k / 4] |= uint32_t{p[i]} << (8 * (k % 4));
        }
        r.trim();
        return r;
    }

private:
    void trim() {
        while (!limbs_.empty() && limbs_.back() == 0) limbs_.pop_back();
    }
    std::vector<uint32_t> limbs_;
};

} // namespace bineye::pki
