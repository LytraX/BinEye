// Parse P-list's reader: plist.h says what's here.
#include "record/plist.h"

#include "core/floats.h"
#include "record/record.h"
#include "record/tree_record.h"
#include "record/xml_index.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <optional>
#include <limits>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace bineye::record::plist {
namespace {

using Values = std::vector<std::pair<std::string, std::string>>;

[[noreturn]] void fail(const char* name, Values values, bool limit = false) {
    ParseError e;
    e.name = name;
    e.values = std::move(values);
    e.limit = limit;
    throw e;
}

// A value's text as a refusal quotes it: past 64 bytes, its first 60 (whole characters) and an
// ellipsis, so a long one doesn't fill the words
std::string quoted(const std::string& t) {
    if (t.size() <= 64) return t;
    size_t n = 60;
    while (n > 0 && (static_cast<unsigned char>(t[n]) & 0xC0) == 0x80) --n;
    return t.substr(0, n) + "\xE2\x80\xA6";
}

std::string num(uint64_t n) {
    return std::to_string(n);
}

std::string hexByte(uint8_t b) {
    static const char* digits = "0123456789ABCDEF";
    return {digits[b >> 4], digits[b & 15]};
}

const char kBase64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

std::string base64(const uint8_t* p, size_t n) {
    std::string out;
    out.reserve((n + 2) / 3 * 4);
    size_t i = 0;
    for (; i + 3 <= n; i += 3) {
        uint32_t v = (uint32_t{p[i]} << 16) | (uint32_t{p[i + 1]} << 8) | p[i + 2];
        out += kBase64[v >> 18];
        out += kBase64[(v >> 12) & 63];
        out += kBase64[(v >> 6) & 63];
        out += kBase64[v & 63];
    }
    if (n - i == 1) {
        uint32_t v = uint32_t{p[i]} << 16;
        out += kBase64[v >> 18];
        out += kBase64[(v >> 12) & 63];
        out += "==";
    } else if (n - i == 2) {
        uint32_t v = (uint32_t{p[i]} << 16) | (uint32_t{p[i + 1]} << 8);
        out += kBase64[v >> 18];
        out += kBase64[(v >> 12) & 63];
        out += kBase64[(v >> 6) & 63];
        out += '=';
    }
    return out;
}

// A 128-bit unsigned integer in decimal: four 32-bit limbs, divided by 10 a digit at a time
std::string u128Text(uint64_t hi, uint64_t lo) {
    if (hi == 0) return num(lo);
    uint32_t limbs[4] = {static_cast<uint32_t>(hi >> 32), static_cast<uint32_t>(hi),
                         static_cast<uint32_t>(lo >> 32), static_cast<uint32_t>(lo)};
    std::string digits;
    for (;;) {
        bool zero = true;
        uint64_t rem = 0;
        for (uint32_t& limb : limbs) {
            uint64_t cur = (rem << 32) | limb;
            limb = static_cast<uint32_t>(cur / 10);
            rem = cur % 10;
            zero = zero && limb == 0;
        }
        digits += static_cast<char>('0' + rem);
        if (zero) break;
    }
    std::reverse(digits.begin(), digits.end());
    return digits;
}

// A real's text: the shortest that reads back as the same binary64 (as the engine writes floats);
// NaN and the infinities as YAML's words, styled kNonFinite
std::string realText(double d, uint16_t& style) {
    style = 0;
    if (std::isnan(d)) {
        style = style::kNonFinite;
        return ".nan";
    }
    if (std::isinf(d)) {
        style = style::kNonFinite;
        return d < 0 ? "-.inf" : ".inf";
    }
    return floats::shortest(d);
}

// ---- dates: seconds since 2001-01-01T00:00:00Z (CoreFoundation's absolute time) ------------

// Days since 1970-01-01 of a proleptic Gregorian date, and back (H. Hinnant's civil algorithms)
int64_t daysFromCivil(int64_t y, unsigned m, unsigned d) {
    y -= m <= 2;
    int64_t era = (y >= 0 ? y : y - 399) / 400;
    auto yoe = static_cast<unsigned>(y - era * 400);
    unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return era * 146097 + static_cast<int64_t>(doe) - 719468;
}

void civilFromDays(int64_t z, int64_t& y, unsigned& m, unsigned& d) {
    z += 719468;
    int64_t era = (z >= 0 ? z : z - 146096) / 146097;
    auto doe = static_cast<unsigned>(z - era * 146097);
    unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    y = static_cast<int64_t>(yoe) + era * 400;
    unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    unsigned mp = (5 * doy + 2) / 153;
    d = doy - (153 * mp + 2) / 5 + 1;
    m = mp < 10 ? mp + 3 : mp - 9;
    y += m <= 2;
}

const int64_t kEpoch2001 = daysFromCivil(2001, 1, 1) * 86400;
// The years a date may have: 0001 to 9999, as ISO 8601 writes them with four digits
const int64_t kFirstSecond = daysFromCivil(1, 1, 1) * 86400 - kEpoch2001;
const int64_t kLastSecond = daysFromCivil(10000, 1, 1) * 86400 - 1 - kEpoch2001;

std::string pad(int64_t v, int width) {
    std::string s = std::to_string(v);
    return std::string(s.size() < static_cast<size_t>(width) ? width - s.size() : 0, '0') + s;
}

// ISO 8601 in UTC, whole seconds (as CoreFoundation's XML writes a date): false outside the years
// 0001 to 9999, or when it isn't a number
bool isoDate(double seconds, std::string& out) {
    if (!std::isfinite(seconds)) return false;
    double whole = std::floor(seconds);
    if (whole < static_cast<double>(kFirstSecond) || whole > static_cast<double>(kLastSecond))
        return false;
    int64_t s = static_cast<int64_t>(whole) + kEpoch2001;
    int64_t days = s >= 0 ? s / 86400 : -((-s + 86399) / 86400);
    int64_t rest = s - days * 86400;
    int64_t y;
    unsigned m, d;
    civilFromDays(days, y, m, d);
    out = pad(y, 4) + "-" + pad(m, 2) + "-" + pad(d, 2) + "T" + pad(rest / 3600, 2) + ":" +
          pad(rest / 60 % 60, 2) + ":" + pad(rest % 60, 2) + "Z";
    return true;
}

void appendUtf8(std::string& out, uint32_t cp) {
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

// ---- writing the record ---------------------------------------------------------------------

// Where a value goes: the root, an array's item, or a dict's member (its name, and whether a
// later member of the same dict has that name too)
struct Place {
    enum Slot { Root, Item, Member } slot = Root;
    std::string name;
    bool shadowed = false;
};

class Writer {
public:
    Writer(TreeBuilder& b, const Options& o, uint64_t inputSize)
        : b_(b), o_(o), inputSize_(inputSize) {}

    // Every value counts against Most items, at its byte
    void count(uint64_t place) {
        if (++items_ > o_.maxItems)
            fail("limitItems", {{"limit", num(o_.maxItems)}, {"offset", num(place)}}, true);
        if ((items_ & 4095) == 0 && o_.checkCancel) o_.checkCancel();
    }

    // A container: Deepest nesting, then its item. An array's item has its bytes' range
    void begin(const Place& p, bool array, uint64_t offset, uint64_t length) {
        if (++depth_ > o_.maxDepth)
            fail("limitDepth", {{"limit", num(o_.maxDepth)}, {"offset", num(offset)}}, true);
        switch (p.slot) {
        case Place::Root:
            b_.beginRoot(0, inputSize_, array);
            break;
        case Place::Item:
            b_.mark(0, 0);
            array ? b_.arrayAt(offset, length) : b_.objectAt(offset, length);
            break;
        case Place::Member:
            b_.mark(0, p.shadowed ? kDupShadowed : 0);
            array ? b_.beginArray(p.name) : b_.beginObject(p.name);
            break;
        }
    }
    void end() {
        --depth_;
        b_.end();
    }

    void string(const Place& p, const std::string& utf8, uint16_t style = 0) {
        lead(p, style);
        b_.string(p.name, utf8);
    }
    void number(const Place& p, const std::string& text, bool integer, uint16_t style = 0) {
        lead(p, style);
        b_.numberText(p.name, text, integer);
    }
    void boolean(const Place& p, bool v) {
        lead(p, 0);
        b_.boolean(p.name, v);
    }
    // A UID: {"CF$UID": n}, as Apple's XML writes one
    void uid(const Place& p, uint64_t value, uint64_t offset, uint64_t length) {
        begin(p, false, offset, length);
        count(offset);
        b_.numberText("CF$UID", num(value), true);
        end();
    }

    bool dup = false;

private:
    void lead(const Place& p, uint16_t style) {
        if (p.slot == Place::Root) b_.scalarRoot();
        b_.mark(style, p.slot == Place::Member && p.shadowed ? kDupShadowed : 0);
    }

    TreeBuilder& b_;
    const Options& o_;
    uint64_t inputSize_;
    uint64_t items_ = 0;
    uint32_t depth_ = 0;
};

// Which names of a dict a later member has too (the record's rule: a name selector finds the last)
std::vector<uint8_t> shadowedNames(const std::vector<std::string>& names, bool& any) {
    std::vector<uint8_t> shadowed(names.size(), 0);
    std::unordered_map<std::string_view, size_t> last;
    for (size_t i = 0; i < names.size(); ++i) {
        auto [at, fresh] = last.emplace(names[i], i);
        if (!fresh) {
            shadowed[at->second] = 1;
            at->second = i;
            any = true;
        }
    }
    return shadowed;
}

// ---- binary: bplist00 (CFBinaryPList.c) -----------------------------------------------------

class Binary {
public:
    Binary(const std::string& bytes, Writer& w)
        : p_(reinterpret_cast<const uint8_t*>(bytes.data())), n_(bytes.size()), w_(w) {}

    void run() {
        trailer();
        value(top_, Place{}, 0);
        while (!stack_.empty()) {
            Frame& f = stack_.back();
            if (f.k == f.count) {
                onPath_.erase(f.offset);
                stack_.pop_back();
                w_.end();
                continue;
            }
            uint64_t k = f.k++;
            Place p;
            uint64_t at;
            if (f.dict) {
                p.slot = Place::Member;
                p.name = f.names[k];
                p.shadowed = f.shadowed[k] != 0;
                at = f.refs + (f.count + k) * refSize_;
            } else {
                p.slot = Place::Item;
                at = f.refs + k * refSize_;
            }
            value(ref(at), p, at);
        }
    }

private:
    struct Object {
        uint8_t marker = 0;
        uint64_t offset = 0; // its marker's byte
        uint64_t body = 0;   // its first byte after the marker and the count
        uint64_t count = 0;  // the bytes, characters or references a marker's count gives
        uint64_t end = 0;
    };
    struct Frame {
        bool dict = false;
        uint64_t offset = 0, refs = 0, count = 0, k = 0;
        std::vector<std::string> names;
        std::vector<uint8_t> shadowed;
    };

    // A big-endian unsigned integer of `width` (1 to 8) bytes at `at`
    uint64_t be(uint64_t at, unsigned width) const {
        uint64_t v = 0;
        for (unsigned i = 0; i < width; ++i) v = (v << 8) | p_[at + i];
        return v;
    }

    // The 32-byte trailer: 5 unused bytes, the sort version, the offsets' size, the references'
    // size, the object count, the top object, the offset table's offset (big-endian)
    void trailer() {
        if (n_ < 8 + 1 + 32) fail("binaryShort", {{"size", num(n_)}});
        if (p_[6] != '0' || p_[7] != '0') {
            std::string v;
            for (int i = 6; i < 8; ++i) {
                v += p_[i] >= 0x20 && p_[i] < 0x7F ? std::string(1, static_cast<char>(p_[i]))
                                                   : "\\x" + hexByte(p_[i]);
            }
            fail("binaryVersion", {{"version", v}, {"offset", "6"}});
        }
        uint64_t t = n_ - 32;
        offSize_ = p_[t + 6];
        refSize_ = p_[t + 7];
        count_ = be(t + 8, 8);
        top_ = be(t + 16, 8);
        table_ = be(t + 24, 8);
        if (offSize_ < 1 || offSize_ > 8 || refSize_ < 1 || refSize_ > 8)
            fail("trailerSizes", {{"offsetSize", num(offSize_)},
                                  {"refSize", num(refSize_)},
                                  {"offset", num(t + 6)}});
        if (count_ < 1 || top_ >= count_)
            fail("trailerCount",
                 {{"count", num(count_)}, {"top", num(top_)}, {"offset", num(t + 8)}});
        // The offset table runs from after the header and an object to the trailer, exactly
        if (table_ < 9 || table_ > t || count_ > (t - table_) / offSize_ ||
            table_ + count_ * offSize_ != t)
            fail("trailerTable", {{"table", num(table_)},
                                  {"count", num(count_)},
                                  {"offsetSize", num(offSize_)},
                                  {"end", num(t)},
                                  {"offset", num(t + 24)}});
        for (uint64_t i = 0; i < count_; ++i) {
            uint64_t at = table_ + i * offSize_;
            uint64_t off = be(at, offSize_);
            if (off < 8 || off >= table_)
                fail("offsetPast", {{"index", num(i)},
                                    {"value", num(off)},
                                    {"end", num(table_ - 1)},
                                    {"offset", num(at)}});
        }
    }

    uint64_t ref(uint64_t at) const {
        uint64_t r = be(at, refSize_);
        if (r >= count_)
            fail("refPast", {{"ref", num(r)}, {"count", num(count_)}, {"offset", num(at)}});
        return r;
    }

    [[noreturn]] void past(uint64_t offset) const {
        fail("objectPast", {{"end", num(table_)}, {"offset", num(offset)}});
    }

    // An object's marker, its count and its extent, each checked against the objects' end (the
    // offset table)
    Object object(uint64_t index) const {
        Object o;
        o.offset = be(table_ + index * offSize_, offSize_);
        o.marker = p_[o.offset];
        uint8_t hi = o.marker >> 4, lo = o.marker & 15;
        uint64_t size = 0;
        o.body = o.offset + 1;
        switch (hi) {
        case 0x0:
            if (o.marker != 0x08 && o.marker != 0x09) unknown(o);
            break;
        case 0x1:
            if (lo > 4) unknown(o);
            size = uint64_t{1} << lo;
            break;
        case 0x2:
            if (lo != 2 && lo != 3) unknown(o);
            size = uint64_t{1} << lo;
            break;
        case 0x3:
            if (o.marker != 0x33) unknown(o);
            size = 8;
            break;
        case 0x8:
            size = uint64_t{lo} + 1;
            break;
        case 0x4:
        case 0x5:
        case 0x6:
        case 0xA:
        case 0xD: {
            o.count = lo;
            if (lo == 15) {
                // The count is an integer object after the marker: 1, 2, 4 or 8 bytes
                uint64_t at = o.offset + 1;
                if (at >= table_) past(o.offset);
                uint8_t m = p_[at];
                if ((m >> 4) != 0x1 || (m & 15) > 3)
                    fail("badCount", {{"marker", hexByte(m)}, {"offset", num(at)}});
                unsigned w = 1u << (m & 15);
                if (at + 1 + w > table_) past(o.offset);
                o.count = be(at + 1, w);
                o.body = at + 1 + w;
            }
            uint64_t unit = hi == 0x4 || hi == 0x5 ? 1
                            : hi == 0x6            ? 2
                            : hi == 0xA            ? refSize_
                                                   : 2 * uint64_t{refSize_};
            if (o.body > table_ || o.count > (table_ - o.body) / unit) past(o.offset);
            size = o.count * unit;
            break;
        }
        case 0xB:
        case 0xC:
            fail("binarySet", {{"marker", hexByte(o.marker)}, {"offset", num(o.offset)}});
        default:
            unknown(o);
        }
        if (o.body > table_ || size > table_ - o.body) past(o.offset);
        o.end = o.body + size;
        return o;
    }

    [[noreturn]] void unknown(const Object& o) const {
        fail("unknownMarker", {{"marker", hexByte(o.marker)}, {"offset", num(o.offset)}});
    }

    bool isString(const Object& o) const {
        return (o.marker >> 4) == 0x5 || (o.marker >> 4) == 0x6;
    }

    // An ASCII string (0x5) or a UTF-16BE one (0x6), as UTF-8
    std::string text(const Object& o) const {
        std::string out;
        if ((o.marker >> 4) == 0x5) {
            out.reserve(o.count);
            for (uint64_t i = o.body; i < o.end; ++i) {
                if (p_[i] >= 0x80) fail("notAscii", {{"byte", hexByte(p_[i])}, {"offset", num(i)}});
                out += static_cast<char>(p_[i]);
            }
            return out;
        }
        out.reserve(o.count * 2);
        for (uint64_t i = o.body; i < o.end; i += 2) {
            uint32_t u = static_cast<uint32_t>(be(i, 2));
            if (u >= 0xD800 && u <= 0xDBFF && i + 2 < o.end) {
                auto v = static_cast<uint32_t>(be(i + 2, 2));
                if (v >= 0xDC00 && v <= 0xDFFF) {
                    appendUtf8(out, 0x10000 + ((u - 0xD800) << 10) + (v - 0xDC00));
                    i += 2;
                    continue;
                }
            }
            if (u >= 0xD800 && u <= 0xDFFF)
                fail("loneSurrogate", {{"unit", hexByte(static_cast<uint8_t>(u >> 8)) +
                                                    hexByte(static_cast<uint8_t>(u))},
                                       {"offset", num(i)}});
            appendUtf8(out, u);
        }
        return out;
    }

    // An object written before is written again where a second reference (at `at`) asks for it:
    // a copy. Copies count, values and text both, against bounds tied to the file, so a small file
    // of shared references can't write far more than it holds.
    bool copy(uint64_t index, uint64_t at) {
        if (written_.insert(index).second) return false;
        if (++copies_ > 16 * n_ + 4096) tooManyCopies(at);
        return true;
    }
    void copiedText(uint64_t bytes, uint64_t at) {
        copiedText_ += bytes;
        if (copiedText_ > 16 * n_ + 65536) tooManyCopies(at);
    }
    [[noreturn]] void tooManyCopies(uint64_t at) const {
        fail("tooManyCopies", {{"offset", num(at)},
                               {"values", num(16 * n_ + 4096)},
                               {"bytes", num(16 * n_ + 65536)}});
    }
    void string(const Place& p, const std::string& utf8, bool copied, uint64_t at,
                uint16_t style = 0) {
        if (copied) copiedText(utf8.size(), at);
        w_.string(p, utf8, style);
    }

    void value(uint64_t index, const Place& p, uint64_t at) {
        Object o = object(index);
        w_.count(o.offset);
        const bool copied = copy(index, at);
        uint8_t hi = o.marker >> 4;
        switch (hi) {
        case 0x0:
            w_.boolean(p, o.marker == 0x09);
            return;
        case 0x1: {
            uint64_t width = o.end - o.body;
            if (width == 16) {
                w_.number(p, u128Text(be(o.body, 8), be(o.body + 8, 8)), true);
            } else if (width == 8) {
                // 8 bytes are signed; 1, 2 and 4 unsigned (CoreFoundation writes a negative
                // integer in 8 bytes)
                uint64_t v = be(o.body, 8);
                w_.number(p, std::to_string(static_cast<int64_t>(v)), true);
            } else {
                w_.number(p, num(be(o.body, static_cast<unsigned>(width))), true);
            }
            return;
        }
        case 0x2: {
            double d;
            if (o.end - o.body == 4) {
                auto bits = static_cast<uint32_t>(be(o.body, 4));
                float f;
                std::memcpy(&f, &bits, 4);
                d = f;
            } else {
                uint64_t bits = be(o.body, 8);
                std::memcpy(&d, &bits, 8);
            }
            uint16_t style;
            std::string t = realText(d, style);
            w_.number(p, t, false, style);
            return;
        }
        case 0x3: {
            uint64_t bits = be(o.body, 8);
            double d;
            std::memcpy(&d, &bits, 8);
            std::string iso;
            uint16_t ignored;
            if (!isoDate(d, iso))
                fail("binaryDate", {{"seconds", realText(d, ignored)}, {"offset", num(o.offset)}});
            string(p, iso, copied, at, style::kOffsetDateTime << style::kDateShift);
            return;
        }
        case 0x4:
            string(p, base64(p_ + o.body, static_cast<size_t>(o.count)), copied, at,
                   style::kData << style::kDateShift);
            return;
        case 0x5:
        case 0x6:
            string(p, text(o), copied, at);
            return;
        case 0x8: {
            // At most 32 bits (CoreFoundation's keyed archiver UIDs); wider bytes must be zeros
            uint64_t width = o.end - o.body, v = 0;
            bool fits = true;
            for (uint64_t i = 0; i < width; ++i) {
                if (v >> 24) fits = false;
                v = (v << 8) | p_[o.body + i];
            }
            if (!fits || v > 0xFFFFFFFFu) fail("uidRange", {{"offset", num(o.offset)}});
            w_.uid(p, v, o.offset, o.end - o.offset);
            return;
        }
        default:
            break;
        }
        // An array (0xA) or a dict (0xD): never one that contains itself
        bool dict = hi == 0xD;
        if (!onPath_.insert(o.offset).second)
            fail("cycle", {{"index", num(index)}, {"offset", num(o.offset)}});
        Frame f;
        f.dict = dict;
        f.offset = o.offset;
        f.refs = o.body;
        f.count = o.count;
        if (dict) {
            f.names.reserve(static_cast<size_t>(o.count));
            for (uint64_t i = 0; i < o.count; ++i) {
                const uint64_t keyAt = o.body + i * refSize_;
                const uint64_t keyIndex = ref(keyAt);
                Object key = object(keyIndex);
                if (!isString(key))
                    fail("keyNotString", {{"marker", hexByte(key.marker)},
                                          {"dict", num(o.offset)},
                                          {"offset", num(key.offset)}});
                f.names.push_back(text(key));
                // A name a key object gave before is a copy of its text
                if (!written_.insert(keyIndex).second) copiedText(f.names.back().size(), keyAt);
            }
            f.shadowed = shadowedNames(f.names, w_.dup);
        }
        w_.begin(p, !dict, o.offset, o.end - o.offset);
        stack_.push_back(std::move(f));
    }

    const uint8_t* p_;
    uint64_t n_;
    Writer& w_;
    uint8_t offSize_ = 0, refSize_ = 0;
    uint64_t count_ = 0, top_ = 0, table_ = 0;
    std::vector<Frame> stack_;
    std::unordered_set<uint64_t> onPath_;
    std::unordered_set<uint64_t> written_;
    uint64_t copies_ = 0, copiedText_ = 0;
};

// ---- XML: Apple's plist DTD over Parse XML's reader --------------------------------------------

bool xmlSpace(char c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r';
}

std::string_view trimmed(std::string_view s) {
    while (!s.empty() && xmlSpace(s.front())) s.remove_prefix(1);
    while (!s.empty() && xmlSpace(s.back())) s.remove_suffix(1);
    return s;
}

int digitOf(char c, int base) {
    int d = c >= '0' && c <= '9'   ? c - '0'
            : c >= 'a' && c <= 'f' ? c - 'a' + 10
            : c >= 'A' && c <= 'F' ? c - 'A' + 10
                                   : 99;
    return d < base ? d : -1;
}

// CoreFoundation's <integer>: white space, a sign, white space, then decimal digits or 0x and hex
// digits (and white space after them), from -2^63 to 2^64 - 1. False when it isn't one; `range`
// when it's past those
bool integerText(std::string_view s, std::string& out, bool& range) {
    range = false;
    s = trimmed(s);
    bool negative = false;
    if (!s.empty() && (s[0] == '-' || s[0] == '+')) {
        negative = s[0] == '-';
        s.remove_prefix(1);
        while (!s.empty() && xmlSpace(s.front())) s.remove_prefix(1);
    }
    int base = 10;
    if (s.size() > 2 && s[0] == '0' && (s[1] == 'x' || s[1] == 'X')) {
        base = 16;
        s.remove_prefix(2);
    }
    if (s.empty()) return false;
    uint64_t v = 0;
    for (char c : s) {
        int d = digitOf(c, base);
        if (d < 0) return false;
        if (!range && (v > (UINT64_MAX - static_cast<uint64_t>(d)) / static_cast<uint64_t>(base)))
            range = true;
        if (!range) v = v * static_cast<uint64_t>(base) + static_cast<uint64_t>(d);
    }
    if (negative && v > uint64_t{1} << 63) range = true;
    if (range) return true;
    out = v == 0 ? "0" : (negative ? "-" : "") + num(v);
    return true;
}

bool equalsNoCase(std::string_view a, std::string_view b) {
    if (a.size() != b.size()) return false;
    for (size_t i = 0; i < a.size(); ++i) {
        char x = a[i] >= 'A' && a[i] <= 'Z' ? static_cast<char>(a[i] + 32) : a[i];
        if (x != b[i]) return false;
    }
    return true;
}

// CoreFoundation's <real>: its words for NaN and the infinities (any case), else a decimal number
// (a sign, digits with a point, an exponent), with white space around it. False when it isn't one
// or binary64 can't hold it
bool realValue(std::string_view s, double& d) {
    s = trimmed(s);
    if (equalsNoCase(s, "nan")) {
        d = std::numeric_limits<double>::quiet_NaN();
        return true;
    }
    for (const char* w : {"inf", "infinity", "+inf", "+infinity"}) {
        if (equalsNoCase(s, w)) {
            d = std::numeric_limits<double>::infinity();
            return true;
        }
    }
    for (const char* w : {"-inf", "-infinity"}) {
        if (equalsNoCase(s, w)) {
            d = -std::numeric_limits<double>::infinity();
            return true;
        }
    }
    bool negative = false;
    if (!s.empty() && (s[0] == '-' || s[0] == '+')) {
        negative = s[0] == '-';
        s.remove_prefix(1);
    }
    // digits [. digits] or . digits, then [e [sign] digits]
    size_t i = 0, digits = 0;
    while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i, ++digits;
    if (i < s.size() && s[i] == '.') {
        ++i;
        while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i, ++digits;
    }
    if (!digits) return false;
    if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
        ++i;
        if (i < s.size() && (s[i] == '+' || s[i] == '-')) ++i;
        size_t exp = 0;
        while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i, ++exp;
        if (!exp) return false;
    }
    if (i != s.size()) return false;
    double v = 0;
    auto r = floats::parse(s.data(), s.data() + s.size(), v);
    if (r.ec != std::errc() || r.ptr != s.data() + s.size()) return false;
    d = negative ? -v : v;
    return true;
}

bool twoDigits(std::string_view s, size_t at, unsigned& v) {
    if (at + 2 > s.size() || s[at] < '0' || s[at] > '9' || s[at + 1] < '0' || s[at + 1] > '9')
        return false;
    v = static_cast<unsigned>((s[at] - '0') * 10 + (s[at + 1] - '0'));
    return true;
}

// CoreFoundation's <date>: YYYY-MM-DDTHH:MM:SSZ, a real date of the years 0001 to 9999
bool dateText(std::string_view s, std::string& out) {
    if (s.size() != 20 || s[4] != '-' || s[7] != '-' || s[10] != 'T' || s[13] != ':' ||
        s[16] != ':' || s[19] != 'Z')
        return false;
    unsigned c1, c2, mo, d, h, mi, se;
    if (!twoDigits(s, 0, c1) || !twoDigits(s, 2, c2) || !twoDigits(s, 5, mo) ||
        !twoDigits(s, 8, d) || !twoDigits(s, 11, h) || !twoDigits(s, 14, mi) ||
        !twoDigits(s, 17, se))
        return false;
    unsigned y = c1 * 100 + c2;
    static const unsigned days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    bool leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > days[mo - 1] + (mo == 2 && leap ? 1 : 0) ||
        h > 23 || mi > 59 || se > 59)
        return false;
    out = std::string(s);
    return true;
}

