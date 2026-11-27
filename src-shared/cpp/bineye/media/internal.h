#pragma once
// Parse media's shared parts (task 145): the byte reader, the parse's context (its limits, its
// warnings, the record's sections) and the small helpers every format uses. media.h says the
// rules; ENGINE.md, "Parse media", the record.
#include "media/media.h"
#include "record/tree_record.h"

#include <cstdint>
#include <cstring>
#include <initializer_list>
#include <memory>
#include <set>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <vector>

namespace bineye::media {

// ---- limits ------------------------------------------------------------------------------------

// IFDs inside IFDs (IFD0 → Exif → Interop is 3; a SubIFD's Exif 4)
inline constexpr int kMaxIfdDepth = 8;
// Boxes inside boxes (a HEIC's meta → iprp → ipco → colr is 4)
inline constexpr int kMaxBoxDepth = 32;
// A tag's or a field's text in the record (an ASCII value, a tag); past it, cut with a warning
inline constexpr size_t kMaxText = 64 * 1024;
// A comment's or a text chunk's text (JPEG's COM, PNG's tEXt, zTXt and iTXt, GIF's comments)
inline constexpr size_t kMaxComment = 1024 * 1024;
// XMP's packet, its extended parts joined
inline constexpr uint64_t kMaxXmp = uint64_t{16} << 20;
// An entry's values in the record (a StripOffsets of 100,000 strips keeps its first 1,024)
inline constexpr uint64_t kMaxValues = 1024;
// An UNDEFINED or BYTE value's bytes as hex
inline constexpr uint64_t kMaxHexBytes = 1024;
// An inflated zTXt, iTXt or iCCP, at most
inline constexpr uint64_t kMaxInflate = uint64_t{16} << 20;
// Warnings kept (the rest counted)
inline constexpr size_t kMaxWarnings = 1000;
// Pictures kept
inline constexpr size_t kMaxPictures = 4096;

// ---- the input ---------------------------------------------------------------------------------

class Bytes {
public:
    explicit Bytes(const Rope& r) : rope_(r), size_(r.size()) {}
    uint64_t size() const { return size_; }
    // [offset, offset + n) is inside the input
    bool has(uint64_t offset, uint64_t n) const { return offset <= size_ && n <= size_ - offset; }
    // Copies [offset, offset + n) into dst; false, copying nothing, when it isn't all there
    bool read(uint64_t offset, size_t n, void* dst) {
        if (!has(offset, n)) return false;
        if (n) rope_.read(offset, n, static_cast<uint8_t*>(dst));
        touched_ += n;
        return true;
    }
    // The bytes as a string (they must be there: has() first)
    std::string str(uint64_t offset, size_t n) {
        std::string s(n, '\0');
        if (!read(offset, n, s.data())) s.clear();
        return s;
    }
    const Rope& rope() const { return rope_; }
    uint64_t touched() const { return touched_; }

private:
    const Rope& rope_;
    uint64_t size_;
    uint64_t touched_ = 0;
};

inline uint16_t be16(const uint8_t* p) {
    return static_cast<uint16_t>((p[0] << 8) | p[1]);
}
inline uint32_t be32(const uint8_t* p) {
    return (uint32_t{p[0]} << 24) | (uint32_t{p[1]} << 16) | (uint32_t{p[2]} << 8) | p[3];
}
inline uint64_t be64(const uint8_t* p) {
    return (uint64_t{be32(p)} << 32) | be32(p + 4);
}
inline uint16_t le16(const uint8_t* p) {
    return static_cast<uint16_t>(p[0] | (p[1] << 8));
}
inline uint32_t le24(const uint8_t* p) {
    return uint32_t{p[0]} | (uint32_t{p[1]} << 8) | (uint32_t{p[2]} << 16);
}
inline uint32_t le32(const uint8_t* p) {
    return uint32_t{p[0]} | (uint32_t{p[1]} << 8) | (uint32_t{p[2]} << 16) | (uint32_t{p[3]} << 24);
}
inline uint64_t le64(const uint8_t* p) {
    return uint64_t{le32(p)} | (uint64_t{le32(p + 4)} << 32);
}

// ---- small helpers -----------------------------------------------------------------------------

// Sorts by `less`, keeping equal items in their order: the structure's few nodes, a JPEG's ICC
// parts (small, so an insertion sort, and less code than std::sort's)
template <class T, class Less>
void insertionSort(std::vector<T>& v, Less less) {
    for (size_t i = 1; i < v.size(); ++i) {
        for (size_t j = i; j > 0 && less(v[j], v[j - 1]); --j) std::swap(v[j], v[j - 1]);
    }
}

// Bytes as hex, upper case, no spaces ("FFD8FF")
std::string hex(const uint8_t* p, size_t n);
inline std::string hex(std::string_view s) {
    return hex(reinterpret_cast<const uint8_t*>(s.data()), s.size());
}
// Bytes as hex with spaces ("FF D8 FF"), for words
std::string spacedHex(const uint8_t* p, size_t n);
// A FourCC or chunk name as text when it's printable ASCII, else its hex ("0x00FF1234")
std::string fourcc(const uint8_t* p, size_t n = 4);
// A rational's exact decimal, when its denominator (reduced) has no prime but 2 and 5: "12.25",
// "-0.5", "72"; "" when it has none (1/3) or the denominator is 0
std::string exactDecimal(int64_t num, uint64_t den);
// A double as JSON writes it, the shortest digits that read back as it; "" for an infinity or NaN
std::string jsonDouble(double d);
// A number with its thousands, for words ("1,048,576")
std::string grouped(uint64_t n);
// A text cut to `max` bytes at a UTF-8 character's boundary
std::string cutUtf8(const std::string& s, size_t max);
// ISO 8859-1 (Latin-1) bytes as UTF-8 (PNG's tEXt and zTXt are Latin-1)
std::string latin1(std::string_view s);

// Inflates a zlib stream (PNG's zTXt, iTXt and iCCP) into `out`, at most `max` bytes: false with
// `why` ("damaged", "truncated", "large") when it can't
bool inflateZlib(const std::string& in, uint64_t max, std::string& out, std::string& why);

// ---- the context -------------------------------------------------------------------------------

// A common name from one block (record's tags): its source, name and value (text, or a number)
struct Tag {
    std::string source, name;
    bool isNumber = false;
    std::string text;
    int64_t number = 0;
};

struct Warning {
    std::string code;
    uint64_t offset = 0;
    std::string text;
};

// The image's facts, as the file states them (absent when it doesn't)
struct Image {
    bool hasWidth = false, hasHeight = false;
    uint64_t width = 0, height = 0;
    std::string bitDepth;  // JSON: 8, or [8,8,8]
    std::string colorKey;  // "colorType" or "colorSpace"
    std::string colorText; // its words
    bool hasFrames = false;
    uint64_t frames = 0;
    bool hasResolution = false;
    std::string resX, resY; // JSON numbers, or {"num":..,"den":..} objects
    std::string resUnit;    // "inch", "centimetre", "metre", "none", or "" (none stated)
    std::string resSource;  // where it's stated: "jfif", "png:pHYs", "tiff", "bmp", "exif"
};

// An Exif block's IFD0 resolution: the image's when its format's own header states none
struct ExifResolution {
    bool present = false;
    std::string x, y, unit;
};

struct Gps {
    bool hasLatitude = false, hasLongitude = false, hasAltitude = false, hasAltitudeRef = false;
    std::string latitude, longitude, altitude; // JSON numbers
    int altitudeRef = 0;
    std::string timestamp; // ISO 8601 UTC, "" when not stated
    std::string date, time;
};

// The ICC profile (JPEG's APP2 parts joined, PNG's iCCP inflated, a box, a BMP's embedded one)
struct Icc {
    bool present = false;
    uint64_t offset = 0, size = 0; // its range in the input (the first part's for a split one)
    uint64_t profileSize = 0;      // its size as joined or inflated
    std::string description;       // what its desc or mluc tag says (UTF-8), "" when none
    bool hasDescription = false;
    std::string source; // "jpeg:APP2", "png:iCCP", "isobmff:colr", "bmp", "webp:ICCP", "tiff"
    int parts = 0;
};

struct Xmp {
    bool present = false;
    uint64_t offset = 0, size = 0; // the standard packet's range
    std::string source;
    // Its text when it isn't its range's bytes (an inflated iTXt): used instead of them
    bool hasText = false;
    std::string text;
    // JPEG's extended XMP: the parts by their offset in the full packet, under one GUID
    std::string guid;
    uint64_t fullLength = 0;
    std::vector<std::pair<uint64_t, std::pair<uint64_t, uint64_t>>> extended; // at, (offset, n)
};

// A warning's value (Ctx::say): a text, a character, or a whole number
struct Arg {
    enum Kind : uint8_t { Text, Char, Unsigned, Signed } kind;
    std::string_view text;
    char ch = 0;
    uint64_t u = 0;
    int64_t i = 0;
    Arg(const char* t) : kind(Text), text(t) {}
    Arg(const std::string& t) : kind(Text), text(t) {}
    Arg(std::string_view t) : kind(Text), text(t) {}
    Arg(char c) : kind(Char), ch(c) {}
    template <class T, std::enable_if_t<std::is_integral_v<T> && std::is_unsigned_v<T>, int> = 0>
    Arg(T v) : kind(Unsigned), u(v) {}
    template <class T, std::enable_if_t<std::is_integral_v<T> && std::is_signed_v<T> &&
                                            !std::is_same_v<T, char>,
                                        int> = 0>
    Arg(T v) : kind(Signed), i(v) {}
};

class Ctx {
public:
    Ctx(const Rope& in, record::TreeRecord& rec, const Options& o);

