// A number written as text (task 133): number_text.h says what's here.
#include "core/number_text.h"

#include "core/wide.h"

#include <charconv>
#include <cmath>
#include <cstring>

namespace bineye::number {

namespace {

// The whole part's digits with a separator every three, from the right
std::string grouped(const std::string& digits, Group g) {
    if (g == Group::None || digits.size() <= 3) return digits;
    std::string sep = groupText(g), out;
    size_t first = digits.size() % 3;
    if (first == 0) first = 3;
    out = digits.substr(0, first);
    for (size_t i = first; i < digits.size(); i += 3) out += sep + digits.substr(i, 3);
    return out;
}

// sign, whole part, fraction: the marks applied
std::string assemble(bool negative, const std::string& whole, const std::string& frac,
                     const TextOptions& o) {
    std::string out = negative ? "-" : "";
    out += grouped(whole, o.group);
    if (!frac.empty()) out += (o.mark == Mark::Comma ? "," : ".") + frac;
    return out;
}

// Python's repr(): the shortest digits (C++'s to_chars, the same shortest-and-closest digits),
// fixed when the decimal exponent is from -4 to 15, else scientific
std::string shortest(double d, const TextOptions& o) {
    char buf[64];
    auto res = std::to_chars(buf, buf + sizeof buf, std::fabs(d), std::chars_format::scientific);
    std::string s(buf, res.ptr);
    size_t e = s.find('e');
    std::string mant = s.substr(0, e);
    int exp = std::stoi(s.substr(e + 1));
    std::string digits;
    for (char c : mant)
        if (c != '.') digits += c;
    while (digits.size() > 1 && digits.back() == '0') digits.pop_back();
    bool negative = std::signbit(d);
    if (exp >= -4 && exp < 16) {
        std::string whole, frac;
        if (exp >= 0) {
            auto n = static_cast<size_t>(exp) + 1;
            whole = digits.size() >= n ? digits.substr(0, n)
                                       : digits + std::string(n - digits.size(), '0');
            frac = digits.size() > n ? digits.substr(n) : "0";
        } else {
            whole = "0";
            frac = std::string(static_cast<size_t>(-exp - 1), '0') + digits;
        }
        return assemble(negative, whole, frac, o);
    }
    std::string out = negative ? "-" : "";
    out += digits.substr(0, 1);
    if (digits.size() > 1) out += (o.mark == Mark::Comma ? "," : ".") + digits.substr(1);
    out += exp < 0 ? "e-" : "e+";
    std::string ed = std::to_string(exp < 0 ? -exp : exp);
    if (ed.size() < 2) ed = "0" + ed;
    return out + ed;
}

// The binary64's exact value rounded to `places` decimals, half to even
std::string fixedDecimals(double d, const TextOptions& o) {
    uint64_t bits;
    std::memcpy(&bits, &d, 8);
    bool negative = bits >> 63;
    int e = static_cast<int>((bits >> 52) & 0x7FF);
    uint64_t mant = bits & ((uint64_t{1} << 52) - 1);
    if (e) mant |= uint64_t{1} << 52;
    int shift = (e ? e : 1) - 1075; // |d| = mant * 2^shift
    // |d| * 10^places, as an integer and the part shifted out
    wide::Int x = wide::fromU64(mant);
    for (unsigned k = 0; k < o.places; ++k) x = wide::mul(x, wide::fromU64(10));
    wide::Int q;
    if (shift >= 0) {
        q = wide::shiftLeft(x, static_cast<unsigned>(shift));
    } else {
        auto s = static_cast<unsigned>(-shift);
        q = wide::shiftRight(x, s);
        wide::Int rest = wide::sub(x, wide::shiftLeft(q, s));
        wide::Int half = wide::shiftLeft(wide::fromU64(1), s - 1);
        int c = wide::compare(rest, half);
        if (c > 0 || (c == 0 && wide::bit(q, 0))) q = wide::add(q, wide::fromU64(1));
    }
    std::string digits = wide::toDecimal(q);
    if (digits.size() <= o.places) digits = std::string(o.places + 1 - digits.size(), '0') + digits;
    std::string whole = digits.substr(0, digits.size() - o.places);
    std::string frac = digits.substr(digits.size() - o.places);
    return assemble(negative, whole, frac, o);
}

} // namespace

const char* groupText(Group g) {
    switch (g) {
    case Group::Comma:
        return ",";
    case Group::Dot:
        return ".";
    case Group::Space:
        return " ";
    case Group::Apostrophe:
        return "'";
    case Group::Underscore:
        return "_";
    case Group::None:
        break;
    }
    return "";
}

std::string toText(const Value& v, const TextOptions& o, std::string& out) {
    if (o.base == Base::Decimal && o.group != Group::None &&
        std::string(groupText(o.group)) == (o.mark == Mark::Comma ? "," : "."))
        return "sameMarks";
    if (v.kind == Kind::Float) {
        if (o.base != Base::Decimal) return "floatBase";
        double d = v.f;
        if (std::isnan(d)) {
            out = "nan";
        } else if (std::isinf(d)) {
            out = d < 0 ? "-inf" : "inf";
        } else {
            out = o.fixed ? fixedDecimals(d, o) : shortest(d, o);
        }
        return "";
    }
    if (o.base == Base::Decimal) {
        wide::Int i = wide::fromPattern(v.bits.data(), v.width, v.negative);
        std::string digits = wide::toDecimal(i);
        bool negative = !digits.empty() && digits[0] == '-';
        out = assemble(negative, negative ? digits.substr(1) : digits, "", o);
        return "";
    }
    // Words' printToBase: the pattern, unsigned, at the value's width
    wide::Int p = wide::fromPattern(v.bits.data(), v.width, false);
    unsigned base = o.base == Base::Hex ? 16 : o.base == Base::Octal ? 8 : 2;
    const char* prefix = o.base == Base::Hex ? "0x" : o.base == Base::Octal ? "0o" : "0b";
    out = (o.prefix ? std::string(prefix) : std::string()) + wide::toBase(p, base);
    return "";
}

} // namespace bineye::number