// <data>: Base64 with XML white space anywhere, padded to a multiple of four
bool base64Bytes(std::string_view s, std::string& bytes) {
    std::string clean;
    clean.reserve(s.size());
    for (char c : s) {
        if (!xmlSpace(c)) clean += c;
    }
    if (clean.size() % 4) return false;
    size_t padding = 0;
    while (padding < 2 && padding < clean.size() && clean[clean.size() - 1 - padding] == '=')
        ++padding;
    bytes.clear();
    bytes.reserve(clean.size() / 4 * 3);
    uint32_t acc = 0;
    int bits = 0;
    for (size_t i = 0; i < clean.size() - padding; ++i) {
        const char* at = std::strchr(kBase64, clean[i]);
        if (!at || !*at) return false;
        acc = (acc << 6) | static_cast<uint32_t>(at - kBase64);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes += static_cast<char>((acc >> bits) & 0xFF);
        }
    }
    return true;
}

// Deepest nesting's largest value (op.json)
constexpr uint32_t kMaxDepthParam = 4096;

class Xml {
public:
    Xml(const Rope& in, Store& store, uint64_t budget, Writer& w, const Options& o)
        : in_(in), store_(store), budget_(budget), w_(w), o_(o) {}

    void run() {
        ChunkSink sink(store_, budget_);
        sink.appendShared(in_);
        XmlOptions xo;
        // The reader's own limits sit past any the parameters allow (the plist element and a
        // value's own element are two levels past the containers), so Deepest nesting and Most
        // items are met while the values are walked, at the value that passes them; a document
        // nesting elements deeper still is refused where the reader stops. Its nodes are bounded
        // by the input's size and the output budget.
        xo.maxDepth = kMaxDepthParam + 2;
        xo.maxItems = uint64_t{UINT32_MAX} - 2;
        try {
            XmlIndexer ix(in_, sink, xo);
            while (!ix.step(1u << 20)) {
                if (o_.checkCancel) o_.checkCancel();
            }
            ix.finish();
        } catch (const ParseError& e) {
            xmlError(e);
        }
        Rope rec = sink.finish();
        Reader r(rec);
        r_ = &r;
        utf16_ = r.trailer().flags & (kTrailerUtf16LE | kTrailerUtf16BE);
        Item doc = r.root();
        Item plist;
        bool found = false;
        for (uint32_t k = 0; k < doc.count && !found; ++k) {
            Item c = r.child(doc, k);
            if (c.kind == Kind::Element) {
                plist = c;
                found = true;
            }
        }
        if (!found) fail("badXml", where(0));
        std::string name = r.key(plist);
        if (name != "plist") fail("notPlistXml", where(plist.offset, {{"name", name}}));
        std::vector<Item> values = content(plist, false);
        if (values.empty()) fail("emptyPlist", where(plist.offset));
        if (values.size() > 1) fail("plistTwo", where(values[1].offset));
        value(values[0], Place{});
        while (!stack_.empty()) {
            Frame& f = stack_.back();
            if (f.k == f.values.size()) {
                stack_.pop_back();
                w_.end();
                continue;
            }
            size_t k = f.k++;
            Place p;
            if (f.dict) {
                p.slot = Place::Member;
                p.name = f.names[k];
                p.shadowed = f.shadowed[k] != 0;
            } else {
                p.slot = Place::Item;
            }
            Item it = f.values[k];
            value(it, p);
        }
        r_ = nullptr;
    }

private:
    struct Frame {
        bool dict = false;
        std::vector<Item> values;
        std::vector<std::string> names;
        std::vector<uint8_t> shadowed;
        size_t k = 0;
    };

