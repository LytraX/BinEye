// Parse media (task 145): Detect, the context and the record's order. media.h says the rules.
#include "media/internal.h"

#include "compress/codec.h"
#include "core/floats.h"
#include "text/codec.h"

#include <algorithm>
#include <cstdio>
#include <limits>

namespace bineye::media {

// ---- helpers -----------------------------------------------------------------------------------

std::string hex(const uint8_t* p, size_t n) {
    static const char* d = "0123456789ABCDEF";
    std::string s;
    s.reserve(n * 2);
    for (size_t i = 0; i < n; ++i) {
        s += d[p[i] >> 4];
        s += d[p[i] & 15];
    }
    return s;
}

std::string spacedHex(const uint8_t* p, size_t n) {
    static const char* d = "0123456789ABCDEF";
    std::string s;
    for (size_t i = 0; i < n; ++i) {
        if (i) s += ' ';
        s += d[p[i] >> 4];
        s += d[p[i] & 15];
    }
    return s;
}

std::string fourcc(const uint8_t* p, size_t n) {
    for (size_t i = 0; i < n; ++i)
        if (p[i] < 0x20 || p[i] > 0x7E) return "0x" + hex(p, n);
    return std::string(reinterpret_cast<const char*>(p), n);
}

std::string exactDecimal(int64_t num, uint64_t den) {
    if (den == 0) return "";
    bool neg = num < 0;
    uint64_t n = neg ? uint64_t{0} - static_cast<uint64_t>(num) : static_cast<uint64_t>(num);
    // Reduce, then the denominator must be 2^a 5^b
    uint64_t a = n, b = den;
    while (b) {
        uint64_t t = a % b;
        a = b;
        b = t;
    }
    uint64_t g = a ? a : 1;
    uint64_t rn = n / g, rd = den / g;
    uint64_t d = rd;
    while (d % 2 == 0) d /= 2;
    while (d % 5 == 0) d /= 5;
    if (d != 1) return "";
    std::string s = std::to_string(rn / rd);
    uint64_t r = rn % rd;
    if (r) {
        s += '.';
        // rd < 2^64 and r < rd: r * 10 can overflow only for rd > 2^60, which a 32-bit field
        // can't give; the loop ends since rd divides a power of ten
        while (r) {
            r *= 10;
            s += static_cast<char>('0' + r / rd);
            r %= rd;
        }
    }
    if (neg && (rn != 0)) s = "-" + s;
    return s;
}

std::string jsonDouble(double d) {
    if (d != d || d == std::numeric_limits<double>::infinity() ||
        d == -std::numeric_limits<double>::infinity())
        return "";
    std::string s = floats::shortest(d);
    if (s == "-0") s = "0";
    return s;
}

std::string grouped(uint64_t n) {
    std::string s = std::to_string(n), out;
    int k = 0;
    for (size_t i = s.size(); i-- > 0;) {
        out += s[i];
        if (++k % 3 == 0 && i) out += ',';
    }
    std::reverse(out.begin(), out.end());
    return out;
}

std::string cutUtf8(const std::string& s, size_t max) {
    if (s.size() <= max) return s;
    size_t n = max;
    // Back to a character's first byte
    while (n > 0 && (static_cast<uint8_t>(s[n]) & 0xC0) == 0x80) --n;
    return s.substr(0, n);
}

std::string latin1(std::string_view s) {
    std::string out;
    out.reserve(s.size());
    for (unsigned char c : s) {
        if (c < 0x80) {
            out += static_cast<char>(c);
        } else {
            out += static_cast<char>(0xC0 | (c >> 6));
            out += static_cast<char>(0x80 | (c & 0x3F));
        }
    }
    return out;
}

bool inflateZlib(const std::string& in, uint64_t max, std::string& out, std::string& why) {
    out.clear();
    try {
        auto dec = compress::makeDeflateDecoder(compress::Format::Zlib);
        const auto* p = reinterpret_cast<const uint8_t*>(in.data());
        size_t left = in.size();
        uint8_t buf[16384];
        for (;;) {
            auto st = dec->decode(p, left, buf, sizeof buf);
            p += st.in;
            left -= st.in;
            if (out.size() + st.out > max) {
                why = "large";
                return false;
            }
            out.append(reinterpret_cast<const char*>(buf), st.out);
            if (left == 0 && !dec->pending()) break;
            if (st.in == 0 && st.out == 0) break;
        }
        dec->finish();
    } catch (const compress::DecodeError& e) {
        why = e.failure.why == compress::Failure::Why::Truncated ? "truncated" : "damaged";
        return false;
    } catch (const compress::MemoryError&) {
        why = "large";
        return false;
    }
    return true;
}

// ---- audio's helpers (task 157) ----------------------------------------------------------------

uint64_t Piece::at(uint64_t p) const {
    if (runs.empty()) return 0;
    size_t lo = 0, hi = runs.size();
    while (hi - lo > 1) {
        size_t mid = (lo + hi) / 2;
        if (runs[mid].first <= p)
            lo = mid;
        else
            hi = mid;
    }
    return runs[lo].second + (p - runs[lo].first);
}

bool Piece::plain(uint64_t p, uint64_t n) const {
    if (runs.empty()) return false;
    if (n == 0) return true;
    for (size_t i = 0; i < runs.size(); ++i) {
        uint64_t start = runs[i].first;
        uint64_t end = i + 1 < runs.size() ? runs[i + 1].first : bytes.size();
        if (p >= start && p < end) return p + n <= end;
    }
    return false;
}

bool Piece::add(Bytes& in, uint64_t offset, size_t n) {
    if (!in.has(offset, n)) return false;
    size_t was = bytes.size();
    bytes.resize(was + n);
    in.read(offset, n, bytes.data() + was);
    // A run that follows the last one in the input too joins it
    if (!runs.empty() && runs.back().second + (was - runs.back().first) == offset) return true;
    runs.push_back({was, offset});
    return true;
}

bool Src::read(uint64_t pos, size_t n, void* dst) {
    if (!has(pos, n)) return false;
    if (!piece_) return in_->read(base_ + pos, n, dst);
    if (n) std::memcpy(dst, piece_->bytes.data() + off_ + pos, n);
    return true;
}

std::string Src::str(uint64_t pos, size_t n) {
    std::string s(n, '\0');
    if (!read(pos, n, s.data())) s.clear();
    return s;
}

Src Src::sub(uint64_t pos, uint64_t n) const {
    Src s = *this;
    if (piece_)
        s.off_ = off_ + pos;
    else
        s.base_ = base_ + pos;
    s.size_ = n;
    return s;
}

bool mul64(uint64_t a, uint64_t b, uint64_t& out) {
    if (a && b > UINT64_MAX / a) return false;
    out = a * b;
    return true;
}

void reduce(uint64_t& num, uint64_t& den) {
    uint64_t a = num, b = den;
    while (b) {
        uint64_t t = a % b;
        a = b;
        b = t;
    }
    if (a > 1) {
        num /= a;
        den /= a;
    }
}

void rationalMember(record::TreeBuilder& b, std::string_view name, uint64_t num, uint64_t den) {
    b.beginObject(name);
    b.number("num", num);
    b.number("den", den);
    if (num <= static_cast<uint64_t>(INT64_MAX)) {
        std::string d = exactDecimal(static_cast<int64_t>(num), den);
        if (!d.empty()) b.numberText("decimal", d, d.find('.') == std::string::npos);
    }
    b.end();
}

void rateMember(record::TreeBuilder& b, std::string_view name, uint64_t num, uint64_t den) {
    if (den && num % den == 0)
        b.number(name, num / den);
    else
        rationalMember(b, name, num, den);
}

bool utf16(std::string_view s, bool big, std::string& out) {
    out.clear();
    if (s.size() % 2) return false;
    auto unit = [&](size_t i) {
        auto a = static_cast<uint8_t>(s[i]), b = static_cast<uint8_t>(s[i + 1]);
        return big ? static_cast<uint32_t>((a << 8) | b) : static_cast<uint32_t>((b << 8) | a);
    };
    for (size_t i = 0; i < s.size(); i += 2) {
        uint32_t cp = unit(i);
        if (cp >= 0xD800 && cp < 0xDC00) {
            if (i + 4 > s.size()) return false;
            uint32_t lo = unit(i + 2);
            if (lo < 0xDC00 || lo >= 0xE000) return false;
            cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
            i += 2;
        } else if (cp >= 0xDC00 && cp < 0xE000) {
            return false;
        }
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
    return true;
}

bool isAscii(std::string_view s) {
    for (char ch : s)
        if (static_cast<unsigned char>(ch) >= 0x80) return false;
    return true;
}

void asciiMember(record::TreeBuilder& b, std::string_view name, const std::string& text) {
    if (isAscii(text)) {
        b.string(name, text);
    } else {
        b.null(name);
        b.string(std::string(name) + "Hex", hex(text.substr(0, static_cast<size_t>(kMaxHexBytes))));
        b.string(std::string(name) + "Error", "notAscii");
    }
}

std::string legacyMember(Ctx& c, record::TreeBuilder& b, std::string_view name,
                         const std::string& text, uint64_t offset, std::string_view field) {
    if (!c.legacyOn()) {
        asciiMember(b, name, text);
        return isAscii(text) ? text : std::string();
    }
    std::string v = c.legacy(text, offset, field);
    b.string(name, v);
    return v;
}

std::string trimEnd(std::string s, bool spaces) {
    // A field padded with NULs: what's before the first NUL
    size_t z = s.find('\0');
    if (z != std::string::npos) s.resize(z);
    while (spaces && !s.empty() && s.back() == ' ') s.pop_back();
    return s;
}

const char* pictureTypeName(uint64_t t) {
    static const char* const names[] = {"Other",
                                        "32x32 pixels file icon (PNG only)",
                                        "Other file icon",
                                        "Cover (front)",
                                        "Cover (back)",
                                        "Leaflet page",
                                        "Media (e.g. label side of CD)",
                                        "Lead artist/lead performer/soloist",
                                        "Artist/performer",
                                        "Conductor",
                                        "Band/Orchestra",
                                        "Composer",
                                        "Lyricist/text writer",
                                        "Recording Location",
                                        "During recording",
                                        "During performance",
                                        "Movie/video screen capture",
                                        "A bright coloured fish",
                                        "Illustration",
                                        "Band/artist logotype",
                                        "Publisher/Studio logotype"};
    return t < sizeof names / sizeof names[0] ? names[t] : nullptr;
}

const char* genreName(uint64_t g) {
    // ID3v2.3's appendix A: ID3v1's 0 to 79, then Winamp's extensions to 125
    static const char* const names[] = {"Blues",
                                        "Classic Rock",
                                        "Country",
                                        "Dance",
                                        "Disco",
                                        "Funk",
                                        "Grunge",
                                        "Hip-Hop",
                                        "Jazz",
                                        "Metal",
                                        "New Age",
                                        "Oldies",
                                        "Other",
                                        "Pop",
                                        "R&B",
                                        "Rap",
                                        "Reggae",
                                        "Rock",
                                        "Techno",
                                        "Industrial",
                                        "Alternative",
                                        "Ska",
                                        "Death Metal",
                                        "Pranks",
                                        "Soundtrack",
                                        "Euro-Techno",
                                        "Ambient",
                                        "Trip-Hop",
                                        "Vocal",
                                        "Jazz+Funk",
                                        "Fusion",
                                        "Trance",
                                        "Classical",
                                        "Instrumental",
                                        "Acid",
                                        "House",
                                        "Game",
                                        "Sound Clip",
                                        "Gospel",
                                        "Noise",
                                        "AlternRock",
                                        "Bass",
                                        "Soul",
                                        "Punk",
                                        "Space",
                                        "Meditative",
                                        "Instrumental Pop",
                                        "Instrumental Rock",
                                        "Ethnic",
                                        "Gothic",
                                        "Darkwave",
                                        "Techno-Industrial",
                                        "Electronic",
                                        "Pop-Folk",
                                        "Eurodance",
                                        "Dream",
                                        "Southern Rock",
                                        "Comedy",
                                        "Cult",
                                        "Gangsta",
                                        "Top 40",
                                        "Christian Rap",
                                        "Pop/Funk",
                                        "Jungle",
                                        "Native American",
                                        "Cabaret",
                                        "New Wave",
                                        "Psychadelic",
                                        "Rave",
                                        "Showtunes",
                                        "Trailer",
                                        "Lo-Fi",
                                        "Tribal",
                                        "Acid Punk",
                                        "Acid Jazz",
                                        "Polka",
                                        "Retro",
                                        "Musical",
                                        "Rock & Roll",
                                        "Hard Rock",
                                        "Folk",
                                        "Folk-Rock",
                                        "National Folk",
                                        "Swing",
                                        "Fast Fusion",
                                        "Bebob",
                                        "Latin",
                                        "Revival",
                                        "Celtic",
                                        "Bluegrass",
                                        "Avantgarde",
                                        "Gothic Rock",
                                        "Progressive Rock",
                                        "Psychedelic Rock",
                                        "Symphonic Rock",
                                        "Slow Rock",
                                        "Big Band",
                                        "Chorus",
                                        "Easy Listening",
                                        "Acoustic",
                                        "Humour",
                                        "Speech",
                                        "Chanson",
                                        "Opera",
                                        "Chamber Music",
                                        "Sonata",
                                        "Symphony",
                                        "Booty Bass",
                                        "Primus",
                                        "Porn Groove",
                                        "Satire",
                                        "Slow Jam",
                                        "Club",
                                        "Tango",
                                        "Samba",
                                        "Folklore",
                                        "Ballad",
                                        "Power Ballad",
                                        "Rhythmic Soul",
                                        "Freestyle",
                                        "Duet",
                                        "Punk Rock",
                                        "Drum Solo",
                                        "A capella",
                                        "Euro-House",
                                        "Dance Hall"};
    static_assert(sizeof names / sizeof names[0] == 126, "0 to 125");
    return g < sizeof names / sizeof names[0] ? names[g] : nullptr;
}

// ---- video's helpers (task 158) ----------------------------------------------------------------

std::string isoDate(int64_t seconds, uint32_t nanos) {
    // Howard Hinnant's civil_from_days: the proleptic Gregorian calendar
    int64_t days = seconds >= 0 ? seconds / 86400 : (seconds - 86399) / 86400;
    int64_t secs = seconds - days * 86400;
    int64_t z = days + 719468;
    int64_t era = (z >= 0 ? z : z - 146096) / 146097;
    int64_t doe = z - era * 146097;
    int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    int64_t y = yoe + era * 400;
    int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    int64_t mp = (5 * doy + 2) / 153;
    int64_t d = doy - (153 * mp + 2) / 5 + 1;
    int64_t m = mp < 10 ? mp + 3 : mp - 9;
    if (m <= 2) ++y;
    if (y < 1 || y > 9999) return "";
    char buf[48];
    std::snprintf(buf, sizeof buf, "%04d-%02d-%02dT%02d:%02d:%02d", static_cast<int>(y),
                  static_cast<int>(m), static_cast<int>(d), static_cast<int>(secs / 3600),
                  static_cast<int>(secs / 60 % 60), static_cast<int>(secs % 60));
    std::string out = buf;
    if (nanos) {
        char f[16];
        std::snprintf(f, sizeof f, ".%09u", static_cast<unsigned>(nanos));
        std::string frac = f;
        while (frac.back() == '0') frac.pop_back();
        out += frac;
    }
    return out + "Z";
}

const char* primariesName(uint64_t v) {
    switch (v) {
    case 1:
        return "BT.709";
    case 2:
        return "unspecified";
    case 4:
        return "BT.470 System M";
    case 5:
        return "BT.470 System B, G (BT.601 625)";
    case 6:
        return "SMPTE 170M (BT.601 525)";
    case 7:
        return "SMPTE 240M";
    case 8:
        return "Generic film";
    case 9:
        return "BT.2020";
    case 10:
        return "SMPTE ST 428-1 (XYZ)";
    case 11:
        return "SMPTE RP 431-2 (DCI-P3)";
    case 12:
        return "SMPTE EG 432-1 (Display P3)";
    case 22:
        return "EBU Tech 3213-E";
    }
    return nullptr;
}

const char* transferName(uint64_t v) {
    switch (v) {
    case 1:
        return "BT.709";
    case 2:
        return "unspecified";
    case 4:
        return "BT.470 System M (gamma 2.2)";
    case 5:
        return "BT.470 System B, G (gamma 2.8)";
    case 6:
        return "SMPTE 170M (BT.601)";
    case 7:
        return "SMPTE 240M";
    case 8:
        return "Linear";
    case 9:
        return "Logarithmic (100:1)";
    case 10:
        return "Logarithmic (316.22777:1)";
    case 11:
        return "IEC 61966-2-4 (xvYCC)";
    case 12:
        return "BT.1361";
    case 13:
        return "IEC 61966-2-1 (sRGB)";
    case 14:
        return "BT.2020 (10-bit)";
    case 15:
        return "BT.2020 (12-bit)";
    case 16:
        return "SMPTE ST 2084 (PQ)";
    case 17:
        return "SMPTE ST 428-1";
    case 18:
        return "ARIB STD-B67 (HLG)";
    }
    return nullptr;
}

const char* matrixName(uint64_t v) {
    switch (v) {
    case 0:
        return "Identity (RGB)";
    case 1:
        return "BT.709";
    case 2:
        return "unspecified";
    case 4:
        return "FCC 73.682";
    case 5:
        return "BT.470 System B, G (BT.601 625)";
    case 6:
        return "SMPTE 170M (BT.601 525)";
    case 7:
        return "SMPTE 240M";
    case 8:
        return "YCgCo";
    case 9:
        return "BT.2020 non-constant luminance";
    case 10:
        return "BT.2020 constant luminance";
    case 11:
        return "SMPTE ST 2085";
    case 12:
        return "Chromaticity-derived non-constant luminance";
    case 13:
        return "Chromaticity-derived constant luminance";
    case 14:
        return "ICtCp";
    }
    return nullptr;
}

bool exactRatio(double d, uint64_t mul, uint64_t div, uint64_t& num, uint64_t& den) {
    if (!(d >= 0) || div == 0) return false;
    uint64_t bits;
    std::memcpy(&bits, &d, 8);
    int exp = static_cast<int>((bits >> 52) & 0x7FF);
    uint64_t mant = bits & ((uint64_t{1} << 52) - 1);
    if (exp == 0x7FF) return false;
    if (exp)
        mant |= uint64_t{1} << 52;
    else
        exp = 1;
    int e2 = exp - 1075; // d = mant × 2^e2, mant odd below
    if (mant == 0 || mul == 0) {
        num = 0;
        den = 1;
        return true;
    }
    while (!(mant & 1)) {
        mant >>= 1;
        ++e2;
    }
    // mant × mul / div × 2^e2, each pair reduced before it's multiplied
    reduce(mul, div);
    uint64_t m = mant;
    reduce(m, div);
    if (!mul64(m, mul, num)) return false;
    den = div;
    for (; e2 > 0; --e2) {
        if (den % 2 == 0) {
            den >>= 1;
        } else {
            if (num > UINT64_MAX / 2) return false;
            num <<= 1;
        }
    }
    for (; e2 < 0; ++e2) {
        if (num % 2 == 0) {
            num >>= 1;
        } else {
            if (den > UINT64_MAX / 2) return false;
            den <<= 1;
        }
    }
    return true;
}

void signedRationalMember(record::TreeBuilder& b, std::string_view name, int64_t num,
                          uint64_t den) {
    b.beginObject(name);
    b.integer("num", num);
    b.number("den", den);
    std::string d = exactDecimal(num, den);
    if (!d.empty()) b.numberText("decimal", d, d.find('.') == std::string::npos);
    b.end();
}

namespace {

// ISO 6709's part: a sign, then `whole` digits of degrees (2 or 3), or with minutes (+2) or
// minutes and seconds (+4), and a fraction of the last. Its value in degrees: as the stated
// decimal when it's degrees (its digits kept, its leading zeros and + off), else computed.
// `angle` false: an altitude, any digits
bool iso6709Part(const std::string& s, size_t& at, int whole, bool angle, std::string& out) {
    if (at >= s.size() || (s[at] != '+' && s[at] != '-')) return false;
    bool neg = s[at] == '-';
    size_t from = ++at;
    while (at < s.size() && s[at] >= '0' && s[at] <= '9') ++at;
    size_t digits = at - from;
    size_t fracAt = at;
    if (at < s.size() && s[at] == '.') {
        ++at;
        size_t f = at;
        while (at < s.size() && s[at] >= '0' && s[at] <= '9') ++at;
        if (at == f) return false;
    }
    if (digits == 0) return false;
    std::string intPart = s.substr(from, digits), frac = s.substr(fracAt, at - fracAt);
    const size_t w = static_cast<size_t>(whole);
    if (!angle || digits == w) {
        size_t z = 0;
        while (z + 1 < intPart.size() && intPart[z] == '0') ++z;
        std::string v = intPart.substr(z) + frac;
        bool zero = v.find_first_not_of("0.") == std::string::npos;
        out = (neg && !zero ? "-" : "") + v;
        return true;
    }
    if (digits != w + 2 && digits != w + 4) return false;
    // Degrees, minutes (and seconds): a value computed, as Exif's GPS is
    double deg = std::stod(intPart.substr(0, w));
    double min = std::stod(intPart.substr(w, 2) + (digits == w + 2 ? frac : ""));
    double sec = digits == w + 4 ? std::stod(intPart.substr(w + 2) + frac) : 0;
    if (min >= 60 || sec >= 60) return false;
    double v = deg + min / 60 + sec / 3600;
    out = jsonDouble(neg ? -v : v);
    return !out.empty();
}

} // namespace

void iso6709(Ctx& c, const std::string& s, uint64_t offset, const std::string& source) {
    if (c.hasGps) return;
    size_t at = 0;
    std::string lat, lon, alt;
    bool ok = iso6709Part(s, at, 2, true, lat) && iso6709Part(s, at, 3, true, lon);
    if (ok && at < s.size() && (s[at] == '+' || s[at] == '-'))
        ok = iso6709Part(s, at, 0, false, alt);
    // Then a CRS, or nothing, and the terminator
    if (ok && s.compare(at, 3, "CRS") == 0) {
        size_t slash = s.find('/', at);
        at = slash == std::string::npos ? s.size() : slash;
    }
    ok = ok && at + 1 == s.size() && s[at] == '/';
    if (!ok) {
        c.say("iso6709", offset, "The location at {} isn't an ISO 6709 point: \"{}\"",
              {offset, cutUtf8(s, 64)});
        return;
    }
    c.hasGps = true;
    Gps& g = c.gps;
    g.hasLatitude = g.hasLongitude = true;
    g.latitude = lat;
    g.longitude = lon;
    if (!alt.empty()) {
        g.hasAltitude = true;
        g.altitude = alt;
    }
    g.source = source;
    g.text = s;
}

// ---- Detect ------------------------------------------------------------------------------------

namespace {

bool brandIn(const std::vector<std::string>& brands, std::initializer_list<const char*> set) {
    for (auto& b : brands)
        for (const char* s : set)
            if (b == s) return true;
    return false;
}

} // namespace

Detected detect(const Rope& in) {
    Detected d;
    uint8_t h[32] = {};
    uint64_t n = std::min<uint64_t>(in.size(), sizeof h);
    if (n) in.read(0, static_cast<size_t>(n), h);
    auto is = [&](size_t at, const char* s, size_t len) {
        return n >= at + len && std::memcmp(h + at, s, len) == 0;
    };
    auto set = [&](Format f, const char* w) {
        d.found = true;
        d.format = f;
        d.word = w;
        return d;
    };
    if (n >= 3 && h[0] == 0xFF && h[1] == 0xD8 && h[2] == 0xFF) return set(Format::Jpeg, "jpeg");
    if (is(0, "\x89PNG\r\n\x1A\n", 8) && is(12, "IHDR", 4)) return set(Format::Png, "png");
    if (is(0, "GIF87a", 6) || is(0, "GIF89a", 6)) return set(Format::Gif, "gif");
    if (is(0, "RIFF", 4) && is(8, "WEBP", 4)) return set(Format::Webp, "webp");
    if (is(0, "II*\0", 4) || is(0, "MM\0*", 4) || is(0, "II+\0", 4) || is(0, "MM\0+", 4))
        return set(Format::Tiff, "tiff");
    if (is(0, "BM", 2) && n >= 18) {
        uint32_t dib = le32(h + 14);
        if (dib == 12 || dib == 40 || dib == 52 || dib == 56 || dib == 64 || dib == 108 ||
            dib == 124)
            return set(Format::Bmp, "bmp");
    }
    if (is(4, "ftyp", 4) && n >= 16) {
        uint64_t size = be32(h);
        uint64_t head = 8;
        if (size == 1) {
            uint8_t l[8];
            if (in.size() < 16) return d;
            in.read(8, 8, l);
            size = be64(l);
            head = 16;
        } else if (size == 0) {
            size = in.size();
        }
        size = std::min<uint64_t>({size, in.size(), 4096});
        if (size < head + 8) return d;
        std::vector<uint8_t> box(static_cast<size_t>(size));
        in.read(0, box.size(), box.data());
        std::vector<std::string> brands;
        brands.emplace_back(reinterpret_cast<const char*>(box.data() + head), 4);
        for (uint64_t at = head + 8; at + 4 <= size; at += 4)
            brands.emplace_back(reinterpret_cast<const char*>(box.data() + at), 4);
        if (brandIn(brands, {"avif", "avis", "avio"})) return set(Format::Heif, "avif");
        if (brandIn(brands, {"heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"}))
            return set(Format::Heif, "heic");
        if (brandIn(brands, {"mif1", "mif2", "msf1"})) return set(Format::Heif, "heif");
        // Task 157: M4A by its brands
        if (brandIn(brands, {"M4A ", "M4B ", "M4P "})) return set(Format::M4a, "m4a");
        // Task 158: the major brand, else the first compatible one, that names a movie: QuickTime,
        // 3GPP2, 3GPP, or MP4's (an MP4 with audio tracks only is an M4A, moov read: 157's rule)
        for (auto& b : brands) {
            if (b == "qt  ") return set(Format::Mp4, "mov");
            if (b.compare(0, 3, "3g2") == 0) return set(Format::Mp4, "3g2");
            if (b.compare(0, 3, "3gp") == 0 || b.compare(0, 3, "3gr") == 0 ||
                b.compare(0, 3, "3gs") == 0 || b.compare(0, 3, "3ge") == 0 ||
                b.compare(0, 3, "3gh") == 0 || b.compare(0, 3, "3gm") == 0 ||
                b.compare(0, 3, "3gt") == 0)
                return set(Format::Mp4, "3gp");
            static const char* const mp4[] = {"mp41", "mp42", "isom", "iso2", "iso3", "iso4",
                                              "iso5", "iso6", "iso7", "iso8", "iso9", "avc1",
                                              "dash", "msdh", "msix", "M4V ", "M4VH", "M4VP",
                                              "mp71", "f4v ", "cmfc", "cmf2", "MSNV", "XAVC"};
            for (const char* m : mp4)
                if (b == m) {
                    Bytes bytes(in);
                    return mp4TrackKinds(bytes) == 1 ? set(Format::M4a, "m4a")
                                                     : set(Format::Mp4, "mp4");
                }
        }
        return d;
    }
    // Task 158: QuickTime without ftyp: a first box of moov, mdat, wide, free or skip, and a moov
    // among the top-level boxes
    if (n >= 8 && (is(4, "moov", 4) || is(4, "mdat", 4) || is(4, "wide", 4) || is(4, "free", 4) ||
                   is(4, "skip", 4))) {
        Bytes bytes(in);
        if (hasMoov(bytes)) return set(Format::Mp4, "mov");
    }
    // Task 158: Matroska and WebM: the EBML header, its DocType
    if (n >= 4 && h[0] == 0x1A && h[1] == 0x45 && h[2] == 0xDF && h[3] == 0xA3) {
        std::string type = ebmlDocType(in);
        if (type == "matroska") return set(Format::Matroska, "mkv");
        if (type == "webm") return set(Format::Matroska, "webm");
        return d;
    }
    if (is(0, "RIFF", 4) && is(8, "AVI ", 4)) return set(Format::Avi, "avi");
    if (is(0, "FLV", 3) && n >= 4 && h[3] == 1) return set(Format::Flv, "flv");
    // Task 161: ASF's Header Object GUID; WMV or WMA by its stream types
    static const uint8_t kAsf[16] = {0x30, 0x26, 0xB2, 0x75, 0x8E, 0x66, 0xCF, 0x11,
                                     0xA6, 0xD9, 0x00, 0xAA, 0x00, 0x62, 0xCE, 0x6C};
    if (n >= 16 && std::memcmp(h, kAsf, 16) == 0) {
        Bytes bytes(in);
        d.found = true;
        d.format = Format::Asf;
        d.word = asfWord(bytes);
        return d;
    }
    // Task 157: audio
    if (is(0, "ID3", 3) && n >= 10 && h[3] >= 2 && h[3] <= 4 && h[4] != 0xFF &&
        !((h[6] | h[7] | h[8] | h[9]) & 0x80)) {
        // What follows the tag: FLAC's signature makes it a FLAC with an ID3 tag before it
        uint64_t size =
            10 + ((uint64_t{h[6]} << 21) | (uint64_t{h[7]} << 14) | (uint64_t{h[8]} << 7) | h[9]);
        if (h[3] == 4 && (h[5] & 0x10)) size += 10;
        uint8_t f[4];
        if (size + 4 <= in.size()) {
            in.read(size, 4, f);
            if (std::memcmp(f, "fLaC", 4) == 0) return set(Format::Flac, "flac");
        }
        return set(Format::Mp3, "mp3");
    }
    if (is(0, "fLaC", 4)) return set(Format::Flac, "flac");
    if (is(0, "OggS", 4) && n >= 5 && h[4] == 0) return set(Format::Ogg, "ogg");
    if ((is(0, "RIFF", 4) || is(0, "RF64", 4) || is(0, "BW64", 4)) && is(8, "WAVE", 4))
        return set(Format::Wav, "wav");
    if (is(0, "FORM", 4) && (is(8, "AIFF", 4) || is(8, "AIFC", 4)))
        return set(Format::Aiff, "aiff");
    MpegHeader a, b;
    if (n >= 4 && mpegHeader(h, a) && a.frameSize && a.frameSize + 4 <= in.size()) {
        uint8_t f[4];
        in.read(a.frameSize, 4, f);
        if (mpegHeader(f, b) && sameStream(a, b)) return set(Format::Mp3, "mp3");
    }
    return d;
}

const char* formatTitle(Format f) {
    switch (f) {
    case Format::Jpeg:
        return "JPEG";
    case Format::Png:
        return "PNG";
    case Format::Gif:
        return "GIF";
    case Format::Webp:
        return "WebP";
    case Format::Tiff:
        return "TIFF";
    case Format::Bmp:
        return "BMP";
    case Format::Heif:
        return "HEIC or AVIF";
    case Format::Mp3:
        return "MP3";
    case Format::Flac:
        return "FLAC";
    case Format::Ogg:
        return "Ogg";
    case Format::Wav:
        return "WAV";
    case Format::Aiff:
        return "AIFF";
    case Format::M4a:
        return "M4A";
    case Format::Mp4:
        return "MP4, MOV or 3GP";
    case Format::Matroska:
        return "Matroska or WebM";
    case Format::Avi:
        return "AVI";
    case Format::Flv:
        return "FLV";
    case Format::Asf:
        return "ASF, WMV or WMA";
    }
    return "";
}

std::string headHex(const Rope& in) {
    uint8_t h[8];
    size_t n = static_cast<size_t>(std::min<uint64_t>(in.size(), 8));
    if (n) in.read(0, n, h);
    return spacedHex(h, n);
}

// ---- the context -------------------------------------------------------------------------------

Ctx::Ctx(const Rope& r, record::TreeRecord& record, const Options& o)
    : in(r), rec(record), opt(o) {}

namespace {

// A legacy decoder's sink (task 159): UTF-8 out, each error unit U+FFFD and its offset kept
struct LegacySink {
    std::string* out;
    std::vector<std::pair<uint64_t, std::string>>* errors; // (its first byte's index, its hex)
    void codePoint(uint32_t cp) {
        uint8_t b[4];
        out->append(reinterpret_cast<const char*>(b), text::utf8Of(cp, b));
    }
    void invalid(const uint8_t* p, size_t n, uint64_t off) {
        codePoint(0xFFFD);
        if (errors->size() < 16) errors->push_back({off, spacedHex(p, n)});
    }
};

// An encoding's name in words: "Windows-1253" for "Greek (Windows-1253)"
std::string encodingWord(const text::Encoding& e) {
    std::string n = e.name;
    size_t open = n.rfind('('), close = n.rfind(')');
    if (open != std::string::npos && close != std::string::npos && close > open + 1)
        return n.substr(open + 1, close - open - 1);
    return n;
}

} // namespace

std::string Ctx::legacy(std::string_view bytes, uint64_t offset, std::string_view field,
                        const Src* s, uint64_t pos) {
    std::string out;
    std::vector<std::pair<uint64_t, std::string>> errors;
    LegacySink sink{&out, &errors};
    text::Decoder d(*opt.textEncoding);
    d.push(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size(), sink);
    d.end(sink);
    for (auto& [i, h] : errors) {
        uint64_t at = s ? (s->plain(pos + i, 1) ? s->at(pos + i) : s->at(pos)) : offset + i;
        say("textEncoding", at, "The {} at {}: {} isn't {} text, read as U+FFFD",
            {std::string(field), at, h, encodingWord(*opt.textEncoding)});
    }
    return out;
}

void Ctx::count(uint64_t n) {
    uint64_t before = entries_;
    entries_ += n;
    if (entries_ > opt.maxEntries) throw LimitReached(opt.maxEntries);
    if (opt.checkCancel && (before >> 8) != (entries_ >> 8)) opt.checkCancel();
}

void Ctx::warn(std::string code, uint64_t offset, std::string text) {
    if (warnings.size() >= kMaxWarnings) {
        ++warningsMore;
        return;
    }
    warnings.push_back({std::move(code), offset, std::move(text)});
}

void Ctx::say(std::string_view code, uint64_t offset, const char* words,
              std::initializer_list<Arg> args) {
    if (warnings.size() >= kMaxWarnings) {
        ++warningsMore;
        return;
    }
    std::string out;
    const Arg* a = args.begin();
    for (const char* p = words; *p; ++p) {
        bool group = p[0] == '{' && p[1] == ',' && p[2] == '}';
        if ((p[0] == '{' && p[1] == '}') || group) {
            if (a != args.end()) {
                switch (a->kind) {
                case Arg::Text:
                    out.append(a->text);
                    break;
                case Arg::Char:
                    out += a->ch;
                    break;
                case Arg::Unsigned:
                    out += group ? grouped(a->u) : std::to_string(a->u);
                    break;
                case Arg::Signed:
                    out += std::to_string(a->i);
                    break;
                }
                ++a;
            }
            p += group ? 2 : 1;
        } else {
            out += *p;
        }
    }
    warnings.push_back({std::string(code), offset, std::move(out)});
}

std::string Ctx::capText(const std::string& s, size_t max, uint64_t offset,
                         const std::string& where) {
    if (s.size() <= max) return s;
    warn("textCut", offset,
         where + " is " + grouped(s.size()) + " bytes long: the record keeps its first " +
             grouped(max));
    return cutUtf8(s, max);
}

void Ctx::noteSource(const std::string& s) {
    if (std::find(tagSources_.begin(), tagSources_.end(), s) == tagSources_.end())
        tagSources_.push_back(s);
}

void Ctx::tag(std::string source, std::string name, std::string text) {
    noteSource(source);
    for (auto& t : tags)
        if (t.source == source && t.name == name) return;
    Tag t;
    t.source = std::move(source);
    t.name = std::move(name);
    t.text = std::move(text);
    tags.push_back(std::move(t));
}

void Ctx::tagNumber(std::string source, std::string name, int64_t n) {
    noteSource(source);
    for (auto& t : tags)
        if (t.source == source && t.name == name) return;
    Tag t;
    t.source = std::move(source);
    t.name = std::move(name);
    t.isNumber = true;
    t.number = n;
    tags.push_back(std::move(t));
}

void Ctx::picture(uint64_t offset, uint64_t size, std::string kind, std::string source,
                  std::string type) {
    if (pictures.size() >= kMaxPictures) return;
    pictures.push_back({offset, size, std::move(kind), std::move(source), std::move(type)});
}

void Ctx::tagJoin(const std::string& source, const std::string& name, const std::string& text) {
    noteSource(source);
    for (auto& t : tags)
        if (t.source == source && t.name == name && !t.isNumber) {
            t.text += "; ";
            t.text += text;
            return;
        }
    tag(source, name, text);
}

std::string Ctx::freshSource(const std::string& base) {
    auto used = [&](const std::string& s) {
        return std::find(tagSources_.begin(), tagSources_.end(), s) != tagSources_.end();
    };
    if (!used(base)) return base;
    for (int k = 2;; ++k) {
        std::string s = base + "-" + std::to_string(k);
        if (!used(s)) return s;
    }
}

record::TreeBuilder& Ctx::tagMember(const std::string& source, const char* name, bool array) {
    noteSource(source);
    for (auto& m : tagMembers_)
        if (m.source == source && m.name == name) return *m.b;
    TagMember m{source, name, std::make_unique<record::TreeBuilder>(rec)};
    m.b->beginDetached(name, array);
    tagMembers_.push_back(std::move(m));
    return *tagMembers_.back().b;
}

Ctx::AudioPic* Ctx::audioPicture(uint64_t offset, uint64_t size, std::string source,
                                 std::string type) {
    if (pictures.size() >= kMaxPictures) return nullptr;
    audioPics.resize(pictures.size());
    picture(offset, size, "picture", std::move(source), std::move(type));
    audioPics.emplace_back();
    return &audioPics.back();
}

void Ctx::duration(uint64_t num, uint64_t den, std::string from) {
    if (hasDuration || den == 0) return;
    hasDuration = true;
    durationNum = num;
    durationDen = den;
    durationFrom = std::move(from);
}

record::TreeBuilder& Ctx::streams() {
    if (!streams_) {
        streams_ = std::make_unique<record::TreeBuilder>(rec);
        streams_->beginDetached("streams", true);
    }
    return *streams_;
}

record::TreeBuilder& Ctx::chapters() {
    if (!chapters_) {
        chapters_ = std::make_unique<record::TreeBuilder>(rec);
        chapters_->beginDetached("chapters", true);
    }
    return *chapters_;
}

record::TreeBuilder& Ctx::structure() {
    if (!structure_) {
        structure_ = std::make_unique<record::TreeBuilder>(rec);
        structure_->beginDetached("structure", true);
    }
    return *structure_;
}

record::TreeBuilder& Ctx::exif() {
    if (!exif_) {
        exif_ = std::make_unique<record::TreeBuilder>(rec);
        exif_->beginDetached("exif", false);
    }
    return *exif_;
}

record::TreeBuilder& Ctx::iptc() {
    if (!iptc_) {
        iptc_ = std::make_unique<record::TreeBuilder>(rec);
        iptc_->beginDetached("iptc", true);
    }
    return *iptc_;
}

record::TreeBuilder& Ctx::comments() {
    if (!comments_) {
        comments_ = std::make_unique<record::TreeBuilder>(rec);
        comments_->beginDetached("comments", true);
    }
    return *comments_;
}

record::TreeBuilder& Ctx::details() {
    if (!details_) {
        details_ = std::make_unique<record::TreeBuilder>(rec);
        details_->beginDetached(word, false);
    }
    return *details_;
}

void Ctx::node(const std::string& name, uint64_t offset, uint64_t size) {
    auto& s = structure();
    s.objectAt(offset, size);
    s.string("name", name);
    s.number("offset", offset);
    s.number("size", size);
    s.end();
}

void Ctx::openNode(const std::string& name, uint64_t offset, uint64_t size) {
    auto& s = structure();
    s.objectAt(offset, size);
    s.string("name", name);
    s.number("offset", offset);
    s.number("size", size);
    s.beginArray("children");
}

void Ctx::closeNode() {
    auto& s = structure();
    s.end();
    s.end();
}

void Ctx::write(ChunkSink& out) {
    // The extended XMP first: its tags go into tags. Its parts must tile [0, fullLength) exactly,
    // in their offsets' order
    int extState = 0; // 1 read, 2 not UTF-8, 3 its parts don't make it
    std::string extText;
    if (xmp.present && !xmp.guid.empty()) {
        auto parts = xmp.extended;
        insertionSort(parts, [](const auto& x, const auto& y) { return x.first < y.first; });
        uint64_t at = 0;
        bool whole = !parts.empty() && xmp.fullLength <= kMaxXmp;
        for (auto& p : parts) {
            if (!whole || p.first != at) {
                whole = false;
                break;
            }
            at += p.second.second;
        }
        if (whole && at != xmp.fullLength) whole = false;
        uint64_t first = parts.empty() ? xmp.offset : parts.front().second.first;
        if (whole) {
            extText.reserve(static_cast<size_t>(xmp.fullLength));
            for (auto& p : parts)
                extText += in.str(p.second.first, static_cast<size_t>(p.second.second));
            if (record::validUtf8(extText)) {
                extState = 1;
                readXmpTags(*this, extText, first);
            } else {
                extState = 2;
                extText.clear();
                warn("xmpNotUtf8", first,
                     "The extended XMP packet isn't UTF-8: its text is left out");
            }
        } else {
            extState = 3;
            warn("xmpExtendedParts", first,
                 "The extended XMP's parts don't make its " + grouped(xmp.fullLength) +
                     " bytes, each once: its text is left out");
        }
    }
    record::TreeBuilder root(rec);
    root.beginRoot(0, in.size());
    root.string("format", word);
    if (!mime.empty()) root.string("mime", mime);
    if (!raw.empty()) root.string("raw", raw);
    // Task 159: the Text encoding chosen, when it isn't the specifications'
    if (opt.textEncoding) root.string("textEncoding", opt.textEncoding->id);
    if (image.hasWidth) root.number("width", image.width);
    if (image.hasHeight) root.number("height", image.height);
    if (!image.bitDepth.empty()) {
        if (image.bitDepth[0] == '[') {
            root.beginArray("bitDepth");
            std::string v = image.bitDepth.substr(1, image.bitDepth.size() - 2);
            size_t at = 0;
            while (at <= v.size()) {
                size_t comma = v.find(',', at);
                if (comma == std::string::npos) comma = v.size();
                root.numberText("", v.substr(at, comma - at), true);
                at = comma + 1;
            }
            root.end();
        } else {
            root.numberText("bitDepth", image.bitDepth, true);
        }
    }
    if (!image.colorKey.empty()) root.string(image.colorKey, image.colorText);
    if (image.hasFrames) root.number("frames", image.frames);
    if (!image.hasResolution && exifRes.present) {
        image.hasResolution = true;
        image.resX = exifRes.x;
        image.resY = exifRes.y;
        image.resUnit = exifRes.unit;
        image.resSource = "exif";
    }
    if (image.hasResolution) {
        root.beginObject("resolution");
        auto num = [&](const char* name, const std::string& v) {
            if (!v.empty() && v[0] == '{') {
                // {"num":n,"den":d}
                root.beginObject(name);
                auto nAt = v.find("\"num\":") + 6, nEnd = v.find(',', nAt);
                auto dAt = v.find("\"den\":") + 6, dEnd = v.find('}', dAt);
                root.numberText("num", v.substr(nAt, nEnd - nAt), true);
                root.numberText("den", v.substr(dAt, dEnd - dAt), true);
                root.end();
            } else {
                root.numberText(name, v, v.find('.') == std::string::npos);
            }
        };
        num("x", image.resX);
        num("y", image.resY);
        if (!image.resUnit.empty()) root.string("unit", image.resUnit);
        if (!image.resSource.empty()) root.string("source", image.resSource);
        root.end();
    }
    if (hasDuration) {
        rationalMember(root, "duration", durationNum, durationDen);
        root.string("durationFrom", durationFrom);
    }
    if (hasPlayed) {
        rationalMember(root, "playedDuration", playedNum, playedDen);
        root.string("playedDurationFrom", playedFrom);
    }
    if (streams_) {
        streams_->end();
        root.attach(streams_->item());
    }
    if (details_) {
        details_->end();
        root.attach(details_->item());
    }
    // tags: by source, in the order each first stated one; each source's common names, then its
    // members (an ID3 tag's header and frames)
    if (!tagSources_.empty()) {
        root.beginObject("tags");
        for (auto& s : tagSources_) {
            root.beginObject(s);
            for (auto& t : tags) {
                if (t.source != s) continue;
                if (t.isNumber)
                    root.integer(t.name, t.number);
                else
                    root.string(t.name, t.text);
            }
            for (auto& m : tagMembers_) {
                if (m.source != s) continue;
                if (!m.b->done()) m.b->end();
                root.attach(m.b->item());
            }
            root.end();
        }
        root.end();
    }
    if (exif_) {
        exif_->end();
        root.attach(exif_->item());
    }
    if (hasGps) {
        root.beginObject("gps");
        if (gps.hasLatitude) root.numberText("latitude", gps.latitude, false);
        if (gps.hasLongitude) root.numberText("longitude", gps.longitude, false);
        if (gps.hasAltitude) root.numberText("altitude", gps.altitude, false);
        if (gps.hasAltitudeRef) {
            root.number("altitudeRef", static_cast<uint64_t>(gps.altitudeRef));
            static const char* refs[] = {"above sea level", "below sea level",
                                         "above the ellipsoid", "below the ellipsoid"};
            if (gps.altitudeRef >= 0 && gps.altitudeRef < 4)
                root.string("altitudeRefMeaning", refs[gps.altitudeRef]);
        }
        if (!gps.timestamp.empty()) root.string("timestamp", gps.timestamp);
        if (!gps.date.empty()) root.string("date", gps.date);
        if (!gps.time.empty()) root.string("time", gps.time);
        if (!gps.text.empty()) root.string("text", gps.text);
        if (!gps.source.empty()) root.string("source", gps.source);
        root.end();
    }
    if (xmp.present) {
        root.beginObject("xmp");
        std::string packet =
            xmp.hasText ? xmp.text : in.str(xmp.offset, static_cast<size_t>(xmp.size));
        if (record::validUtf8(packet)) {
            root.string("text", packet);
        } else {
            root.null("text");
            warn("xmpNotUtf8", xmp.offset,
                 "The XMP packet at " + std::to_string(xmp.offset) +
                     " isn't UTF-8: its text is left out (its bytes are at start and end)");
        }
        root.number("start", xmp.offset);
        root.number("end", xmp.offset + xmp.size);
        root.string("source", xmp.source);
        if (!xmp.guid.empty()) {
            root.beginObject("extended");
            root.string("guid", xmp.guid);
            root.number("size", xmp.fullLength);
            root.number("parts", xmp.extended.size());
            if (extState == 1)
                root.string("text", extText);
            else
                root.null("text");
            root.end();
        }
        root.end();
    }
    if (iptc_) {
        iptc_->end();
        root.attach(iptc_->item());
    }
    if (icc.present) {
        root.beginObject("icc");
        root.number("start", icc.offset);
        root.number("end", icc.offset + icc.size);
        root.number("size", icc.profileSize);
        if (icc.parts > 1) root.number("parts", static_cast<uint64_t>(icc.parts));
        if (icc.hasDescription) root.string("description", icc.description);
        root.string("source", icc.source);
        root.end();
    }
    if (comments_) {
        comments_->end();
        root.attach(comments_->item());
    }
    if (chapters_) {
        chapters_->end();
        root.attach(chapters_->item());
    }
    if (!pictures.empty()) {
        root.beginArray("pictures");
        for (size_t i = 0; i < pictures.size(); ++i) {
            auto& p = pictures[i];
            root.objectAt(p.offset, p.size);
            root.string("kind", p.kind);
            root.string("source", p.source);
            if (!p.mime.empty()) root.string("mime", p.mime);
            const AudioPic* a =
                i < audioPics.size() && p.kind == "picture" ? &audioPics[i] : nullptr;
            if (a) {
                if (a->type >= 0) {
                    root.number("type", static_cast<uint64_t>(a->type));
                    if (const char* w = pictureTypeName(static_cast<uint64_t>(a->type)))
                        root.string("typeName", w);
                }
                if (a->hasDescription) root.string("description", a->description);
                if (a->hasDims) {
                    root.number("width", a->width);
                    root.number("height", a->height);
                    root.number("depth", a->depth);
                    root.number("colors", a->colors);
                }
            }
            root.number("offset", p.offset);
            root.number("size", p.size);
            if (a && !a->decoded.empty()) {
                root.string("decoded", a->decoded);
                root.number("decodedSize", a->bytes.size());
            }
            root.end();
        }
        root.end();
    }
    structure();
    structure_->end();
    root.attach(structure_->item());
    // The warnings last: writing the XMP above may add one
    if (!warnings.empty()) {
        root.beginArray("warnings");
        for (auto& w : warnings) {
            root.beginObject("");
            root.string("code", w.code);
            root.number("offset", w.offset);
            root.string("text", w.text);
            root.end();
        }
        root.end();
        if (warningsMore) root.number("warningsMore", warningsMore);
    }
    root.end();
    rec.finish(out, root.item());
}

// ---- the op's entry ----------------------------------------------------------------------------

Result parse(Format format, const Rope& in, Store& store, uint64_t budget, ChunkSink& out,
             const Options& o) {
    record::TreeRecord rec(store, in, budget);
    Ctx c(in, rec, o);
    Detected d = detect(in);
    c.word = d.found && d.format == format ? d.word : "";
    // M4A and the movies are one family (task 158): either chosen reads the other, by its word
    bool movie = [](Format f) { return f == Format::M4a || f == Format::Mp4; }(format);
    if (d.found && movie && (d.format == Format::M4a || d.format == Format::Mp4)) c.word = d.word;
    switch (format) {
    case Format::Jpeg:
        c.word = "jpeg";
        c.mime = "image/jpeg";
        parseJpeg(c);
        break;
    case Format::Png:
        c.word = "png";
        c.mime = "image/png";
        parsePng(c);
        break;
    case Format::Gif:
        c.word = "gif";
        c.mime = "image/gif";
        parseGif(c);
        break;
    case Format::Webp:
        c.word = "webp";
        c.mime = "image/webp";
        parseWebp(c);
        break;
    case Format::Tiff:
        c.word = "tiff";
        c.mime = "image/tiff";
        parseTiffFile(c);
        break;
    case Format::Bmp:
        c.word = "bmp";
        c.mime = "image/bmp";
        parseBmp(c);
        break;
    case Format::Heif:
        if (c.word.empty()) c.word = "heif";
        parseHeif(c);
        break;
    case Format::Mp3:
        c.word = "mp3";
        c.mime = "audio/mpeg";
        parseMp3(c);
        break;
    case Format::Flac:
        c.word = "flac";
        c.mime = "audio/flac";
        parseFlac(c);
        break;
    case Format::Ogg:
        c.word = "ogg";
        c.mime = "audio/ogg";
        parseOgg(c);
        break;
    case Format::Wav:
        c.word = "wav";
        c.mime = "audio/wav";
        parseWav(c);
        break;
    case Format::Aiff:
        c.word = "aiff";
        c.mime = "audio/aiff";
        parseAiff(c);
        break;
    case Format::M4a:
        // m4a, or mp4 (a video track): Detect's word, or what moov says when M4A was chosen
        if (c.word.empty()) c.word = "m4a";
        parseM4a(c);
        break;
    case Format::Mp4:
        // mp4, mov, 3gp or 3g2 by Detect; an M4A chosen as a movie is an mp4
        if (c.word.empty() || c.word == "m4a") c.word = "mp4";
        parseM4a(c);
        break;
    case Format::Matroska:
        if (c.word.empty()) c.word = "mkv";
        c.mime = c.word == "webm" ? "video/webm" : "video/x-matroska";
        parseMatroska(c);
        break;
    case Format::Avi:
        c.word = "avi";
        c.mime = "video/x-msvideo";
        parseAvi(c);
        break;
    case Format::Flv:
        c.word = "flv";
        c.mime = "video/x-flv";
        parseFlv(c);
        break;
    case Format::Asf:
        // wmv, wma or asf by the streams it reads
        parseAsf(c);
        break;
    }
    c.write(out);
    Result r;
    r.format = c.word;
    for (size_t i = 0; i < c.pictures.size(); ++i) {
        auto& p = c.pictures[i];
        Picture pic;
        pic.offset = p.offset;
        pic.size = p.size;
        if (i < c.audioPics.size() && !c.audioPics[i].decoded.empty()) {
            pic.decoded = true;
            pic.bytes = std::move(c.audioPics[i].bytes);
        }
        r.pictures.push_back(std::move(pic));
    }
    r.touched = c.in.touched();
    return r;
}

} // namespace bineye::media
