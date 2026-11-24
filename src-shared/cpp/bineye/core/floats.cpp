#include "core/floats.h"

#include <fast_float/fast_float.h>
#include <fmt/format.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>

namespace bineye::floats {

namespace {

char* put(char* p, const char* s) {
    while (*s) *p++ = *s++;
    return p;
}

// "00" to "99"
struct Pairs {
    char c[200];
    constexpr Pairs() : c() {
        for (int k = 0; k < 100; ++k) {
            c[2 * k] = static_cast<char>('0' + k / 10);
            c[2 * k + 1] = static_cast<char>('0' + k % 10);
        }
    }
};
constexpr Pairs kPairTable;
constexpr const char* kPairs = kPairTable.c;

// The decimal digits of v, most significant first, two at a time; returns their count
int digitsOf(uint64_t v, char* out) {
    char tmp[20];
    int k = 20;
    while (v >= 100) {
        unsigned r = static_cast<unsigned>(v % 100);
        v /= 100;
        tmp[--k] = kPairs[2 * r + 1];
        tmp[--k] = kPairs[2 * r];
    }
    if (v >= 10) {
        tmp[--k] = kPairs[2 * v + 1];
        tmp[--k] = kPairs[2 * v];
    } else {
        tmp[--k] = static_cast<char>('0' + v);
    }
    int n = 20 - k;
    std::memcpy(out, tmp + k, static_cast<size_t>(n));
    return n;
}

int decimalLength(unsigned v) {
    int n = 1;
    while (v >= 10) {
        v /= 10;
        ++n;
    }
    return n;
}

// The shortest digits of a finite, non-zero, positive double (Dragonbox, {fmt}'s): d = digits ×
// 10^exponent, no trailing zeros
struct Shortest {
    char digits[20];
    int n = 0;
    int exponent = 0;
};

Shortest shortestOf(double d) {
    auto dec = fmt::detail::dragonbox::to_decimal(d);
    Shortest s;
    s.n = digitsOf(dec.significand, s.digits);
    s.exponent = dec.exponent;
    // {fmt}'s Dragonbox removes trailing zeros; this keeps the rule whatever it does
    while (s.n > 1 && s.digits[s.n - 1] == '0') {
        --s.n;
        ++s.exponent;
    }
    return s;
}

// The exact decimal digits of a double that is a whole number (printf's %.0f), for the fixed
// form of a value whose shortest digits end before its units (2^53 and past)
std::string exactInteger(double d) {
    uint64_t bits;
    std::memcpy(&bits, &d, 8);
    int e = static_cast<int>((bits >> 52) & 0x7FF);
    uint64_t m = bits & ((uint64_t{1} << 52) - 1);
    if (e) m |= uint64_t{1} << 52;
    int shift = (e ? e : 1) - 1075;
    if (shift <= 0) {
        char buf[20];
        int n = digitsOf(m >> -shift, buf);
        return std::string(buf, n);
    }
    // m × 2^shift in base 10^9 limbs, least significant first
    std::vector<uint32_t> limbs;
    for (uint64_t v = m; v; v /= 1000000000) limbs.push_back(static_cast<uint32_t>(v % 1000000000));
    for (int k = 0; k < shift; ++k) {
        uint32_t carry = 0;
        for (auto& l : limbs) {
            uint64_t x = uint64_t{l} * 2 + carry;
            l = static_cast<uint32_t>(x % 1000000000);
            carry = static_cast<uint32_t>(x / 1000000000);
        }
        if (carry) limbs.push_back(carry);
    }
    std::string out = std::to_string(limbs.back());
    for (size_t k = limbs.size() - 1; k-- > 0;) {
        std::string part = std::to_string(limbs[k]);
        out.append(9 - part.size(), '0');
        out += part;
    }
    return out;
}

// inf, nan and zero, as std::to_chars writes them; nullptr when d is none of them
char* special(char* p, double d, bool scientificZero) {
    if (std::isnan(d)) return put(p, std::signbit(d) ? "-nan" : "nan");
    if (std::isinf(d)) return put(p, d < 0 ? "-inf" : "inf");
    if (d == 0) {
        if (std::signbit(d)) *p++ = '-';
        return put(p, scientificZero ? "0e+00" : "0");
    }
    return nullptr;
}

char* writeScientific(char* p, const Shortest& s) {
    *p++ = s.digits[0];
    if (s.n > 1) {
        *p++ = '.';
        for (int k = 1; k < s.n; ++k) *p++ = s.digits[k];
    }
    int e = s.n - 1 + s.exponent;
    *p++ = 'e';
    *p++ = e < 0 ? '-' : '+';
    unsigned a = static_cast<unsigned>(e < 0 ? -e : e);
    if (a < 10) *p++ = '0';
    char buf[20];
    int n = digitsOf(a, buf);
    for (int k = 0; k < n; ++k) *p++ = buf[k];
    return p;
}

} // namespace

std::from_chars_result parse(const char* first, const char* last, double& d) {
    double was = d;
    auto r = fast_float::from_chars(first, last, d);
    if (r.ec == std::errc::result_out_of_range) d = was;
    return {r.ptr, r.ec};
}

char* scientific(char* first, char* last, double d) {
    (void)last;
    if (char* p = special(first, d, true)) return p;
    char* p = first;
    if (d < 0) *p++ = '-';
    return writeScientific(p, shortestOf(std::fabs(d)));
}

char* shortest(char* first, char* last, double d) {
    (void)last;
    if (char* p = special(first, d, false)) return p;
    char* p = first;
    if (d < 0) *p++ = '-';
    Shortest s = shortestOf(std::fabs(d));
    // The two lengths, the sign aside: fixed is chosen when it isn't longer
    int sciExp = s.n - 1 + s.exponent;
    int sciLen = s.n + (s.n > 1 ? 1 : 0) + 2 +
                 std::max(2, decimalLength(static_cast<unsigned>(sciExp < 0 ? -sciExp : sciExp)));
    int fixedLen = s.exponent >= 0        ? s.n + s.exponent
                   : s.n + s.exponent > 0 ? s.n + 1
                                          : 2 - (s.n + s.exponent) + s.n;
    if (fixedLen > sciLen) return writeScientific(p, s);
    if (s.exponent >= 0) {
        // A whole number: its exact digits, as printf's %.0f gives them
        std::string whole = exactInteger(std::fabs(d));
        std::memcpy(p, whole.data(), whole.size());
        return p + whole.size();
    }
    int point = s.n + s.exponent; // digits before the point
    if (point > 0) {
        for (int k = 0; k < point; ++k) *p++ = s.digits[k];
        *p++ = '.';
        for (int k = point; k < s.n; ++k) *p++ = s.digits[k];
        return p;
    }
    *p++ = '0';
    *p++ = '.';
    for (int k = 0; k < -point; ++k) *p++ = '0';
    for (int k = 0; k < s.n; ++k) *p++ = s.digits[k];
    return p;
}

std::string shortest(double d) {
    char buf[64];
    return std::string(buf, shortest(buf, buf + sizeof buf, d));
}

std::string scientific(double d) {
    char buf[64];
    return std::string(buf, scientific(buf, buf + sizeof buf, d));
}

} // namespace bineye::floats