    // Parse XML's error, as this op's: its limits as Parse P-list's, anything else as XML that
    // isn't well-formed, at its place
    [[noreturn]] void xmlError(const ParseError& e) const {
        std::string line = "1", column = "1", offset = "0";
        for (auto& [k, v] : e.values) {
            if (k == "line") line = v;
            if (k == "column") column = v;
            if (k == "offset") offset = v;
        }
        if (e.name == "limitDepth")
            fail("limitDepth", {{"limit", num(o_.maxDepth)}, {"offset", offset}}, true);
        if (e.name == "limitItems")
            fail("limitItems", {{"limit", num(o_.maxItems)}, {"offset", offset}}, true);
        fail("badXml", {{"line", line}, {"column", column}, {"offset", offset}});
    }

    // The line and column (in characters) of a byte, and the byte, for a refusal's words
    Values where(uint64_t offset, Values more = {}) const {
        uint64_t n = std::min(offset, in_.size());
        std::string head(static_cast<size_t>(n), '\0');
        if (n) in_.read(0, static_cast<size_t>(n), reinterpret_cast<uint8_t*>(head.data()));
        uint64_t line = 1, column = 1;
        size_t step = utf16_ ? 2 : 1;
        bool be = utf16_ & kTrailerUtf16BE;
        size_t start = 0;
        if (!utf16_ && head.size() >= 3 && head.compare(0, 3, "\xEF\xBB\xBF") == 0) start = 3;
        if (utf16_) start = 2;
        auto unit = [&](size_t i) -> uint32_t {
            if (!utf16_) return static_cast<uint8_t>(head[i]);
            auto a = static_cast<uint8_t>(head[i]), b = static_cast<uint8_t>(head[i + 1]);
            return be ? (uint32_t{a} << 8) | b : (uint32_t{b} << 8) | a;
        };
        for (size_t i = start; i + step <= head.size(); i += step) {
            uint32_t u = unit(i);
            bool crlf = u == '\r' && i + 2 * step <= head.size() && unit(i + step) == '\n';
            if (u == '\n' || (u == '\r' && !crlf)) {
                ++line;
                column = 1;
            } else if (u == '\r') {
                // CR LF: the LF ends the line
            } else if (utf16_ ? !(u >= 0xDC00 && u <= 0xDFFF) : (u & 0xC0) != 0x80) {
                ++column;
            }
        }
        Values v = {{"line", num(line)}, {"column", num(column)}, {"offset", num(offset)}};
        for (auto& m : more) v.push_back(std::move(m));
        return v;
    }

