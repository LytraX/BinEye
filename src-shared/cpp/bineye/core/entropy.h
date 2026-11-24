#pragma once
// Shannon entropy of bytes (task 140; ENGINE.md, "Entropy and byte frequency"), the same bits on
// every platform. A platform's log2 may differ in its last bit (MSVC's, Apple's, musl's in
// WebAssembly), so the logarithm here is IEEE's basic operations only, in a fixed order, with no
// fused multiply-add: frexp (exact), then ln m = 2 atanh((m - 1) / (m + 1)) by its series. It's
// within a few units in the last place of the true value, and scripts/bitsmixer/
// analyse-oracle.py computes it the same way in Python (and against math.log2).
#include <cmath>
#include <cstdint>

// No fused multiply-add: clang contracts a * b + c by default (the M4), and so does gcc on ARM
#if defined(__GNUC__) && !defined(__clang__)
#define BINEYE_NO_CONTRACT __attribute__((optimize("fp-contract=off")))
#else
#define BINEYE_NO_CONTRACT
#endif
#if defined(__clang__)
#define BINEYE_NO_CONTRACT_BODY _Pragma("clang fp contract(off)")
#else
#define BINEYE_NO_CONTRACT_BODY
#endif

namespace bineye::entropy {

// log2(x) for a finite x > 0
BINEYE_NO_CONTRACT inline double log2(double x) {
    BINEYE_NO_CONTRACT_BODY
    int e = 0;
    double m = std::frexp(x, &e); // x = m 2^e, m in [0.5, 1)
    if (m < 0.70710678118654752440) {
        m = m * 2.0;
        e = e - 1;
    }
    // m in [0.7071, 1.4142): |s| <= 0.1716, s^2 <= 0.0295
    double s = (m - 1.0) / (m + 1.0);
    double s2 = s * s;
    // atanh(s) / s = 1 + s^2 / 3 + s^4 / 5 + ... (13 terms: the next is under 1e-21)
    static const double inv[13] = {1.0 / 1,  1.0 / 3,  1.0 / 5,  1.0 / 7,  1.0 / 9,
                                   1.0 / 11, 1.0 / 13, 1.0 / 15, 1.0 / 17, 1.0 / 19,
                                   1.0 / 21, 1.0 / 23, 1.0 / 25};
    double p = inv[12];
    for (int k = 11; k >= 0; --k) {
        double t = p * s2;
        p = t + inv[k];
    }
    double lnm = 2.0 * s;
    lnm = lnm * p;
    double l2 = lnm * 1.44269504088896340736; // log2(e)
    return static_cast<double>(e) + l2;
}

// Bits per byte (0 to 8) of a byte histogram: the sum over the values seen of (c / n) log2(n / c),
// in the bytes' order. 0 for no bytes; 8 exactly for every value equally often
BINEYE_NO_CONTRACT inline double bits(const uint64_t counts[256], uint64_t n) {
    BINEYE_NO_CONTRACT_BODY
    if (n == 0) return 0.0;
    double total = static_cast<double>(n);
    double h = 0.0;
    for (int b = 0; b < 256; ++b) {
        if (!counts[b]) continue;
        double c = static_cast<double>(counts[b]);
        double p = c / total;
        double l = log2(total / c);
        double t = p * l;
        h = h + t;
    }
    if (h < 0.0) h = 0.0;
    if (h > 8.0) h = 8.0;
    return h;
}

} // namespace bineye::entropy
