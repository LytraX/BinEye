// Object identifiers: oid.h says what's here.
#include "pki/oid.h"

#include "pki/bignat.h"

namespace bineye::pki {

namespace {

bool space(char c) {
    return c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

// A subidentifier's base-128 groups, most significant first
void put128(const BigNat& v, std::vector<uint8_t>& out) {
    size_t bits = v.bits();
    size_t groups = bits == 0 ? 1 : (bits + 6) / 7;
    for (size_t g = groups; g-- > 0;) {
        uint8_t b = 0;
        for (size_t k = 0; k < 7; ++k)
            if (v.bit(g * 7 + k)) b |= static_cast<uint8_t>(1u << k);
        out.push_back(g ? static_cast<uint8_t>(b | 0x80) : b);
    }
}

} // namespace

std::vector<uint8_t> oidEncode(std::string_view text) {
    while (!text.empty() && space(text.front())) text.remove_prefix(1);
    while (!text.empty() && space(text.back())) text.remove_suffix(1);
    if (text.empty()) throw PkiError("empty");
    // The arcs: decimal digits without leading zeros, single dots between
    std::vector<std::string_view> arcs;
    size_t start = 0;
    for (size_t i = 0; i <= text.size(); ++i) {
        if (i < text.size() && text[i] != '.') {
            if (text[i] < '0' || text[i] > '9')
                throw PkiError("badDotted", {{"text", std::string(text)}});
            continue;
        }
        std::string_view arc = text.substr(start, i - start);
        if (arc.empty() || (arc.size() > 1 && arc[0] == '0'))
            throw PkiError("badDotted", {{"text", std::string(text)}});
        arcs.push_back(arc);
        start = i + 1;
    }
    if (arcs.size() < 2) throw PkiError("oneArc");
    if (arcs[0].size() != 1 || arcs[0][0] > '2')
        throw PkiError("firstArc", {{"arc", std::string(arcs[0])}});
    uint32_t first = static_cast<uint32_t>(arcs[0][0] - '0');
    BigNat second = BigNat::fromDecimal(arcs[1]);
    if (first < 2 && !(second.fits64() && second.low64() <= 39))
        throw PkiError("secondArc",
                       {{"first", std::string(arcs[0])}, {"arc", std::string(arcs[1])}});
    std::vector<uint8_t> out;
    second.add(first * 40);
    put128(second, out);
    for (size_t i = 2; i < arcs.size(); ++i) put128(BigNat::fromDecimal(arcs[i]), out);
    return out;
}

std::string oidDecode(const uint8_t* p, size_t n, bool relative) {
    if (n == 0) throw PkiError("empty");
    std::string out;
    size_t i = 0;
    bool firstDone = relative;
    while (i < n) {
        size_t start = i;
        if (p[i] == 0x80) throw PkiError("nonMinimal", {{"offset", std::to_string(i)}});
        while (i < n && (p[i] & 0x80)) ++i;
        if (i == n) throw PkiError("truncated", {{"offset", std::to_string(start)}});
        ++i; // the group without the high bit ends the subidentifier
        size_t groups = i - start;
        BigNat v;
        for (size_t g = 0; g < groups; ++g) {
            uint8_t b = p[i - 1 - g] & 0x7F;
            for (size_t k = 0; k < 7; ++k)
                if ((b >> k) & 1) v.setBit(g * 7 + k);
        }
        if (!firstDone) {
            firstDone = true;
            if (v.fits64() && v.low64() < 80) {
                uint64_t x = v.low64();
                out = std::to_string(x / 40) + "." + std::to_string(x % 40);
            } else {
                // 2.(v - 80): subtract with a borrow, in the decimal digits' terms
                std::string d = v.decimal();
                int borrow = 80;
                for (size_t k = d.size(); k-- > 0 && borrow;) {
                    int digit = d[k] - '0' - borrow % 10;
                    borrow /= 10;
                    if (digit < 0) {
                        digit += 10;
                        ++borrow;
                    }
                    d[k] = static_cast<char>('0' + digit);
                }
                size_t nz = d.find_first_not_of('0');
                out = "2." + (nz == std::string::npos ? std::string("0") : d.substr(nz));
            }
            continue;
        }
        if (!out.empty()) out.push_back('.');
        out += v.decimal();
    }
    return out;
}

std::vector<uint8_t> derLength(uint64_t n) {
    if (n < 0x80) return {static_cast<uint8_t>(n)};
    std::vector<uint8_t> b;
    for (uint64_t v = n; v; v >>= 8) b.insert(b.begin(), static_cast<uint8_t>(v));
    b.insert(b.begin(), static_cast<uint8_t>(0x80 | b.size()));
    return b;
}

} // namespace bineye::pki