    // An element's value elements: comments, processing instructions and white space between
    // them skipped; text that isn't white space refused. `inDict`: a <key> is one of them
    std::vector<Item> content(const Item& el, bool inDict) {
        std::vector<Item> out;
        for (uint32_t k = el.attrs; k < el.count; ++k) {
            Item c = r_->child(el, k);
            switch (c.kind) {
            case Kind::Element:
                if (!inDict && r_->key(c) == "key") fail("keyOutside", where(c.offset));
                out.push_back(c);
                break;
            case Kind::Text:
            case Kind::CData:
                if (!trimmed(r_->text(c)).empty())
                    fail("strayText", where(c.offset, {{"name", r_->key(el)}}));
                break;
            default:
                break;
            }
        }
        return out;
    }

    // A text element's characters: its texts and CDATA sections, comments skipped
    std::string text(const Item& el) {
        std::string out;
        for (uint32_t k = el.attrs; k < el.count; ++k) {
            Item c = r_->child(el, k);
            if (c.kind == Kind::Text || c.kind == Kind::CData) {
                out += r_->text(c);
            } else if (c.kind == Kind::Element) {
                fail("textOnly", where(c.offset, {{"name", r_->key(el)}, {"child", r_->key(c)}}));
            }
        }
        return out;
    }

