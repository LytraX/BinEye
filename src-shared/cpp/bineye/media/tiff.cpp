// Parse media's TIFF reader: IFD chains in both byte orders, BigTIFF's 64-bit offsets,
// SubIFDs, the Exif, GPS and Interoperability IFDs, a cycle found and named. It reads an Exif
// block (JPEG's APP1, PNG's eXIf, WebP's EXIF, HEIC's Exif item) and a TIFF file (and the raws
// built on it). An image's strips and tiles are ranges, never read; MakerNote is a range, never
// parsed (vendors' formats aren't public). TIFF 6.0, BigTIFF's design notes, CIPA DC-008-2023.
#include "media/internal.h"

#include <algorithm>
#include <set>

namespace bineye::media {
namespace {

#include "media/exif_tags.inc"

enum class Kind : uint8_t { Main, Exif, Gps, Interop, Sub, Mpf };

// MPF's tags (CIPA DC-007): the MP Index IFD's and the MP Attribute IFD's
struct MpfTag {
    uint16_t tag;
    const char* name;
};
const MpfTag kMpfTags[] = {
    {0xB000, "MPFVersion"},         {0xB001, "NumberOfImages"},   {0xB002, "MPEntry"},
    {0xB003, "ImageUIDList"},       {0xB004, "TotalFrames"},      {0xB101, "MPIndividualNum"},
    {0xB201, "PanOrientation"},     {0xB202, "PanOverlapH"},      {0xB203, "PanOverlapV"},
    {0xB204, "BaseViewpointNum"},   {0xB205, "ConvergenceAngle"}, {0xB206, "BaselineLength"},
    {0xB207, "VerticalDivergence"}, {0xB208, "AxisDistanceX"},    {0xB209, "AxisDistanceY"},
    {0xB20A, "AxisDistanceZ"},      {0xB20B, "YawAngle"},         {0xB20C, "PitchAngle"},
    {0xB20D, "RollAngle"},
};

const char* tagName(Kind k, uint16_t tag) {
    if (k == Kind::Mpf) {
        for (auto& t : kMpfTags)
            if (t.tag == tag) return t.name;
        return nullptr;
    }
    if (k == Kind::Gps) {
        for (auto& t : kGpsTags)
            if (t.tag == tag) return t.name;
        return nullptr;
    }
    if (k == Kind::Interop) {
        for (auto& t : kInteropTags)
            if (t.tag == tag) return t.name;
        return nullptr;
    }
    for (auto& t : kTiffTags)
        if (t.tag == tag) return t.name;
    return nullptr;
}

const char* meaningOf(Kind k, uint16_t tag, uint64_t v) {
    if (k == Kind::Gps) {
        for (auto& m : kGpsMeanings)
            if (m.tag == tag && m.value == v) return m.words;
        return nullptr;
    }
    if (k == Kind::Interop || k == Kind::Mpf) return nullptr;
    for (auto& m : kTiffMeanings)
        if (m.tag == tag && m.value == v) return m.words;
    return nullptr;
}

const char* letterMeaning(uint16_t tag, char letter) {
    for (auto& m : kGpsLetters)
        if (m.tag == tag && m.letter == letter) return m.words;
    return nullptr;
}

// Exif's Flash: a bit field, in its words
std::string flashWords(uint64_t v) {
    std::string s = (v & 1) ? "fired" : "did not fire";
    switch ((v >> 1) & 3) {
    case 2:
        s += ", return light not detected";
        break;
    case 3:
        s += ", return light detected";
        break;
    default:
        break;
    }
    switch ((v >> 3) & 3) {
    case 1:
        s += ", compulsory firing";
        break;
    case 2:
        s += ", compulsory suppression";
        break;
    case 3:
        s += ", auto mode";
        break;
    default:
        break;
    }
    if (v & 32) s += ", no flash function";
    if (v & 64) s += ", red-eye reduction";
    return s;
}

// The field types: their names and sizes (0: a type this reader doesn't know)
const char* typeName(uint16_t t) {
    switch (t) {
    case 1:
        return "BYTE";
    case 2:
        return "ASCII";
    case 3:
        return "SHORT";
    case 4:
        return "LONG";
    case 5:
        return "RATIONAL";
    case 6:
        return "SBYTE";
    case 7:
        return "UNDEFINED";
    case 8:
        return "SSHORT";
    case 9:
        return "SLONG";
    case 10:
        return "SRATIONAL";
    case 11:
        return "FLOAT";
    case 12:
        return "DOUBLE";
    case 13:
        return "IFD";
    case 16:
        return "LONG8";
    case 17:
        return "SLONG8";
    case 18:
        return "IFD8";
    case 129:
        return "UTF-8";
    default:
        return nullptr;
    }
}

uint32_t typeSize(uint16_t t) {
    switch (t) {
    case 1:
    case 2:
    case 6:
    case 7:
    case 129:
        return 1;
    case 3:
    case 8:
        return 2;
    case 4:
    case 9:
    case 11:
    case 13:
        return 4;
    case 5:
    case 10:
    case 12:
    case 16:
    case 17:
    case 18:
        return 8;
    default:
        return 0;
    }
}

bool unsignedType(uint16_t t) {
    return t == 1 || t == 3 || t == 4 || t == 13 || t == 16 || t == 18;
}

struct Rational {
    int64_t num = 0;
    uint64_t den = 0;
};

// An IFD to read: its offset in the block, its kind, its name, its depth
struct Pending {
    uint64_t offset;
    Kind kind;
    std::string name;
    int depth;
    bool ifd0 = false;      // a TIFF file's first IFD (its image's facts)
    bool thumb = false;     // an Exif block's IFD1 (its thumbnail)
    std::string label = ""; // its node's name, when it isn't `name`
    bool chain = false;     // its next IFD is read (an MP Index IFD's: the MP Attribute IFD)
};

struct StructNode {
    std::string name;
    uint64_t offset, size;
};

// An ASCII value is 7-bit
bool ascii7(const std::string& s) {
    for (unsigned char ch : s)
        if (ch >= 0x80) return false;
    return true;
}

std::string trimNuls(std::string s) {
    while (!s.empty() && s.back() == '\0') s.pop_back();
    return s;
}

// The text before its first NUL (an ASCII field may hold several, as Exif's Copyright does)
std::string firstString(const std::string& s) {
    size_t z = s.find('\0');
    return z == std::string::npos ? s : s.substr(0, z);
}

// UTF-16LE bytes (Microsoft's XP tags) as UTF-8, its trailing NULs dropped; false when they aren't
// UTF-16 (an odd length, a lone surrogate)
bool utf16le(const std::string& b, std::string& out) {
    out.clear();
    if (b.size() % 2) return false;
    size_t n = b.size() / 2;
    while (n && b[2 * n - 2] == 0 && b[2 * n - 1] == 0) --n;
    for (size_t i = 0; i < n; ++i) {
        uint32_t u = static_cast<uint8_t>(b[2 * i]) | (static_cast<uint8_t>(b[2 * i + 1]) << 8);
        if (u >= 0xD800 && u <= 0xDBFF) {
            if (i + 1 >= n) return false;
            uint32_t l =
                static_cast<uint8_t>(b[2 * i + 2]) | (static_cast<uint8_t>(b[2 * i + 3]) << 8);
            if (l < 0xDC00 || l > 0xDFFF) return false;
            u = 0x10000 + ((u - 0xD800) << 10) + (l - 0xDC00);
            ++i;
        } else if (u >= 0xDC00 && u <= 0xDFFF) {
            return false;
        }
        if (u < 0x80) {
            out += static_cast<char>(u);
        } else if (u < 0x800) {
            out += static_cast<char>(0xC0 | (u >> 6));
            out += static_cast<char>(0x80 | (u & 0x3F));
        } else if (u < 0x10000) {
            out += static_cast<char>(0xE0 | (u >> 12));
            out += static_cast<char>(0x80 | ((u >> 6) & 0x3F));
            out += static_cast<char>(0x80 | (u & 0x3F));
        } else {
            out += static_cast<char>(0xF0 | (u >> 18));
            out += static_cast<char>(0x80 | ((u >> 12) & 0x3F));
            out += static_cast<char>(0x80 | ((u >> 6) & 0x3F));
            out += static_cast<char>(0x80 | (u & 0x3F));
        }
    }
    return true;
}

// A rational as the record writes it: {num, den, decimal (only where it's exact)}
void writeRational(record::TreeBuilder& b, std::string_view name, const Rational& r) {
    b.beginObject(name);
    b.integer("num", r.num);
    b.number("den", r.den);
    std::string d = exactDecimal(r.num, r.den);
    if (!d.empty()) b.numberText("decimal", d, d.find('.') == std::string::npos);
    b.end();
}

// A resolution as the record writes it: its exact decimal, or {"num":..,"den":..}
std::string resolutionText(const Rational& r) {
    std::string d = exactDecimal(r.num, r.den);
    if (!d.empty()) return d;
    return "{\"num\":" + std::to_string(r.num) + ",\"den\":" + std::to_string(r.den) + "}";
}

const char* unitWord(uint64_t u) {
    return u == 2 ? "inch" : u == 3 ? "centimetre" : u == 1 ? "none" : "";
}

class Tiff {
public:
    Tiff(Ctx& c, uint64_t base, uint64_t size, bool file)
        : c_(c), base_(base), size_(size), file_(file) {}
    // Another picture's Exif block: its IFDs' names end with `suffix`, nothing beyond the record's
    // exif and the nodes
    void other(const std::string& suffix) { suffix_ = suffix; }
    // An MPF block: the MP Index IFD and its next (`index`), or an MP Attribute IFD alone
    void mpfBlock(MpfBlock& out, bool index, const std::string& attrName) {
        mpf_ = &out;
        mpfIndex_ = index;
        attrName_ = attrName;
    }