    Bytes in;
    record::TreeRecord& rec;
    const Options& opt;

    // Counts `n` entries read (IFD entries, segments, chunks, blocks, boxes): past Most entries,
    // LimitReached; every few hundred, the cancel check
    void count(uint64_t n = 1);
    void warn(std::string code, uint64_t offset, std::string text);
    // A warning in words from a pattern: each {} is the next value, {,} the next number with its
    // thousands grouped (one function, so each call's words cost no code of their own)
    void say(std::string_view code, uint64_t offset, const char* words,
             std::initializer_list<Arg> args = {});
    // A text that's longer than `max` is cut, with a warning naming where
    std::string capText(const std::string& s, size_t max, uint64_t offset,
                        const std::string& where);
    void tag(std::string source, std::string name, std::string text);
    void tagNumber(std::string source, std::string name, int64_t n);
    void picture(uint64_t offset, uint64_t size, std::string kind, std::string source,
                 std::string mime);

    // The record's sections, each its own cursor (record::TreeBuilder), begun when first used
    record::TreeBuilder& structure();
    record::TreeBuilder& exif();
    record::TreeBuilder& iptc();
    record::TreeBuilder& comments();
    // The format's own facts: an object named after it ("jpeg", "png"...)
    record::TreeBuilder& details();
    // A structure node [offset, offset + size): its name, offset and size; open() to add children
    void node(const std::string& name, uint64_t offset, uint64_t size);
    void openNode(const std::string& name, uint64_t offset, uint64_t size);
    void closeNode();