    void value(const Item& el, const Place& p) {
        w_.count(el.offset);
        std::string name = r_->key(el);
        if (name == "dict" || name == "array") {
            Frame f;
            f.dict = name == "dict";
            std::vector<Item> items = content(el, f.dict);
            if (f.dict) {
                // <key> then a value, in turn
                for (size_t i = 0; i < items.size(); i += 2) {
                    if (r_->key(items[i]) != "key")
                        fail("keyMissing", where(items[i].offset, {{"name", r_->key(items[i])}}));
                    if (i + 1 >= items.size() || r_->key(items[i + 1]) == "key")
                        fail("valueMissing", where(items[i].offset));
                    f.names.push_back(text(items[i]));
                    f.values.push_back(items[i + 1]);
                }
                f.shadowed = shadowedNames(f.names, w_.dup);
            } else {
                f.values = std::move(items);
            }
            w_.begin(p, !f.dict, el.offset, el.length);
            stack_.push_back(std::move(f));
            return;
        }
        if (name == "string") {
            w_.string(p, text(el));
        } else if (name == "integer") {
            std::string t = text(el), out;
            bool range;
            if (!integerText(t, out, range))
                fail("badInteger", where(el.offset, {{"text", quoted(t)}}));
            if (range) fail("integerRange", where(el.offset, {{"text", quoted(t)}}));
            w_.number(p, out, true);
        } else if (name == "real") {
            std::string t = text(el);
            double d;
            if (!realValue(t, d)) fail("badReal", where(el.offset, {{"text", quoted(t)}}));
            uint16_t style;
            std::string out = realText(d, style);
            w_.number(p, out, false, style);
        } else if (name == "true" || name == "false") {
            if (!trimmed(text(el)).empty()) fail("notEmpty", where(el.offset, {{"name", name}}));
            w_.boolean(p, name == "true");
        } else if (name == "date") {
            std::string t = text(el), out;
            if (!dateText(t, out)) fail("badDate", where(el.offset, {{"text", quoted(t)}}));
            w_.string(p, out, style::kOffsetDateTime << style::kDateShift);
        } else if (name == "data") {
            std::string bytes;
            if (!base64Bytes(text(el), bytes)) fail("badBase64", where(el.offset));
            w_.string(p, base64(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size()),
                      style::kData << style::kDateShift);
        } else if (name == "key") {
            fail("keyOutside", where(el.offset));
        } else {
            fail("unknownElement", where(el.offset, {{"name", name}}));
        }
    }