    // False when there's no TIFF header (a warning in an Exif block; a TIFF file throws)
    bool read();

private:
    uint16_t u16(const uint8_t* p) const { return le_ ? le16(p) : be16(p); }
    uint32_t u32(const uint8_t* p) const { return le_ ? le32(p) : be32(p); }
    uint64_t u64(const uint8_t* p) const { return le_ ? le64(p) : be64(p); }
    record::TreeBuilder& out() { return mpf_ ? c_.mpf() : c_.exif(); }
    bool otherPicture() const { return mpf_ || !suffix_.empty(); }
    std::string sourceOf(Kind k) const {
        return file_ && (k == Kind::Main || k == Kind::Sub) ? "tiff" : "exif";
    }
    std::string uniqueName(const std::string& want);
    void headerFailure(const std::string& code, const std::string& text);
    // Reads an IFD and the IFDs it points to; returns the next IFD's offset (0: none)
    uint64_t walk(const Pending& p);
    void entry(const Pending& ifd, const uint8_t* e, uint64_t entryAt, std::vector<Pending>& subs);
    void writeValue(record::TreeBuilder& b, const Pending& ifd, uint16_t tag, uint16_t type,
                    uint64_t count, uint64_t at, uint64_t total);
    std::vector<uint64_t> unsignedValues(uint16_t type, uint64_t count, uint64_t at, uint64_t max);
    std::vector<Rational> rationals(uint16_t type, uint64_t count, uint64_t at, uint64_t max);
    std::string bytesAt(uint64_t at, uint64_t n) { return c_.in.str(at, static_cast<size_t>(n)); }
    void dataRanges(const Pending& ifd);
    void afterGps();
    void imageFacts();

    Ctx& c_;
    uint64_t base_, size_;
    bool file_;
    bool le_ = true, big_ = false;
    std::set<uint64_t> visited_;
    std::vector<StructNode> nodes_;
    int subCount_ = 0;
    std::string suffix_;
    MpfBlock* mpf_ = nullptr;
    bool mpfIndex_ = false;
    std::string attrName_;

    // The GPS IFD's values
    struct {
        bool seen = false;
        std::string latRef, lonRef, date;
        std::vector<Rational> lat, lon, time;
        bool hasAlt = false, hasAltRef = false;
        Rational alt;
        uint64_t altRef = 0;
        uint64_t at = 0;
    } gps_;

    // A TIFF file's IFD0: its image's facts
    struct {
        bool w = false, h = false;
        uint64_t width = 0, height = 0;
        std::vector<uint64_t> bits;
        bool photometric = false;
        uint64_t photo = 0;
        bool hasX = false, hasY = false, hasUnit = false;
        Rational x, y;
        uint64_t unit = 0;
        bool dng = false;
    } facts_;

