// BER made DER where the two differ in form (X.690 section 10): indefinite lengths made definite,
// lengths written short, a constructed OCTET STRING put together. PKCS #12 files come in either
// (Windows and older tools write BER), and pki/der.h's Reader takes DER alone. A value's own bytes
// stay as they are.
#pragma once

#include "pki/der.h"
#include "pki/oid.h"

#include <openssl/crypto.h>

#include <cstddef>
#include <cstdint>
#include <vector>

namespace bineye::pki {

namespace ber {

constexpr int kMostDepth = 64;

inline void clean(std::vector<uint8_t>& v) {
    if (!v.empty()) OPENSSL_cleanse(v.data(), v.size());
}

// The element at p[at], appended to `out` in DER, or only its content (`bare`); where it ends
inline size_t element(const uint8_t* p, size_t at, size_t end, bool inside, int depth, bool bare,
                      std::vector<uint8_t>& out) {
    if (depth > kMostDepth) throw PkiError("badStructure");
    const Header h = readHeader(p, at, end, inside);
    const size_t from = at + h.headerLength;
    size_t to = h.indefinite ? end : from + static_cast<size_t>(h.length);
    std::vector<uint8_t> body;
    const bool octets = h.cls == kUniversal && h.tag == 4;
    if (h.constructed) {
        body.reserve(to - from);
        size_t q = from;
        while (true) {
            if (h.indefinite) {
                if (end - q < 2) throw PkiError("lengthPastEnd");
                if (p[q] == 0 && p[q + 1] == 0) break;
            } else if (q == to) {
                break;
            }
            if (octets && (p[q] & 0xDF) != 4) throw PkiError("badStructure");
            q = element(p, q, to, true, depth + 1, octets, body);
        }
        to = q;
    } else {
        body.assign(p + from, p + to);
    }
    if (!bare) {
        size_t tag = 1;
        if ((p[at] & 0x1F) == 0x1F)
            while (p[at + tag++] & 0x80) {
            }
        out.push_back(octets ? 4 : p[at]);
        out.insert(out.end(), p + at + 1, p + at + tag);
        const std::vector<uint8_t> length = derLength(body.size());
        out.insert(out.end(), length.begin(), length.end());
    }
    out.insert(out.end(), body.begin(), body.end());
    clean(body);
    return to + (h.indefinite ? 2 : 0);
}

} // namespace ber

// The one element the bytes are, in DER. Throws PkiError: readHeader's, badStructure (elements 64
// deep, a constructed OCTET STRING of anything else), trailingBytes {offset}
inline std::vector<uint8_t> toDer(const uint8_t* p, size_t n) {
    std::vector<uint8_t> out;
    out.reserve(n + 16);
    const size_t end = ber::element(p, 0, n, false, 0, false, out);
    if (end != n) {
        ber::clean(out);
        throw PkiError("trailingBytes", {{"offset", std::to_string(end)}});
    }
    return out;
}

} // namespace bineye::pki