    const Rope& in_;
    Store& store_;
    uint64_t budget_;
    Writer& w_;
    const Options& o_;
    const Reader* r_ = nullptr;
    uint32_t utf16_ = 0;
    std::vector<Frame> stack_;
};

// Whether the first bytes start XML: a byte order mark, white space, then `<`
bool xmlStart(const Rope& in) {
    uint8_t head[512];
    size_t n = in.read(0, std::min<uint64_t>(sizeof head, in.size()), head);
    size_t i = 0;
    size_t unit = 1;
    bool be = false;
    if (n >= 3 && head[0] == 0xEF && head[1] == 0xBB && head[2] == 0xBF) {
        i = 3;
    } else if (n >= 2 &&
               ((head[0] == 0xFE && head[1] == 0xFF) || (head[0] == 0xFF && head[1] == 0xFE))) {
        unit = 2;
        be = head[0] == 0xFE;
        i = 2;
    }
    for (; i + unit <= n; i += unit) {
        uint32_t c = unit == 1 ? head[i]
                     : be      ? (uint32_t{head[i]} << 8) | head[i + 1]
                               : (uint32_t{head[i + 1]} << 8) | head[i];
        if (c == '<') return true;
        if (c != ' ' && c != '\t' && c != '\r' && c != '\n') return false;
    }
    return false;
}