    // The IFD being read: its strips' or tiles' offsets and byte counts, its thumbnail
    struct Data {
        uint16_t offTag = 0, offType = 0, cntType = 0;
        uint64_t offCount = 0, offAt = 0, cntCount = 0, cntAt = 0;
        bool hasOff = false, hasCnt = false;
        bool tiles = false;
        bool hasThumb = false, hasThumbLen = false;
        uint64_t thumb = 0, thumbLen = 0;
    } data_;
};

std::string Tiff::uniqueName(const std::string& want) {
    auto& names = mpf_ ? c_.mpfNames : c_.exifNames;
    const std::string w = want + suffix_;
    std::string n = w;
    for (int k = 2; names.count(n); ++k) n = w + "-" + std::to_string(k);
    names.insert(n);
    return n;
}

void Tiff::headerFailure(const std::string& code, const std::string& text) {
    if (file_) throw MediaError(code, {{"offset", std::to_string(base_)}});
    c_.say(code, base_, "{}", {text});
}

bool Tiff::read() {
    uint8_t h[16];
    if (size_ < 8 || !c_.in.read(base_, 8, h)) {
        headerFailure("tiffShort", "The TIFF header at " + std::to_string(base_) + " is cut short");
        return false;
    }
    if (h[0] == 'I' && h[1] == 'I') {
        le_ = true;
    } else if (h[0] == 'M' && h[1] == 'M') {
        le_ = false;
    } else {
        headerFailure("tiffHeader", "No TIFF header at " + std::to_string(base_) +
                                        ": it starts with " + spacedHex(h, 4));
        return false;
    }
    uint16_t magic = u16(h + 2);
    uint64_t first;
    uint64_t headSize = 8;
    if (magic == 42) {
        first = u32(h + 4);
    } else if (magic == 43) {
        // BigTIFF: the offsets' size (8), a reserved 0, then a 64-bit offset
        if (size_ < 16 || !c_.in.read(base_ + 8, 8, h + 8)) {
            headerFailure("tiffShort",
                          "The BigTIFF header at " + std::to_string(base_) + " is cut short");
            return false;
        }
        if (u16(h + 4) != 8 || u16(h + 6) != 0) {
            headerFailure("tiffHeader", "The BigTIFF header at " + std::to_string(base_) +
                                            " says its offsets are " + std::to_string(u16(h + 4)) +
                                            " bytes: BigTIFF's are 8");
            return false;
        }
        big_ = true;
        first = u64(h + 8);
        headSize = 16;
    } else {
        headerFailure("tiffHeader", "The TIFF header at " + std::to_string(base_) +
                                        " has the magic number " + std::to_string(magic) +
                                        ", not 42 (or BigTIFF's 43)");
        return false;
    }
    if (file_) {
        c_.details().string("byteOrder", le_ ? "little-endian" : "big-endian");
        c_.details().boolean("bigTiff", big_);
    }
    if (mpf_) {
        if (big_) {
            c_.say("mpfHeader", base_, "The MP header at {} is BigTIFF's: MPF's is TIFF's",
                   {base_});
            return false;
        }
        mpf_->le = le_;
        nodes_.push_back({"MP header", base_, headSize});
        // The MP Index IFD and the first image's MP Attribute IFD after it, or another image's MP
        // Attribute IFD alone: no chain past them
        Pending p{first, Kind::Mpf, uniqueName(mpfIndex_ ? "MPIndex" : attrName_), 0};
        p.label = mpfIndex_ ? "MP Index IFD" : "MP Attribute IFD";
        p.chain = mpfIndex_;
        uint64_t next = walk(p);
        if (next) {
            Pending a{next, Kind::Mpf, uniqueName(attrName_), 0};
            a.label = "MP Attribute IFD";
            walk(a);
        }
        insertionSort(nodes_,
                      [](const StructNode& a, const StructNode& b) { return a.offset < b.offset; });
        for (auto& n : nodes_) mpf_->nodes.push_back({n.name, n.offset, n.size, {}});
        return true;
    }
    nodes_.push_back({big_ ? "BigTIFF header" : "TIFF header", base_, headSize});
    // The main chain: IFD0, IFD1 (an Exif block's thumbnail; a TIFF file's next page), ...
    uint64_t at = first;
    uint64_t index = 0;
    while (at != 0) {
        if (visited_.count(at)) {
            c_.say("ifdLoop", base_ + at,
                   "The IFD chain comes back to the IFD at {}: a loop, read once", {base_ + at});
            break;
        }
        Pending p{at, Kind::Main, uniqueName("IFD" + std::to_string(index)), 0};
        if (!suffix_.empty()) p.label = "IFD" + std::to_string(index);
        p.ifd0 = index == 0;
        p.thumb = !file_ && index == 1;
        at = walk(p);
        ++index;
    }
    if (gps_.seen && suffix_.empty()) afterGps();
    if (!suffix_.empty()) {
        // Another picture's: none of its facts are this file's
    } else if (file_) {
        c_.details().number("ifds", index);
        imageFacts();
    } else if (facts_.hasX && facts_.hasY && !c_.exifRes.present) {
        // The first Exif block's IFD0 resolution: the image's when its format states none
        c_.exifRes.present = true;
        c_.exifRes.x = resolutionText(facts_.x);
        c_.exifRes.y = resolutionText(facts_.y);
        c_.exifRes.unit = facts_.hasUnit ? unitWord(facts_.unit) : "";
    }
    // The IFDs and their data in the structure, in the file's order
    insertionSort(nodes_,
                  [](const StructNode& a, const StructNode& b) { return a.offset < b.offset; });
    for (auto& n : nodes_) c_.node(n.name, n.offset, n.size);
    return true;
}

uint64_t Tiff::walk(const Pending& p) {
    if (p.depth > kMaxIfdDepth) {
        c_.say("ifdDepth", base_ + p.offset, "The IFD at {} is nested more than {} deep: not read",
               {base_ + p.offset, kMaxIfdDepth});
        return 0;
    }
    if (visited_.count(p.offset)) {
        c_.say("ifdLoop", base_ + p.offset,
               "The IFD at {} is pointed to a second time: a loop, read once", {base_ + p.offset});
        return 0;
    }
    visited_.insert(p.offset);
    const uint64_t countSize = big_ ? 8 : 2, esz = big_ ? 20 : 12, nextSize = big_ ? 8 : 4;
    const uint64_t abs = base_ + p.offset;
    uint8_t cb[8];
    if (p.offset > size_ || countSize > size_ - p.offset || !c_.in.read(abs, countSize, cb)) {
        c_.say("ifdOutside", abs, "The {} IFD would be at {}, past the end of the TIFF data ({})",
               {p.name, abs, base_ + size_});
        return 0;
    }
    c_.count();
    uint64_t n = big_ ? u64(cb) : u16(cb);
    uint64_t room = (size_ - p.offset - countSize) / esz;
    bool cut = n > room;
    if (cut) {
        c_.say("ifdTruncated", abs,
               "The {} IFD at {} says it has {,} entries, and the TIFF data holds {,} of them",
               {p.name, abs, n, room});
        n = room;
    }
    c_.count(n);
    uint64_t ifdSize = countSize + n * esz;
    if (!cut && nextSize <= size_ - p.offset - ifdSize) ifdSize += nextSize;
    nodes_.push_back({p.label.empty() ? p.name : p.label, abs, ifdSize});
    data_ = Data{};
    std::vector<Pending> subs;
    auto& e = out();
    e.beginArray(p.name);
    std::vector<uint8_t> buf;
    for (uint64_t i = 0; i < n;) {
        uint64_t take = std::min<uint64_t>(n - i, 4096);
        buf.resize(static_cast<size_t>(take * esz));
        c_.in.read(abs + countSize + i * esz, buf.size(), buf.data());
        for (uint64_t k = 0; k < take; ++k)
            entry(p, buf.data() + k * esz, abs + countSize + (i + k) * esz, subs);
        i += take;
    }
    e.end();
    dataRanges(p);
    uint64_t next = 0;
    if (!cut) {
        uint64_t nextAt = p.offset + countSize + n * esz;
        uint8_t nb[8];
        if (nextSize <= size_ - nextAt && c_.in.read(base_ + nextAt, nextSize, nb)) {
            next = big_ ? u64(nb) : u32(nb);
            // Only the main chain goes on; a sub-IFD's next is read as a warning
            if (next && p.kind != Kind::Main && !p.chain) {
                c_.say(
                    "ifdNext", base_ + nextAt,
                    "The {} IFD points to a next IFD at {}: only the main chain has one, not read",
                    {p.name, base_ + next});
                next = 0;
            }
        } else {
            c_.say("ifdTruncated", base_ + nextAt,
                   "The {} IFD's next-IFD offset is cut short, at {}", {p.name, base_ + nextAt});
        }
    }
    for (auto& s : subs) walk(s);
    return next;
}

std::vector<uint64_t> Tiff::unsignedValues(uint16_t type, uint64_t count, uint64_t at,
                                           uint64_t max) {
    std::vector<uint64_t> v;
    uint32_t ts = typeSize(type);
    if (!unsignedType(type) || ts == 0) return v;
    uint64_t n = std::min(count, max);
    std::vector<uint8_t> b(static_cast<size_t>(n * ts));
    if (!c_.in.read(at, b.size(), b.data())) return v;
    for (uint64_t i = 0; i < n; ++i) {
        const uint8_t* q = b.data() + i * ts;
        v.push_back(ts == 1 ? q[0] : ts == 2 ? u16(q) : ts == 4 ? u32(q) : u64(q));
    }
    return v;
}

std::vector<Rational> Tiff::rationals(uint16_t type, uint64_t count, uint64_t at, uint64_t max) {
    std::vector<Rational> v;
    if (type != 5 && type != 10) return v;
    uint64_t n = std::min(count, max);
    std::vector<uint8_t> b(static_cast<size_t>(n * 8));
    if (!c_.in.read(at, b.size(), b.data())) return v;
    for (uint64_t i = 0; i < n; ++i) {
        Rational r;
        uint32_t a = u32(b.data() + i * 8), d = u32(b.data() + i * 8 + 4);
        if (type == 5) {
            r.num = a;
            r.den = d;
        } else {
            // The sign on the numerator
            int64_t sa = static_cast<int32_t>(a), sd = static_cast<int32_t>(d);
            if (sd < 0) {
                sa = -sa;
                sd = -sd;
            }
            r.num = sa;
            r.den = static_cast<uint64_t>(sd);
        }
        v.push_back(r);
    }
    return v;
}

void Tiff::entry(const Pending& ifd, const uint8_t* e, uint64_t entryAt,
                 std::vector<Pending>& subs) {
    const uint64_t esz = big_ ? 20 : 12;
    uint16_t tag = u16(e), type = u16(e + 2);
    uint64_t count = big_ ? u64(e + 4) : u32(e + 4);
    const uint8_t* field = e + (big_ ? 12 : 8);
    const uint64_t inlineSize = big_ ? 8 : 4;
    const char* name = tagName(ifd.kind, tag);
    uint32_t ts = typeSize(type);
    auto& b = out();
    auto head = [&](uint64_t start, uint64_t len) {
        b.objectAt(start, len);
        b.number("tag", tag);
        if (name) b.string("name", name);
        if (const char* tn = typeName(type))
            b.string("type", tn);
        else
            b.number("type", type);
        b.number("count", count);
    };
    auto tail = [&](uint64_t start, uint64_t len) {
        b.beginObject("range");
        b.number("start", start);
        b.number("end", start + len);
        b.end();
        b.end();
    };
    auto label = [&]() { return name ? std::string(name) : "tag " + std::to_string(tag); };
    if (ts == 0) {
        // A type this reader doesn't know: kept, its value not read (TIFF 6.0: readers skip it)
        head(entryAt, esz);
        tail(entryAt, esz);
        return;
    }
    if (count > UINT64_MAX / ts) {
        c_.say("countOverflow", entryAt,
               "The entry {} at {} says it has {,} values: their size overflows",
               {label(), entryAt, count});
        head(entryAt, esz);
        tail(entryAt, esz);
        return;
    }
    uint64_t total = count * ts;
    uint64_t at;
    if (total <= inlineSize) {
        at = entryAt + (big_ ? 12 : 8);
    } else {
        uint64_t off = big_ ? u64(field) : u32(field);
        if (off > size_ || total > size_ - off) {
            c_.say("valueOutside", entryAt,
                   "The entry {} at {}: its {,} values ({,} bytes) at {} run past the end of the "
                   "TIFF data ({})",
                   {label(), entryAt, count, total, base_ + off, base_ + size_});
            head(entryAt, esz);
            tail(entryAt, esz);
            return;
        }
        at = base_ + off;
    }
    head(at, total);
    writeValue(b, ifd, tag, type, count, at, total);
    tail(at, total);

    // What the entry says beyond itself
    const bool tiffLike =
        ifd.kind != Kind::Gps && ifd.kind != Kind::Interop && ifd.kind != Kind::Mpf;
    if (ifd.kind == Kind::Mpf) {
        // The index's version, count and entries (the MP Index IFD's; an MP Attribute IFD's
        // MPFVersion isn't the index's)
        if (!ifd.chain) return;
        if (tag == 0xB000 && type == 7 && count == 4) {
            std::string v = bytesAt(at, 4);
            if (ascii7(v)) mpf_->version = v;
        } else if (tag == 0xB001 && type == 4 && count == 1) {
            auto v = unsignedValues(type, count, at, 1);
            if (!v.empty()) {
                mpf_->hasCount = true;
                mpf_->count = v[0];
            }
        } else if (tag == 0xB002 && type == 7) {
            mpf_->hasEntries = true;
            mpf_->entriesAt = at;
            mpf_->entriesSize = total;
        }
        return;
    }
    if (ifd.kind == Kind::Gps) {
        gps_.seen = true;
        gps_.at = at;
        auto text = [&]() { return trimNuls(bytesAt(at, std::min<uint64_t>(total, 64))); };
        switch (tag) {
        case 1:
            if (type == 2) gps_.latRef = text();
            break;
        case 2:
            gps_.lat = rationals(type, count, at, 3);
            break;
        case 3:
            if (type == 2) gps_.lonRef = text();
            break;
        case 4:
            gps_.lon = rationals(type, count, at, 3);
            break;
        case 5:
            if (type == 1 && count >= 1) {
                auto v = unsignedValues(type, count, at, 1);
                if (!v.empty()) {
                    gps_.hasAltRef = true;
                    gps_.altRef = v[0];
                }
            }
            break;
        case 6: {
            auto v = rationals(type, count, at, 1);
            if (!v.empty()) {
                gps_.hasAlt = true;
                gps_.alt = v[0];
            }
            break;
        }
        case 7:
            gps_.time = rationals(type, count, at, 3);
            break;
        case 29:
            if (type == 2) gps_.date = text();
            break;
        default:
            break;
        }
        return;
    }
    if (!tiffLike) return;
    auto pointer = [&](Kind k, const char* want) {
        auto v = unsignedValues(type, count, at, 1);
        if (v.empty() || !(type == 4 || type == 13 || type == 16 || type == 18)) {
            c_.say("pointerType", entryAt,
                   "The entry {} at {} isn't an offset (a LONG or an IFD): its IFD isn't read",
                   {label(), entryAt});
            return;
        }
        subs.push_back({v[0], k, uniqueName(want), ifd.depth + 1});
        if (!suffix_.empty()) subs.back().label = want;
    };
    switch (tag) {
    case 34665:
        pointer(Kind::Exif, "Exif");
        return;
    case 34853:
        pointer(Kind::Gps, "GPS");
        return;
    case 40965:
        pointer(Kind::Interop, "Interop");
        return;
    case 330: {
        if (!(type == 4 || type == 13 || type == 16 || type == 18)) {
            c_.say("pointerType", entryAt,
                   "The entry SubIFDs at {} isn't a list of offsets: its IFDs aren't read",
                   {entryAt});
            return;
        }
        c_.count(std::min<uint64_t>(count, kMaxValues));
        for (uint64_t o : unsignedValues(type, count, at, kMaxValues))
            subs.push_back(
                {o, Kind::Sub, uniqueName("SubIFD" + std::to_string(subCount_++)), ifd.depth + 1});
        return;
    }
    default:
        break;
    }
    // The common names (tags), from the IFDs that describe the image (not a thumbnail's, nor
    // another picture's)
    const std::string src = sourceOf(ifd.kind);
    if (!ifd.thumb && ifd.kind != Kind::Sub && !otherPicture()) {
        auto asciiTag = [&](const char* common) {
            if (type != 2 && type != 129) return;
            std::string s = firstString(trimNuls(bytesAt(at, std::min<uint64_t>(total, kMaxText))));
            if (s.empty()) return;
            if (type == 2 ? !ascii7(s) : !record::validUtf8(s)) return;
            c_.tag(src, common, s);
        };
        switch (tag) {
        case 270:
            asciiTag("description");
            break;
        case 271:
            asciiTag("make");
            break;
        case 272:
            asciiTag("model");
            break;
        case 305:
            asciiTag("software");
            break;
        case 306:
            asciiTag("dateTime");
            break;
        case 315:
            asciiTag("artist");
            break;
        case 33432:
            asciiTag("copyright");
            break;
        case 36867:
            asciiTag("dateTimeOriginal");
            break;
        case 42038:
            asciiTag("title");
            break;
        case 274: {
            auto v = unsignedValues(type, count, at, 1);
            if (type == 3 && !v.empty())
                c_.tagNumber(src, "orientation", static_cast<int64_t>(v[0]));
            break;
        }
        case 37510: {
            // UserComment: an 8-byte character code, then the text; read only in ASCII
            if (type == 7 && total > 8) {
                std::string code = bytesAt(at, 8);
                if (code == std::string("ASCII\0\0\0", 8)) {
                    std::string s =
                        trimNuls(bytesAt(at + 8, std::min<uint64_t>(total - 8, kMaxText)));
                    if (!s.empty() && ascii7(s) && s.find_first_not_of(' ') != std::string::npos)
                        c_.tag(src, "comment", s);
                }
            }
            break;
        }
        case 40091:
        case 40092:
        case 40093: {
            std::string s;
            if (type == 1 && utf16le(bytesAt(at, std::min<uint64_t>(total, kMaxText)), s) &&
                !s.empty())
                c_.tag(src, tag == 40091 ? "title" : tag == 40092 ? "comment" : "artist", s);
            break;
        }
        default:
            break;
        }
    }
    // Blocks a TIFF file holds in its IFDs
    if (file_ && ifd.kind == Kind::Main) {
        switch (tag) {
        case 700:
            if (!c_.xmp.present && (type == 1 || type == 7)) {
                c_.xmp.present = true;
                c_.xmp.offset = at;
                c_.xmp.size = std::min<uint64_t>(total, kMaxXmp);
                c_.xmp.source = "tiff";
                if (total > kMaxXmp)
                    c_.say("textCut", at,
                           "The XMP packet is {,} bytes long: the record keeps its first {,}",
                           {total, kMaxXmp});
                readXmpTags(c_, bytesAt(at, c_.xmp.size), at);
            }
            break;
        case 33723:
            parseIptc(c_, at, total);
            break;
        case 34377:
            parsePhotoshop(c_, at, total);
            break;
        case 34675:
            if (!c_.icc.present) {
                c_.icc.present = true;
                c_.icc.offset = at;
                c_.icc.size = total;
                c_.icc.source = "tiff";
                c_.icc.parts = 1;
                readIcc(c_, bytesAt(at, std::min<uint64_t>(total, kMaxInflate)), at);
                c_.icc.profileSize = total;
            }
            break;
        default:
            break;
        }
    }
    // The strips or tiles, and an Exif block's thumbnail
    switch (tag) {
    case 273:
    case 324:
        data_.hasOff = true;
        data_.tiles = tag == 324;
        data_.offType = type;
        data_.offCount = count;
        data_.offAt = at;
        break;
    case 279:
    case 325:
        data_.hasCnt = true;
        data_.cntType = type;
        data_.cntCount = count;
        data_.cntAt = at;
        break;
    case 513: {
        auto v = unsignedValues(type, count, at, 1);
        if (!v.empty()) {
            data_.hasThumb = true;
            data_.thumb = v[0];
        }
        break;
    }
    case 514: {
        auto v = unsignedValues(type, count, at, 1);
        if (!v.empty()) {
            data_.hasThumbLen = true;
            data_.thumbLen = v[0];
        }
        break;
    }
    default:
        break;
    }
    // A TIFF file's image facts
    if (ifd.ifd0) {
        switch (tag) {
        case 256: {
            auto v = unsignedValues(type, count, at, 1);
            if (!v.empty()) {
                facts_.w = true;
                facts_.width = v[0];
            }
            break;
        }
        case 257: {
            auto v = unsignedValues(type, count, at, 1);
            if (!v.empty()) {
                facts_.h = true;
                facts_.height = v[0];
            }
            break;
        }
        case 258:
            facts_.bits = unsignedValues(type, count, at, 64);
            break;
        case 262: {
            auto v = unsignedValues(type, count, at, 1);
            if (!v.empty()) {
                facts_.photometric = true;
                facts_.photo = v[0];
            }
            break;
        }
        case 282: {
            auto v = rationals(type, count, at, 1);
            if (!v.empty()) {
                facts_.hasX = true;
                facts_.x = v[0];
            }
            break;
        }
        case 283: {
            auto v = rationals(type, count, at, 1);
            if (!v.empty()) {
                facts_.hasY = true;
                facts_.y = v[0];
            }
            break;
        }
        case 296: {
            auto v = unsignedValues(type, count, at, 1);
            if (!v.empty()) {
                facts_.hasUnit = true;
                facts_.unit = v[0];
            }
            break;
        }
        case 50706:
            facts_.dng = true;
            break;
        default:
            break;
        }
    }
}

void Tiff::writeValue(record::TreeBuilder& b, const Pending& ifd, uint16_t tag, uint16_t type,
                      uint64_t count, uint64_t at, uint64_t total) {
    const bool tiffLike =
        ifd.kind != Kind::Gps && ifd.kind != Kind::Interop && ifd.kind != Kind::Mpf;
    // MakerNote: a range, never parsed
    if (tiffLike && tag == 37500) return;
    auto cutNote = [&](uint64_t kept) {
        b.boolean("valueCut", true);
        const char* tn = tagName(ifd.kind, tag);
        c_.say("valueCut", at, "The entry {} at {} has {,} values: the record keeps its first {,}",
               {(tn ? std::string(tn) : "tag " + std::to_string(tag)), at, count, kept});
    };
    switch (type) {
    case 2:
    case 129: {
        uint64_t n = std::min<uint64_t>(total, kMaxText);
        std::string raw = bytesAt(at, n);
        bool cut = n < total;
        std::string s = cut ? raw : trimNuls(raw);
        bool ok = type == 2 ? ascii7(s) : record::validUtf8(s);
        if (!ok && type == 129 && cut) {
            // A cut UTF-8 text may end inside a character
            std::string t = cutUtf8(s, s.size());
            ok = record::validUtf8(t);
            if (ok) s = t;
        }
        if (ok) {
            b.string("value", s);
            if (ifd.kind == Kind::Gps && s.size() == 1)
                if (const char* w = letterMeaning(tag, s[0])) b.string("meaning", w);
        } else {
            b.null("value");
            b.string("valueHex", hex(s.substr(0, static_cast<size_t>(kMaxHexBytes))));
            b.string("valueError", type == 2 ? "notAscii" : "notUtf8");
        }
        if (cut) cutNote(n);
        return;
    }
    case 7: {
        uint64_t n = std::min<uint64_t>(total, kMaxHexBytes);
        std::string raw = bytesAt(at, n);
        b.string("value", hex(raw));
        if (n < total) cutNote(n);
        if (tiffLike && (tag == 36864 || tag == 40960) && raw.size() == 4 && ascii7(raw))
            b.string("text", raw);
        if (ifd.kind == Kind::Interop && tag == 2 && raw.size() == 4 && ascii7(raw))
            b.string("text", raw);
        if (ifd.kind == Kind::Mpf && tag == 0xB000 && raw.size() == 4 && ascii7(raw))
            b.string("text", raw);
        if (tiffLike && (tag == 41728 || tag == 41729) && !raw.empty())
            if (const char* w = meaningOf(ifd.kind, tag, static_cast<uint8_t>(raw[0])))
                b.string("meaning", w);
        if (tiffLike && tag == 37510 && total >= 8) {
            std::string code = raw.substr(0, 8);
            const char* cs = code == std::string("ASCII\0\0\0", 8)     ? "ASCII"
                             : code == std::string("UNICODE\0", 8)     ? "UNICODE"
                             : code == std::string("JIS\0\0\0\0\0", 8) ? "JIS"
                             : code == std::string(8, '\0')            ? "undefined"
                                                                       : nullptr;
            if (cs) b.string("charset", cs);
            if (cs && std::string(cs) == "ASCII") {
                std::string s = trimNuls(bytesAt(at + 8, std::min<uint64_t>(total - 8, kMaxText)));
                if (ascii7(s)) b.string("text", s);
            }
        }
        return;
    }
    case 5:
    case 10: {
        auto v = rationals(type, count, at, kMaxValues);
        if (count == 1 && !v.empty()) {
            writeRational(b, "value", v[0]);
        } else {
            b.beginArray("value");
            for (auto& r : v) writeRational(b, "", r);
            b.end();
            if (count > kMaxValues) cutNote(kMaxValues);
        }
        return;
    }
    case 11:
    case 12: {
        uint64_t n = std::min(count, kMaxValues);
        uint32_t ts = typeSize(type);
        std::vector<uint8_t> buf(static_cast<size_t>(n * ts));
        c_.in.read(at, buf.size(), buf.data());
        auto one = [&](std::string_view name, uint64_t i) {
            double d;
            if (ts == 4) {
                uint32_t bits = u32(buf.data() + i * 4);
                float f;
                std::memcpy(&f, &bits, 4);
                d = f;
            } else {
                uint64_t bits = u64(buf.data() + i * 8);
                std::memcpy(&d, &bits, 8);
            }
            std::string t = jsonDouble(d);
            if (t.empty())
                b.null(name);
            else
                b.numberText(name, t, false);
        };
        if (count == 1 && n == 1) {
            one("value", 0);
        } else {
            b.beginArray("value");
            for (uint64_t i = 0; i < n; ++i) one("", i);
            b.end();
            if (count > kMaxValues) cutNote(kMaxValues);
        }
        return;
    }
    default:
        break;
    }
    // Whole numbers: BYTE, SHORT, LONG, LONG8, IFD, IFD8 and the signed ones
    uint32_t ts = typeSize(type);
    uint64_t n = std::min(count, kMaxValues);
    std::vector<uint8_t> buf(static_cast<size_t>(n * ts));
    c_.in.read(at, buf.size(), buf.data());
    bool sign = type == 6 || type == 8 || type == 9 || type == 17;
    auto valueAt = [&](uint64_t i, int64_t& s) -> uint64_t {
        const uint8_t* q = buf.data() + i * ts;
        uint64_t u = ts == 1 ? q[0] : ts == 2 ? u16(q) : ts == 4 ? u32(q) : u64(q);
        if (sign) {
            s = ts == 1   ? static_cast<int8_t>(u)
                : ts == 2 ? static_cast<int16_t>(u)
                : ts == 4 ? static_cast<int32_t>(u)
                          : static_cast<int64_t>(u);
        }
        return u;
    };
    auto put = [&](std::string_view name, uint64_t i) {
        int64_t s = 0;
        uint64_t u = valueAt(i, s);
        if (sign)
            b.integer(name, s);
        else
            b.number(name, u);
    };
    if (count == 1 && n == 1) {
        put("value", 0);
        int64_t s = 0;
        uint64_t u = valueAt(0, s);
        if (!sign) {
            if (tiffLike && tag == 37385)
                b.string("meaning", flashWords(u));
            else if (const char* w = meaningOf(ifd.kind, tag, u))
                b.string("meaning", w);
        }
    } else {
        b.beginArray("value");
        for (uint64_t i = 0; i < n; ++i) put("", i);
        b.end();
        if (count > kMaxValues) cutNote(kMaxValues);
    }
    // Microsoft's XP tags: UTF-16LE text in BYTEs
    if (tiffLike && type == 1 && tag >= 40091 && tag <= 40095) {
        std::string s;
        if (utf16le(bytesAt(at, std::min<uint64_t>(total, kMaxText)), s)) b.string("text", s);
    }
}

void Tiff::dataRanges(const Pending& ifd) {
    // An Exif block's thumbnail (IFD1's JPEGInterchangeFormat and its length)
    if (ifd.thumb && data_.hasThumb && data_.hasThumbLen) {
        uint64_t o = data_.thumb, n = data_.thumbLen;
        if (o <= size_ && n <= size_ - o && n > 0) {
            // Another MPF image's Exif: its thumbnail is a node of that image, not a picture of
            // the file
            if (suffix_.empty()) c_.picture(base_ + o, n, "thumbnail", "exif", "image/jpeg");
            nodes_.push_back({"thumbnail", base_ + o, n});
        } else {
            c_.say("thumbnailOutside", base_ + o,
                   "The thumbnail ({,} bytes at {}) runs past the end of the TIFF data ({})",
                   {n, base_ + o, base_ + size_});
        }
    }
    if (!data_.hasOff) return;
    const char* what = data_.tiles ? "tiles" : "strips";
    if (!data_.hasCnt || data_.cntCount != data_.offCount) {
        c_.say("stripCounts", data_.offAt,
               "The {} IFD's {}: the offsets and the byte counts aren't as many: their ranges "
               "aren't given",
               {ifd.name, what});
        return;
    }
    // Their hull, each one checked: read a piece at a time, never kept
    uint64_t count = data_.offCount;
    c_.count(count);
    uint64_t lo = UINT64_MAX, hi = 0, bytes = 0, outside = 0, firstOut = 0;
    uint32_t os = typeSize(data_.offType), cs = typeSize(data_.cntType);
    for (uint64_t i = 0; i < count;) {
        uint64_t take = std::min<uint64_t>(count - i, 8192);
        auto o = unsignedValues(data_.offType, take, data_.offAt + i * os, take);
        auto n = unsignedValues(data_.cntType, take, data_.cntAt + i * cs, take);
        if (o.size() != take || n.size() != take) return;
        for (uint64_t k = 0; k < take; ++k) {
            if (o[k] > size_ || n[k] > size_ - o[k]) {
                if (!outside) firstOut = o[k];
                ++outside;
                continue;
            }
            lo = std::min(lo, o[k]);
            hi = std::max(hi, o[k] + n[k]);
            bytes += n[k];
        }
        i += take;
    }
    if (outside)
        c_.say("stripOutside", base_ + firstOut,
               "The {} IFD's {}: {,} of {,} run past the end of the TIFF data (the first at {})",
               {ifd.name, what, outside, count, base_ + firstOut});
    if (lo != UINT64_MAX)
        nodes_.push_back(
            {ifd.name + " " + what + " (" + grouped(count) + ", " + grouped(bytes) + " bytes)",
             base_ + lo, hi - lo});
}

void Tiff::afterGps() {
    Gps& g = c_.gps;
    if (c_.hasGps) return; // the first Exif block's
    auto degrees = [&](const std::vector<Rational>& v, const std::string& ref, char neg, char pos,
                       const char* what, std::string& out) {
        if (v.empty() || ref.empty()) return false;
        if (v.size() != 3) {
            c_.say("gpsValue", gps_.at, "{}{} has {} values, not 3",
                   {std::string("The GPS "), what, v.size()});
            return false;
        }
        double d = 0;
        static const double scale[3] = {1, 60, 3600};
        for (int i = 0; i < 3; ++i) {
            if (v[i].den == 0) {
                c_.say("gpsValue", gps_.at,
                       "{}{} has a value with a denominator of 0: not a number",
                       {std::string("The GPS "), what});
                return false;
            }
            d += static_cast<double>(v[i].num) / static_cast<double>(v[i].den) / scale[i];
        }
        if (ref.size() != 1 || (ref[0] != neg && ref[0] != pos)) {
            c_.say("gpsValue", gps_.at, "{}{}'s reference is \"{}\", not {} or {}",
                   {std::string("The GPS "), what, ref, pos, neg});
            return false;
        }
        if (ref[0] == neg) d = -d;
        out = jsonDouble(d);
        return !out.empty();
    };
    bool any = false;
    if (degrees(gps_.lat, gps_.latRef, 'S', 'N', "latitude", g.latitude)) {
        g.hasLatitude = true;
        any = true;
    }
    if (degrees(gps_.lon, gps_.lonRef, 'W', 'E', "longitude", g.longitude)) {
        g.hasLongitude = true;
        any = true;
    }
    if (gps_.hasAlt) {
        if (gps_.alt.den == 0) {
            c_.say("gpsValue", gps_.at, "The GPS altitude has a denominator of 0: not a number");
        } else {
            std::string d = exactDecimal(gps_.alt.num, gps_.alt.den);
            if (d.empty())
                d = jsonDouble(static_cast<double>(gps_.alt.num) /
                               static_cast<double>(gps_.alt.den));
            g.altitude = d;
            g.hasAltitude = true;
            any = true;
        }
    }
    if (gps_.hasAltRef) {
        g.hasAltitudeRef = true;
        g.altitudeRef = static_cast<int>(gps_.altRef);
        any = true;
    }
    // The time of day in UTC (whole hours and minutes, seconds as their exact decimal), the date
    std::string time;
    if (gps_.time.size() == 3) {
        std::string h = exactDecimal(gps_.time[0].num, gps_.time[0].den);
        std::string m = exactDecimal(gps_.time[1].num, gps_.time[1].den);
        std::string s = exactDecimal(gps_.time[2].num, gps_.time[2].den);
        auto two = [](const std::string& t) { return t.size() == 1 ? "0" + t : t; };
        bool whole = !h.empty() && !m.empty() && h.find('.') == std::string::npos &&
                     m.find('.') == std::string::npos && h[0] != '-' && m[0] != '-' && !s.empty() &&
                     s[0] != '-';
        if (whole) {
            std::string sec = s;
            size_t dot = sec.find('.');
            std::string ip = dot == std::string::npos ? sec : sec.substr(0, dot);
            time = two(h) + ":" + two(m) + ":" + two(ip) +
                   (dot == std::string::npos ? "" : sec.substr(dot));
        } else {
            c_.say("gpsValue", gps_.at, "{}",
                   {"The GPS time stamp isn't a time of day in whole hours "
                    "and minutes: left out"});
        }
    }
    std::string date;
    if (!gps_.date.empty()) {
        const std::string& d = gps_.date;
        bool ok = d.size() == 10 && d[4] == ':' && d[7] == ':';
        for (size_t i = 0; ok && i < 10; ++i)
            if (i != 4 && i != 7 && (d[i] < '0' || d[i] > '9')) ok = false;
        if (ok)
            date = d.substr(0, 4) + "-" + d.substr(5, 2) + "-" + d.substr(8, 2);
        else
            c_.say("gpsValue", gps_.at, "The GPS date stamp \"{}\" isn't YYYY:MM:DD: left out",
                   {d});
    }
    if (!date.empty() && !time.empty()) {
        g.timestamp = date + "T" + time + "Z";
        any = true;
    } else if (!date.empty()) {
        g.date = date;
        any = true;
    } else if (!time.empty()) {
        g.time = time;
        any = true;
    }
    c_.hasGps = any;
}

void Tiff::imageFacts() {
    Image& im = c_.image;
    if (facts_.dng) c_.raw = "dng";
    if (facts_.w) {
        im.hasWidth = true;
        im.width = facts_.width;
    }
    if (facts_.h) {
        im.hasHeight = true;
        im.height = facts_.height;
    }
    if (!facts_.bits.empty()) {
        bool same = std::all_of(facts_.bits.begin(), facts_.bits.end(),
                                [&](uint64_t v) { return v == facts_.bits[0]; });
        if (same) {
            im.bitDepth = std::to_string(facts_.bits[0]);
        } else {
            im.bitDepth = "[";
            for (size_t i = 0; i < facts_.bits.size(); ++i)
                im.bitDepth += (i ? "," : "") + std::to_string(facts_.bits[i]);
            im.bitDepth += "]";
        }
    }
    if (facts_.photometric) {
        if (const char* w = meaningOf(Kind::Main, 262, facts_.photo)) {
            im.colorKey = "colorSpace";
            im.colorText = w;
        }
    }
    if (facts_.hasX && facts_.hasY) {
        im.hasResolution = true;
        im.resX = resolutionText(facts_.x);
        im.resY = resolutionText(facts_.y);
        if (facts_.hasUnit) im.resUnit = unitWord(facts_.unit);
        im.resSource = "tiff";
    }
}

} // namespace

bool parseExif(Ctx& c, uint64_t offset, uint64_t size) {
    if (c.tiffSeen)
        c.say("exifTwice", offset,
              "A second Exif block, at {}: its IFDs are read too, their names with -2", {offset});
    c.tiffSeen = true;
    Tiff t(c, offset, size, false);
    return t.read();
}

bool parseOtherExif(Ctx& c, uint64_t offset, uint64_t size, const std::string& suffix) {
    Tiff t(c, offset, size, false);
    t.other(suffix);
    return t.read();
}

bool readMpf(Ctx& c, uint64_t offset, uint64_t size, bool index, const std::string& attrName,
             MpfBlock& out) {
    Tiff t(c, offset, size, false);
    t.mpfBlock(out, index, attrName);
    return t.read();
}

void parseTiffFile(Ctx& c) {
    // CR2 (Canon) says itself at offset 8: "CR", its major and minor version
    uint8_t h[12];
    if (c.in.read(0, 12, h) && h[8] == 'C' && h[9] == 'R') c.raw = "cr2";
    Tiff t(c, 0, c.in.size(), true);
    t.read();
    if (c.raw == "cr2") {
        c.details().number("cr2Major", h[10]);
        c.details().number("cr2Minor", h[11]);
    }
}

} // namespace bineye::media
