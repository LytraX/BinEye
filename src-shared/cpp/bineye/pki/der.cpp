// ASN.1's encodings read: der.h says what's here.
#include "pki/der.h"

#include "pki/bignat.h"
#include "record/tree_record.h"

namespace bineye::pki {

namespace {

std::string at(size_t n) {
    return std::to_string(n);
}

void putUtf8(uint32_t cp, std::string& out) {
    if (cp < 0x80) {
        out.push_back(static_cast<char>(cp));
    } else if (cp < 0x800) {
        out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
        out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else if (cp < 0x10000) {
        out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
        out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
        out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else {
        out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
        out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
        out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
        out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    }
}

bool digits(const uint8_t* p, size_t n) {
    for (size_t i = 0; i < n; ++i)
        if (p[i] < '0' || p[i] > '9') return false;
    return true;
}

int num(const uint8_t* p, size_t n) {
    int v = 0;
    for (size_t i = 0; i < n; ++i) v = v * 10 + (p[i] - '0');
    return v;
}

bool leap(int y) {
    return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
}

int monthDays(int y, int m) {
    static const int kDays[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    return m == 2 && leap(y) ? 29 : kDays[m - 1];
}

std::string two(int v) {
    return std::string(1, static_cast<char>('0' + v / 10)) + static_cast<char>('0' + v % 10);
}

} // namespace

Header readHeader(const uint8_t* p, size_t at0, size_t end, bool parent) {
    Header h;
    size_t i = at0;
    if (i >= end) throw PkiError("headerCut", {{"offset", at(at0)}});
    uint8_t b = p[i++];
    h.cls = static_cast<uint8_t>(b >> 6);
    h.constructed = (b & 0x20) != 0;
    h.tag = b & 0x1F;
    if (h.tag == 0x1F) {
        // The high tag number form: base 128, the high bit on every byte but the last
        h.tag = 0;
        while (true) {
            if (i >= end) throw PkiError("headerCut", {{"offset", at(at0)}});
            uint8_t t = p[i++];
            if (h.tag >> 57) throw PkiError("tagHuge", {{"offset", at(at0)}});
            h.tag = (h.tag << 7) | (t & 0x7F);
            if (!(t & 0x80)) break;
        }
    }
    if (i >= end) throw PkiError("headerCut", {{"offset", at(at0)}});
    uint8_t l = p[i++];
    if (l == 0x80) {
        if (!h.constructed) throw PkiError("indefinitePrimitive", {{"offset", at(at0)}});
        h.indefinite = true;
    } else if (l & 0x80) {
        size_t k = l & 0x7F;
        if (k == 0x7F) throw PkiError("lengthReserved", {{"offset", at(at0)}});
        if (end - i < k) throw PkiError("headerCut", {{"offset", at(at0)}});
        uint64_t v = 0;
        for (size_t j = 0; j < k; ++j) {
            if (v >> 56) throw PkiError("lengthHuge", {{"offset", at(at0)}});
            v = (v << 8) | p[i + j];
        }
        i += k;
        h.length = v;
    } else {
        h.length = l;
    }
    h.headerLength = i - at0;
    if (!h.indefinite && h.length > end - i)
        throw PkiError(
            parent ? "lengthPastParent" : "lengthPastEnd",
            {{"offset", at(at0)}, {"length", std::to_string(h.length)}, {"end", at(end)}});
    return h;
}

const char* universalName(uint64_t tag) {
    switch (tag) {
    case 0:
        return "END-OF-CONTENTS";
    case 1:
        return "BOOLEAN";
    case 2:
        return "INTEGER";
    case 3:
        return "BIT STRING";
    case 4:
        return "OCTET STRING";
    case 5:
        return "NULL";
    case 6:
        return "OBJECT IDENTIFIER";
    case 7:
        return "ObjectDescriptor";
    case 8:
        return "EXTERNAL";
    case 9:
        return "REAL";
    case 10:
        return "ENUMERATED";
    case 11:
        return "EMBEDDED PDV";
    case 12:
        return "UTF8String";
    case 13:
        return "RELATIVE-OID";
    case 14:
        return "TIME";
    case 16:
        return "SEQUENCE";
    case 17:
        return "SET";
    case 18:
        return "NumericString";
    case 19:
        return "PrintableString";
    case 20:
        return "TeletexString";
    case 21:
        return "VideotexString";
    case 22:
        return "IA5String";
    case 23:
        return "UTCTime";
    case 24:
        return "GeneralizedTime";
    case 25:
        return "GraphicString";
    case 26:
        return "VisibleString";
    case 27:
        return "GeneralString";
    case 28:
        return "UniversalString";
    case 29:
        return "CHARACTER STRING";
    case 30:
        return "BMPString";
    case 31:
        return "DATE";
    case 32:
        return "TIME-OF-DAY";
    case 33:
        return "DATE-TIME";
    case 34:
        return "DURATION";
    case 35:
        return "OID-IRI";
    case 36:
        return "RELATIVE-OID-IRI";
    default:
        return nullptr;
    }
}

const char* className(uint8_t cls) {
    static const char* const kNames[] = {"universal", "application", "context", "private"};
    return kNames[cls & 3];
}

std::string typeName(uint8_t cls, uint64_t tag) {
    if (cls == kUniversal) {
        if (const char* n = universalName(tag)) return n;
        return "[UNIVERSAL " + std::to_string(tag) + "]";
    }
    if (cls == kContext) return "[" + std::to_string(tag) + "]";
    return std::string(cls == kApplication ? "[APPLICATION " : "[PRIVATE ") + std::to_string(tag) +
           "]";
}

std::string hex(const uint8_t* p, size_t n) {
    static const char* kHex = "0123456789abcdef";
    std::string s(n * 2, '0');
    for (size_t i = 0; i < n; ++i) {
        s[2 * i] = kHex[p[i] >> 4];
        s[2 * i + 1] = kHex[p[i] & 15];
    }
    return s;
}

std::optional<std::string> integerDecimal(const uint8_t* p, size_t n) {
    if (n == 0 || n > kMaxDecimalBytes) return std::nullopt;
    if (!(p[0] & 0x80)) return BigNat::fromBytes(p, n).decimal();
    // Negative: the magnitude is the bytes inverted, plus one
    std::vector<uint8_t> m(p, p + n);
    for (auto& b : m) b = static_cast<uint8_t>(~b);
    for (size_t i = n; i-- > 0;)
        if (++m[i] != 0) break;
    return "-" + BigNat::fromBytes(m.data(), n).decimal();
}

std::optional<std::string> timeIso(uint64_t tag, const uint8_t* p, size_t n) {
    int year = 0;
    size_t i = 0;
    if (tag == 23) {
        if (n < 10 || !digits(p, 10)) return std::nullopt;
        int yy = num(p, 2);
        year = yy >= 50 ? 1900 + yy : 2000 + yy;
        i = 2;
    } else if (tag == 24) {
        if (n < 10 || !digits(p, 10)) return std::nullopt;
        year = num(p, 4);
        i = 4;
    } else {
        return std::nullopt;
    }
    int month = num(p + i, 2), day = num(p + i + 2, 2), hour = num(p + i + 4, 2);
    i += 6;
    int minute = 0, second = 0;
    std::string fraction;
    bool hasMinute = false;
    if (i + 2 <= n && digits(p + i, 2)) {
        minute = num(p + i, 2);
        i += 2;
        hasMinute = true;
    }
    if (tag == 23 && !hasMinute) return std::nullopt;
    if (hasMinute && i + 2 <= n && digits(p + i, 2)) {
        second = num(p + i, 2);
        i += 2;
        // A fraction of the second: GeneralizedTime only, after the seconds
        if (tag == 24 && i < n && (p[i] == '.' || p[i] == ',')) {
            size_t f = ++i;
            while (i < n && p[i] >= '0' && p[i] <= '9') ++i;
            if (i == f) return std::nullopt;
            fraction.assign(reinterpret_cast<const char*>(p + f), i - f);
            while (!fraction.empty() && fraction.back() == '0') fraction.pop_back();
            if (fraction.size() > 9) return std::nullopt;
        }
    }
    std::string zone;
    bool local = false;
    if (i == n) {
        if (tag == 23) return std::nullopt; // UTCTime always has its zone
        local = true;
    } else if (p[i] == 'Z' && i + 1 == n) {
        zone = "Z";
    } else if ((p[i] == '+' || p[i] == '-') && (n - i == 3 || n - i == 5) &&
               digits(p + i + 1, n - i - 1)) {
        if (tag == 23 && n - i != 5) return std::nullopt;
        int oh = num(p + i + 1, 2), om = n - i == 5 ? num(p + i + 3, 2) : 0;
        if (oh > 23 || om > 59) return std::nullopt;
        zone = oh == 0 && om == 0
                   ? std::string("Z")
                   : std::string(1, static_cast<char>(p[i])) + two(oh) + ":" + two(om);
    } else {
        return std::nullopt;
    }
    if (month < 1 || month > 12 || day < 1 || day > monthDays(year, month) || hour > 23 ||
        minute > 59 || second > 59)
        return std::nullopt;
    std::string out = std::string(1, static_cast<char>('0' + year / 1000)) +
                      static_cast<char>('0' + year / 100 % 10) +
                      static_cast<char>('0' + year / 10 % 10) + static_cast<char>('0' + year % 10) +
                      "-" + two(month) + "-" + two(day) + "T" + two(hour) + ":" + two(minute) +
                      ":" + two(second);
    if (!fraction.empty()) out += "." + fraction;
    if (!local) out += zone;
    return out;
}

bool isStringType(uint64_t tag) {
    switch (tag) {
    case 7:
    case 12:
    case 18:
    case 19:
    case 20:
    case 21:
    case 22:
    case 25:
    case 26:
    case 27:
    case 28:
    case 30:
        return true;
    default:
        return false;
    }
}

std::optional<std::string> stringText(uint64_t tag, const uint8_t* p, size_t n) {
    std::string out;
    switch (tag) {
    case 12: // UTF8String
        if (!record::validUtf8(p, n)) return std::nullopt;
        return std::string(reinterpret_cast<const char*>(p), n);
    case 20: // TeletexString, read as ISO 8859-1, as most readers do
        for (size_t i = 0; i < n; ++i) putUtf8(p[i], out);
        return out;
    case 30: { // BMPString: UTF-16BE
        if (n % 2) return std::nullopt;
        for (size_t i = 0; i < n; i += 2) {
            uint32_t u = (uint32_t{p[i]} << 8) | p[i + 1];
            if (u >= 0xD800 && u <= 0xDBFF) {
                if (i + 3 >= n) return std::nullopt;
                uint32_t v = (uint32_t{p[i + 2]} << 8) | p[i + 3];
                if (v < 0xDC00 || v > 0xDFFF) return std::nullopt;
                putUtf8(0x10000 + ((u - 0xD800) << 10) + (v - 0xDC00), out);
                i += 2;
            } else if (u >= 0xDC00 && u <= 0xDFFF) {
                return std::nullopt;
            } else {
                putUtf8(u, out);
            }
        }
        return out;
    }
    case 28: // UniversalString: UTF-32BE
        if (n % 4) return std::nullopt;
        for (size_t i = 0; i < n; i += 4) {
            uint32_t u = (uint32_t{p[i]} << 24) | (uint32_t{p[i + 1]} << 16) |
                         (uint32_t{p[i + 2]} << 8) | p[i + 3];
            if (u > 0x10FFFF || (u >= 0xD800 && u <= 0xDFFF)) return std::nullopt;
            putUtf8(u, out);
        }
        return out;
    case 7:
    case 18:
    case 19:
    case 21:
    case 22:
    case 25:
    case 26:
    case 27:
        for (size_t i = 0; i < n; ++i)
            if (p[i] >= 0x80) return std::nullopt;
        return std::string(reinterpret_cast<const char*>(p), n);
    default:
        return std::nullopt;
    }
}

bool Reader::next(Tlv& t) {
    if (at_ >= n_) return false;
    Header h = readHeader(p_, at_, n_, true);
    if (h.indefinite) throw PkiError("indefiniteDer", {{"offset", at(at_)}});
    t.cls = h.cls;
    t.constructed = h.constructed;
    t.tag = h.tag;
    t.content = p_ + at_ + h.headerLength;
    t.length = static_cast<size_t>(h.length);
    t.offset = at_;
    t.total = h.headerLength + t.length;
    at_ += t.total;
    return true;
}

Tlv Reader::expect(uint64_t tag, bool constructed) {
    Tlv t;
    if (!next(t) || t.cls != kUniversal || t.tag != tag || t.constructed != constructed)
        throw PkiError("badStructure", {{"offset", at(t.content ? t.offset : at_)}});
    return t;
}

} // namespace bineye::pki