    std::string word; // the format's word ("jpeg")
    std::string mime; // its media type
    std::string raw;  // a camera raw the file states ("dng", "cr2"), else ""
    Image image;
    ExifResolution exifRes;
    Gps gps;
    bool hasGps = false;
    Icc icc;
    Xmp xmp;
    std::vector<Tag> tags;
    std::vector<Warning> warnings;
    uint64_t warningsMore = 0;
    struct Pic {
        uint64_t offset, size;
        std::string kind, source, mime;
    };
    std::vector<Pic> pictures;
    bool tiffSeen = false;           // an Exif block read (a second one is a warning)
    std::set<std::string> exifNames; // the exif object's IFD names, each once

    // Writes the whole record (the root and its sections, in their order)
    void write(ChunkSink& out);

private:
    uint64_t entries_ = 0;
    std::unique_ptr<record::TreeBuilder> structure_, exif_, iptc_, comments_, details_;
    std::vector<size_t> nodeDepth_;
};

// ---- the formats -------------------------------------------------------------------------------

void parseJpeg(Ctx& c);
void parsePng(Ctx& c);
void parseGif(Ctx& c);
void parseWebp(Ctx& c);
void parseTiffFile(Ctx& c);
void parseBmp(Ctx& c);
void parseHeif(Ctx& c);

// An Exif block: a TIFF header and its IFDs at [offset, offset + size) of the input (JPEG's APP1
// after its "Exif\0\0", PNG's eXIf, WebP's EXIF, HEIC's Exif item). Its IFDs go to the record's
// exif, its GPS to gps, its common names to tags (source "exif"), its thumbnail to pictures;
// structure nodes under the one open. False, with a warning, when it isn't one
bool parseExif(Ctx& c, uint64_t offset, uint64_t size);
// XMP's packet at [offset, offset + size) (its standard part): its common names to tags
void readXmpTags(Ctx& c, const std::string& packet, uint64_t offset);
// IPTC IIM datasets at [offset, offset + size) (Photoshop's 8BIM 0x0404 resource)
void parseIptc(Ctx& c, uint64_t offset, uint64_t size);
// Photoshop's image resources (APP13's "Photoshop 3.0\0", a TIFF's tag 34377) at [offset, +size)
void parsePhotoshop(Ctx& c, uint64_t offset, uint64_t size);
// An ICC profile's facts from its bytes (joined or inflated): its size and its description
void readIcc(Ctx& c, const std::string& profile, uint64_t offset);

} // namespace bineye::media