// An XML P-list's range further in, among the first 64 KiB: an XML declaration whose document
// (after white space and comments) starts with the plist DOCTYPE or a <plist> element, to just past
// its </plist> and the line break after it. Signed profiles and other wrappers hold one so; a
// refusal names the range. A binary one inside other bytes gives none: its offsets are its own, and
// `bplist00` turns up by chance in images and archives.
struct Range {
    uint64_t start = 0;
    uint64_t end = 0;
};

std::optional<Range> xmlWithin(const Rope& in) {
    std::string head(static_cast<size_t>(std::min<uint64_t>(64 * 1024, in.size())), '\0');
    head.resize(in.read(0, head.size(), reinterpret_cast<uint8_t*>(head.data())));
    const std::string_view s = head;
    auto space = [&](size_t at) {
        while (at < s.size() && (s[at] == ' ' || s[at] == '\t' || s[at] == '\r' || s[at] == '\n'))
            ++at;
        return at;
    };
    for (size_t at = s.find("<?xml", 1); at != std::string_view::npos;
         at = s.find("<?xml", at + 1)) {
        size_t decl = s.find("?>", at + 5);
        if (decl == std::string_view::npos) break;
        size_t i = space(decl + 2);
        while (s.substr(i).starts_with("<!--")) {
            size_t close = s.find("-->", i + 4);
            if (close == std::string_view::npos) break;
            i = space(close + 3);
        }
        const std::string_view rest = s.substr(i);
        if (!rest.starts_with("<!DOCTYPE plist") && !rest.starts_with("<plist>") &&
            !rest.starts_with("<plist "))
            continue;
        size_t close = s.find("</plist>", i);
        if (close == std::string_view::npos) return std::nullopt;
        size_t past = close + 8;
        if (s.substr(past).starts_with("\r\n"))
            past += 2;
        else if (past < s.size() && (s[past] == '\n' || s[past] == '\r'))
            ++past;
        return Range{at, past};
    }
    return std::nullopt;
}

} // namespace

