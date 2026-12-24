#include "number.h"
#include "core/floats.h"
#include "core/wide.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstring>
#include <system_error>

namespace bineye::number {

namespace {

constexpr unsigned kWidths[] = {8, 16, 32, 64, 128, 256, 512, 1024};

bool knownWidth(unsigned w) {
    return std::find(std::begin(kWidths), std::end(kWidths), w) != std::end(kWidths);
}

// Decode with the stored reading before removing redundant high bits.
unsigned adaptedWidth(const uint8_t* twos, unsigned width, bool& isSigned) {
    if (width == 8) {
        isSigned = isSigned && (twos[0] & 0x80);
        return width;
    }
    const auto value = wide::fromPattern(twos, width, isSigned);
    isSigned = wide::isNegative(value);
    return wide::narrowest(value);
}

std::vector<uint8_t> integerBytes(const uint8_t* twos, unsigned width, bool isSigned,
                                  bool widthChosen) {
    auto flags = static_cast<uint8_t>((isSigned ? kSigned : 0) | (widthChosen ? kWidthChosen : 0));
    std::vector<uint8_t> out = {0, flags, static_cast<uint8_t>(width & 0xFF),
                                static_cast<uint8_t>(width >> 8)};
    out.insert(out.end(), twos, twos + width / 8);
    return out;
}

// A non-negative integer in 32-bit limbs, little-endian
using Limbs = std::vector<uint32_t>;

void mulAdd(Limbs& n, uint32_t mul, uint32_t add) {
    uint64_t carry = add;
    for (auto& l : n) {
        uint64_t v = uint64_t{l} * mul + carry;
        l = static_cast<uint32_t>(v);
        carry = v >> 32;
    }
    if (carry) n.push_back(static_cast<uint32_t>(carry));
}

unsigned bitLength(const Limbs& n) {
    for (size_t i = n.size(); i-- > 0;) {
        if (n[i]) {
            unsigned b = 32;
            while (!(n[i] >> (b - 1))) --b;
            return static_cast<unsigned>(i * 32) + b;
        }
    }
    return 0;
}

Limbs limbsOf(const std::vector<uint8_t>& mag) {
    Limbs n((mag.size() + 3) / 4, 0);
    for (size_t i = 0; i < mag.size(); ++i) n[i / 4] |= uint32_t{mag[i]} << (8 * (i % 4));
    while (!n.empty() && !n.back()) n.pop_back();
    return n;
}

// The integer as binary64, correctly rounded (to nearest, ties to even)
double toDouble(const Limbs& n) {
    unsigned len = bitLength(n);
    if (len == 0) return 0;
    auto bit = [&](unsigned i) -> unsigned { return (n[i / 32] >> (i % 32)) & 1u; };
    if (len <= 53) {
        double d = 0;
        for (size_t i = n.size(); i-- > 0;) d = d * 4294967296.0 + n[i];
        return d;
    }
    // The top 53 bits, the next one (round), and whether any below it is set (sticky)
    uint64_t top = 0;
    for (unsigned i = 0; i < 53; ++i) top = (top << 1) | bit(len - 1 - i);
    unsigned round = bit(len - 54);
    bool sticky = false;
    for (unsigned i = 0; i + 54 < len && !sticky; ++i) sticky = bit(i) != 0;
    if (round && (sticky || (top & 1))) {
        ++top;
        if (top >> 53) {
            top >>= 1;
            ++len;
        }
    }
    if (len - 53 > 1023) return HUGE_VAL;
    return std::ldexp(static_cast<double>(top), static_cast<int>(len - 53));
}

bool isDigit(uint32_t c, unsigned base) {
    if (base <= 10) return c >= '0' && c < '0' + base;
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

unsigned digitValue(uint32_t c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return c - 'A' + 10;
}

// The text as code points (it's UTF-8: a text value is valid UTF-8 inside)
std::vector<uint32_t> codePoints(std::string_view s) {
    std::vector<uint32_t> out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size();) {
        auto b = static_cast<unsigned char>(s[i]);
        uint32_t cp = b;
        size_t n = 1;
        if (b >= 0xF0) {
            n = 4, cp = b & 0x07u;
        } else if (b >= 0xE0) {
            n = 3, cp = b & 0x0Fu;
        } else if (b >= 0xC0) {
            n = 2, cp = b & 0x1Fu;
        }
        if (i + n > s.size()) n = 1, cp = 0xFFFD;
        for (size_t k = 1; k < n; ++k)
            cp = (cp << 6) | (static_cast<unsigned char>(s[i + k]) & 0x3Fu);
        out.push_back(cp);
        i += n;
    }
    return out;
}

void putUtf8(std::string& out, uint32_t cp) {
    if (cp < 0x80) {
        out += static_cast<char>(cp);
    } else if (cp < 0x800) {
        out += static_cast<char>(0xC0 | (cp >> 6));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
        out += static_cast<char>(0xE0 | (cp >> 12));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
        out += static_cast<char>(0xF0 | (cp >> 18));
        out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    }
}

bool space(uint32_t c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\v' || c == '\f' || c == 0xA0 ||
           c == 0x202F;
}

bool groupChar(uint32_t c, Group g) {
    switch (g) {
    case Group::None:
        return false;
    case Group::Comma:
        return c == ',';
    case Group::Dot:
        return c == '.';
    case Group::Space:
        return c == ' ' || c == 0xA0 || c == 0x202F;
    case Group::Apostrophe:
        return c == '\'' || c == 0x2019;
    case Group::Underscore:
        return c == '_';
    }
    return false;
}

const char* markName(Mark m) {
    return m == Mark::Dot ? "." : ",";
}

} // namespace

std::string charText(uint32_t c) {
    if (c < 0x20 || c == 0x7F) {
        static const char* hex = "0123456789ABCDEF";
        std::string s = "U+00";
        s += hex[c >> 4];
        s += hex[c & 15];
        return s;
    }
    std::string s;
    putUtf8(s, c);
    return s;
}

// ---- the value ----------------------------------------------------------------------------------

bool validIntegerHeader(const uint8_t* p, size_t n) {
    if (n < 4 || p[0] != 0 || (p[1] & ~kIntegerFlags)) return false;
    unsigned width = p[2] | (unsigned{p[3]} << 8);
    return knownWidth(width) && n == 4 + width / 8;
}

ReadResult read(const uint8_t* p, size_t n) {
    ReadResult r;
    if (n < 4) {
        r.why = "numberInvalid";
        return r;
    }
    r.kind = p[0];
    if (p[0] >= kKnownKinds) {
        // 2 is a decimal (bitsmixer-lists.md 5.1b), not made yet; anything past it is a later
        // BitsMixer's: never read as one of ours
        r.why = "numberKind";
        return r;
    }
    unsigned width = p[2] | (unsigned{p[3]} << 8);
    if (p[0] == static_cast<uint8_t>(Kind::Float)) {
        if (p[1] != 1 || width != 64 || n != 12) {
            r.why = "numberInvalid";
            return r;
        }
        uint64_t bits = 0;
        for (int i = 0; i < 8; ++i) bits |= uint64_t{p[4 + i]} << (8 * i);
        r.value.kind = Kind::Float;
        r.value.width = 64;
        std::memcpy(&r.value.f, &bits, 8);
        return r;
    }
    if (!validIntegerHeader(p, n)) {
        r.why = "numberInvalid";
        return r;
    }
    r.value.kind = Kind::Integer;
    r.value.negative = (p[1] & kSigned) != 0;
    r.value.widthChosen = (p[1] & kWidthChosen) != 0;
    if (!r.value.widthChosen) width = adaptedWidth(p + 4, width, r.value.negative);
    r.value.width = width;
    r.value.bits.assign(p + 4, p + 4 + width / 8);
    return r;
}

std::vector<uint8_t> writeFloat(double d) {
    uint64_t bits;
    std::memcpy(&bits, &d, 8);
    return writeFloatBits(bits);
}

std::vector<uint8_t> writeFloatBits(uint64_t bits) {
    std::vector<uint8_t> v = {1, 1, 64, 0};
    for (int i = 0; i < 8; ++i) v.push_back(static_cast<uint8_t>(bits >> (8 * i)));
    return v;
}

unsigned writeInteger(std::vector<uint8_t> mag, bool negative, std::vector<uint8_t>& out) {
    out.clear();
    Limbs n = limbsOf(mag);
    unsigned bits = bitLength(n);
    if (bits == 0) negative = false; // -0 is the integer 0
    unsigned need = bits;
    if (negative) {
        // -m needs bitLength(m - 1) + 1: w bits signed hold down to -2^(w-1)
        Limbs m1 = n;
        for (auto& l : m1) {
            if (l--) break;
        }
        need = bitLength(m1) + 1;
    }
    unsigned width = 0;
    for (unsigned w : kWidths) {
        if (need <= w) {
            width = w;
            break;
        }
    }
    if (!width) return need;
    size_t bytes = width / 8;
    std::vector<uint8_t> v(bytes, 0);
    for (size_t i = 0; i < bytes; ++i) {
        size_t limb = i / 4;
        v[i] = limb < n.size() ? static_cast<uint8_t>(n[limb] >> (8 * (i % 4))) : 0;
    }
    if (negative) {
        unsigned carry = 1;
        for (auto& b : v) {
            unsigned x = static_cast<uint8_t>(~b) + carry;
            b = static_cast<uint8_t>(x);
            carry = x >> 8;
        }
    }
    out = integerBytes(v.data(), width, negative, false);
    return 0;
}

std::vector<uint8_t> integerAt(const uint8_t* twos, unsigned width, bool isSigned,
                               bool widthChosen) {
    if (!widthChosen) width = adaptedWidth(twos, width, isSigned);
    return integerBytes(twos, width, isSigned, widthChosen);
}

uint64_t float32To64(uint32_t f) {
    uint64_t sign = uint64_t{f >> 31} << 63;
    uint32_t exp = (f >> 23) & 0xFF, frac = f & 0x7FFFFF;
    if (exp == 0xFF) return sign | (uint64_t{0x7FF} << 52) | (uint64_t{frac} << 29);
    if (exp == 0) {
        if (frac == 0) return sign;
        // A subnormal: a normal number in binary64
        int e = -126;
        while (!(frac & 0x800000)) {
            frac <<= 1;
            --e;
        }
        frac &= 0x7FFFFF;
        return sign | (uint64_t(e + 1023) << 52) | (uint64_t{frac} << 29);
    }
    return sign | (uint64_t(int(exp) - 127 + 1023) << 52) | (uint64_t{frac} << 29);
}

uint32_t float64To32(uint64_t bits, bool& overflow) {
    overflow = false;
    uint32_t sign = static_cast<uint32_t>(bits >> 63) << 31;
    if (((bits >> 52) & 0x7FF) == 0x7FF && (bits & ((uint64_t{1} << 52) - 1))) {
        auto payload = static_cast<uint32_t>((bits >> 29) & 0x7FFFFF);
        if (!payload) payload = 0x400000;
        return sign | 0x7F800000u | payload;
    }
    double d;
    std::memcpy(&d, &bits, 8);
    auto f = static_cast<float>(d);
    if (std::isinf(f) && !std::isinf(d)) overflow = true;
    uint32_t out;
    std::memcpy(&out, &f, 4);
    return out;
}

uint64_t integerToBinary(const Value& v, bool single, bool& overflow) {
    overflow = false;
    // The magnitude, by the value's own sign
    std::vector<uint8_t> mag = v.bits;
    bool negative = v.negative && !mag.empty() && (mag.back() & 0x80);
    if (negative) {
        unsigned carry = 1;
        for (auto& b : mag) {
            unsigned x = static_cast<uint8_t>(~b) + carry;
            b = static_cast<uint8_t>(x);
            carry = x >> 8;
        }
    }
    Limbs n = limbsOf(mag);
    unsigned len = bitLength(n);
    const unsigned p = single ? 24 : 53;
    const int bias = single ? 127 : 1023, maxExp = single ? 127 : 1023;
    const unsigned fracBits = p - 1, expShift = fracBits;
    uint64_t sign = negative ? (uint64_t{1} << (single ? 31 : 63)) : 0;
    if (len == 0) return 0;
    auto bit = [&](unsigned i) -> uint64_t { return (n[i / 32] >> (i % 32)) & 1u; };
    uint64_t top = 0;
    int exp = static_cast<int>(len) - 1; // the value's exponent: 2^exp <= |v| < 2^(exp+1)
    if (len <= p) {
        for (unsigned i = len; i-- > 0;) top = (top << 1) | bit(i);
        top <<= (p - len);
    } else {
        for (unsigned i = 0; i < p; ++i) top = (top << 1) | bit(len - 1 - i);
        uint64_t round = bit(len - 1 - p);
        bool sticky = false;
        for (unsigned i = 0; i + p + 1 < len && !sticky; ++i) sticky = bit(i) != 0;
        if (round && (sticky || (top & 1))) {
            ++top;
            if (top >> p) {
                top >>= 1;
                ++exp;
            }
        }
    }
    if (exp > maxExp) {
        overflow = true;
        return sign | (uint64_t((1u << (single ? 8 : 11)) - 1) << expShift);
    }
    uint64_t frac = top & ((uint64_t{1} << fracBits) - 1);
    return sign | (uint64_t(exp + bias) << expShift) | frac;
}

std::string text(const std::vector<uint8_t>& value) {
    ReadResult r = read(value);
    if (!r.why.empty()) return "?";
    if (r.value.kind == Kind::Float) {
        char buf[40];
        char* end = floats::shortest(buf, buf + sizeof buf, r.value.f);
        return std::string(buf, end);
    }
    std::vector<uint8_t> mag = r.value.bits;
    bool negative = r.value.negative && !mag.empty() && (mag.back() & 0x80);
    if (negative) {
        unsigned carry = 1;
        for (auto& b : mag) {
            unsigned x = static_cast<uint8_t>(~b) + carry;
            b = static_cast<uint8_t>(x);
            carry = x >> 8;
        }
    }
    std::string digits;
    while (std::any_of(mag.begin(), mag.end(), [](uint8_t b) { return b != 0; })) {
        unsigned rem = 0;
        for (size_t i = mag.size(); i-- > 0;) {
            unsigned cur = (rem << 8) | mag[i];
            mag[i] = static_cast<uint8_t>(cur / 10);
            rem = cur % 10;
        }
        digits += static_cast<char>('0' + rem);
    }
    if (digits.empty()) digits = "0";
    std::reverse(digits.begin(), digits.end());
    return negative ? "-" + digits : digits;
}

std::string quoteForMessage(std::string_view s) {
    std::vector<uint32_t> cps = codePoints(s);
    std::string out;
    size_t n = std::min<size_t>(cps.size(), 40);
    for (size_t i = 0; i < n; ++i) putUtf8(out, cps[i]);
    if (cps.size() > 40) out += "\xE2\x80\xA6";
    return out;
}

// ---- the reader ---------------------------------------------------------------------------------

TextResult fromText(std::string_view text, const Options& o) {
    TextResult r;
    auto fail = [&](const char* why, std::vector<std::pair<std::string, std::string>> values) {
        r.value.clear();
        r.why = why;
        r.values = std::move(values);
        r.values.insert(r.values.begin(), {"text", quoteForMessage(text)});
        return r;
    };
    if ((o.mark == Mark::Dot && o.group == Group::Dot) ||
        (o.mark == Mark::Comma && o.group == Group::Comma)) {
        // The parameters' problem, whatever the text
        r.why = "sameMarks";
        r.values = {{"mark", markName(o.mark)}};
        return r;
    }
    std::vector<uint32_t> c = codePoints(text);
    size_t i = 0, end = c.size();
    while (i < end && space(c[i])) ++i;
    while (end > i && space(c[end - 1])) --end;
    if (i == end) return fail("empty", {});
    auto notNumber = [&](size_t at) {
        return fail("notNumber",
                    {{"found", at < c.size() ? charText(c[at]) : std::string("the end")},
                     {"position", std::to_string(at + 1)}});
    };
    bool negative = false;
    if (c[i] == '+' || c[i] == '-') {
        negative = c[i] == '-';
        ++i;
    }
    // A run of digits in `base`, with group separators between two of them
    auto digits = [&](unsigned base, std::string& out) -> size_t /* stop */ {
        while (i < end) {
            if (isDigit(c[i], base)) {
                out += static_cast<char>(c[i]);
                ++i;
            } else if (groupChar(c[i], o.group) && !out.empty() && i + 1 < end &&
                       isDigit(c[i + 1], base)) {
                ++i;
            } else {
                break;
            }
        }
        return i;
    };
    // 0x, 0o, 0b: an integer in that base
    if (i + 1 < end && c[i] == '0') {
        unsigned base = 0;
        uint32_t p = c[i + 1];
        if (p == 'x' || p == 'X') base = 16;
        if (p == 'o' || p == 'O') base = 8;
        if (p == 'b' || p == 'B') base = 2;
        if (base) {
            i += 2;
            std::string ds;
            digits(base, ds);
            if (ds.empty() || i != end) return notNumber(i);
            Limbs n;
            for (char d : ds) mulAdd(n, base, digitValue(static_cast<uint32_t>(d)));
            while (!n.empty() && !n.back()) n.pop_back();
            if (o.as == As::Float) {
                double d = toDouble(n);
                if (std::isinf(d)) return fail("floatRange", {});
                r.value = writeFloat(negative ? -d : d);
                return r;
            }
            std::vector<uint8_t> mag(n.size() * 4);
            for (size_t k = 0; k < mag.size(); ++k)
                mag[k] = static_cast<uint8_t>(n[k / 4] >> (8 * (k % 4)));
            unsigned need = writeInteger(mag, negative, r.value);
            if (need) return fail("tooWide", {{"bits", std::to_string(need)}});
            return r;
        }
    }
    // Decimal: digits, a fraction, an exponent
    std::string intDigits, fracDigits, expDigits;
    digits(10, intDigits);
    bool hasMark = false, hasExp = false, expNegative = false;
    uint32_t mark = o.mark == Mark::Dot ? '.' : ',';
    if (i < end && c[i] == mark) {
        hasMark = true;
        ++i;
        while (i < end && isDigit(c[i], 10)) fracDigits += static_cast<char>(c[i++]);
    }
    if (intDigits.empty() && fracDigits.empty()) return notNumber(i);
    if (i < end && (c[i] == 'e' || c[i] == 'E')) {
        hasExp = true;
        ++i;
        if (i < end && (c[i] == '+' || c[i] == '-')) expNegative = c[i++] == '-';
        while (i < end && isDigit(c[i], 10)) expDigits += static_cast<char>(c[i++]);
        if (expDigits.empty()) return notNumber(i);
    }
    if (i != end) return notNumber(i);
    // The exponent, clamped far past any binary64 or 1024-bit value
    long long exp10 = 0;
    for (char d : expDigits) exp10 = std::min<long long>(exp10 * 10 + (d - '0'), 100000000LL);
    if (expNegative) exp10 = -exp10;
    bool integer = o.as == As::Integer || (o.as == As::Auto && !hasMark && !hasExp);
    if (integer) {
        // Exactly: the digits with the exponent applied; a fractional part is refused, never
        // rounded (1.0 and 1.5e3 are integers)
        std::string all = intDigits + fracDigits;
        long long scale = exp10 - static_cast<long long>(fracDigits.size());
        while (all.size() > 1 && all.back() == '0' && scale < 0) {
            all.pop_back();
            ++scale;
        }
        size_t lead = all.find_first_not_of('0');
        if (lead == std::string::npos) {
            all = "0";
            scale = 0;
        } else {
            all = all.substr(lead);
        }
        if (scale < 0) {
            // Trailing zeros only can still make it whole
            return fail("fraction", {});
        }
        // Past about 310 decimal digits it's past 1024 bits: don't build it
        long long digitsNeeded = static_cast<long long>(all.size()) + scale;
        if (all != "0" && digitsNeeded > 320) {
            auto bits = static_cast<long long>(
                            std::ceil(static_cast<double>(digitsNeeded - 1) * 3.3219280948873623)) +
                        (negative ? 1 : 0);
            return fail(
                "tooWide",
                {{"bits", "more than " + std::to_string(std::min<long long>(bits, 1000000000LL))}});
        }
        Limbs n;
        for (char d : all) mulAdd(n, 10, static_cast<uint32_t>(d - '0'));
        for (long long k = 0; k < scale; ++k) mulAdd(n, 10, 0);
        while (!n.empty() && !n.back()) n.pop_back();
        std::vector<uint8_t> mag(n.size() * 4);
        for (size_t k = 0; k < mag.size(); ++k)
            mag[k] = static_cast<uint8_t>(n[k / 4] >> (8 * (k % 4)));
        unsigned need = writeInteger(mag, negative, r.value);
        if (need) return fail("tooWide", {{"bits", std::to_string(need)}});
        return r;
    }
    // A float: the digits as C writes them, correctly rounded (floats.h)
    std::string ascii = (negative ? "-" : "") + (intDigits.empty() ? "0" : intDigits);
    if (!fracDigits.empty()) ascii += "." + fracDigits;
    if (hasExp) ascii += "e" + std::to_string(exp10);
    double d = 0;
    auto res = floats::parse(ascii.data(), ascii.data() + ascii.size(), d);
    if (res.ec == std::errc::result_out_of_range) {
        // Past the range, or under it (to zero, as every binary64 reader does): where the first
        // non-zero digit sits says which
        std::string all = intDigits + fracDigits;
        size_t lead = all.find_first_not_of('0');
        if (lead == std::string::npos) {
            d = negative ? -0.0 : 0.0;
        } else {
            long long magnitude =
                static_cast<long long>(intDigits.size()) - static_cast<long long>(lead) + exp10;
            if (magnitude > 0) return fail("floatRange", {});
            d = negative ? -0.0 : 0.0;
        }
    } else if (res.ec != std::errc() || res.ptr != ascii.data() + ascii.size()) {
        return notNumber(i);
    }
    if (std::isinf(d)) return fail("floatRange", {});
    r.value = writeFloat(d);
    return r;
}

} // namespace bineye::number