std::string headHex(const Rope& in) {
    uint8_t head[16];
    size_t n = in.read(0, std::min<uint64_t>(sizeof head, in.size()), head);
    std::string out;
    for (size_t i = 0; i < n; ++i) {
        if (i) out += ' ';
        out += hexByte(head[i]);
    }
    return out;
}

void parse(const Rope& in, Store& store, uint64_t budget, ChunkSink& out, const Options& opt) {
    uint64_t n = in.size();
    if (n == 0) fail("empty", {});
    TreeRecord record(store, in, budget, kFormatPlist);
    TreeBuilder b(record);
    Writer w(b, opt, n);
    uint8_t magic[6] = {};
    size_t got = in.read(0, std::min<uint64_t>(6, n), magic);
    if (got == 6 && std::memcmp(magic, "bplist", 6) == 0) {
        std::string bytes(static_cast<size_t>(n), '\0');
        in.read(0, bytes.size(), reinterpret_cast<uint8_t*>(bytes.data()));
        Binary(bytes, w).run();
    } else if (xmlStart(in)) {
        Xml(in, store, budget, w, opt).run();
    } else if (std::optional<Range> r = xmlWithin(in)) {
        fail("plistAt", {{"offset", num(r->start)}, {"end", num(r->end)}});
    } else {
        fail("notPlist", {{"head", headHex(in)}});
    }
    if (w.dup) record.addFlags(kTrailerDup);
    record.finish(out, b.item());
}

} // namespace bineye::record::plist
