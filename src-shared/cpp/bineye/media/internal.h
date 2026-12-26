#pragma once
#include "detect/catalog.h"
// Parse media's shared parts: the byte reader, the parse's context (its limits, its
// warnings, the record's sections) and the small helpers every format uses. media.h says the
// rules; ENGINE.md, "Parse media", the record.
#include "media/media.h"
#include "record/tree_record.h"

#include <cstdint>
#include <cstring>
#include <initializer_list>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <vector>

namespace bineye::media {

class Ctx;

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
// A picture decoded (ID3's unsynchronisation, a compressed ID3v2.3 frame, base64 in a Vorbis
// comment, an Ogg packet joined over pages), a frame decompressed, a metadata packet or block read
// whole (a Vorbis comment header, a FLAC VORBIS_COMMENT): at most this many bytes
inline constexpr uint64_t kMaxDecoded = uint64_t{16} << 20;
// An Ogg page's greatest size: 27 bytes, 255 lacing values, 255 segments of 255 (RFC 3533)
inline constexpr uint64_t kMaxOggPage = 65307;

// ---- the input ---------------------------------------------------------------------------------

class Bytes {
public:
    explicit Bytes(const Rope& r) : rope_(&r), size_(r.size()) {}
    explicit Bytes(detect::detail::Reader& reader) : reader_(&reader), size_(reader.size()) {}
    uint64_t size() const { return size_; }
    // [offset, offset + n) is inside the input
    bool has(uint64_t offset, uint64_t n) const { return offset <= size_ && n <= size_ - offset; }
    // Copies [offset, offset + n) into dst; false, copying nothing, when it isn't all there
    bool read(uint64_t offset, size_t n, void* dst) {
        if (!has(offset, n)) return false;
        if (reader_) {
            if (!reader_->read(offset, n, dst)) return false;
        } else if (n && rope_->read(offset, n, static_cast<uint8_t*>(dst)) != n) {
            return false;
        }
        touched_ += n;
        return true;
    }
    // The bytes as a string (they must be there: has() first)
    std::string str(uint64_t offset, size_t n) {
        std::string s(n, '\0');
        if (!read(offset, n, s.data())) s.clear();
        return s;
    }
    const Rope& rope() const { return *rope_; }
    uint64_t touched() const { return touched_; }

private:
    const Rope* rope_ = nullptr;
    detect::detail::Reader* reader_ = nullptr;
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

// Bytes that aren't one range of the input, held in memory (an unsynchronised ID3 tag, an Ogg
// packet over pages, a decompressed frame): `runs` say where they came from, each (its first byte
// here, its offset in the input); a run lasts to the next one. A decompressed piece has no runs
struct Piece {
    std::string bytes;
    std::vector<std::pair<uint64_t, uint64_t>> runs;
    // The input's offset of byte `p` (its run's), and whether [p, p + n) is one range of the input
    uint64_t at(uint64_t p) const;
    bool plain(uint64_t p, uint64_t n) const;
    // Appends [offset, offset + n) of the input as a new run; false when it isn't all there
    bool add(Bytes& in, uint64_t offset, size_t n);
};

// A structure's bytes by their position in it: the input's own range [base, base + size), read
// as asked, or a Piece in memory. Readers of structures that can be either (an ID3 tag plain or
// unsynchronised, Vorbis comments in a FLAC block or an Ogg packet) read through it
class Src {
public:
    Src(Bytes& in, uint64_t base, uint64_t size) : in_(&in), base_(base), size_(size) {}
    Src(Bytes& in, const Piece& p) : in_(&in), piece_(&p), size_(p.bytes.size()) {}
    uint64_t size() const { return size_; }
    bool has(uint64_t pos, uint64_t n) const { return pos <= size_ && n <= size_ - pos; }
    bool read(uint64_t pos, size_t n, void* dst);
    // The bytes, "" when they aren't all there
    std::string str(uint64_t pos, size_t n);
    // The input's offset of byte `pos`, and whether [pos, pos + n) is one range of the input
    uint64_t at(uint64_t pos) const { return piece_ ? piece_->at(off_ + pos) : base_ + pos; }
    bool plain(uint64_t pos, uint64_t n) const {
        return piece_ ? piece_->plain(off_ + pos, n) : true;
    }
    bool inMemory() const { return piece_ != nullptr; }
    // A part of it as a Src of its own
    Src sub(uint64_t pos, uint64_t n) const;
    Bytes& in() { return *in_; }

private:
    Bytes* in_;
    const Piece* piece_ = nullptr;
    uint64_t base_ = 0, size_ = 0, off_ = 0; // off_: a sub's first byte in the piece
};

// A rational member {num, den, decimal}: decimal only where it's exact
void rationalMember(record::TreeBuilder& b, std::string_view name, uint64_t num, uint64_t den);
// A rate: a whole number when den divides num, else rationalMember's object
void rateMember(record::TreeBuilder& b, std::string_view name, uint64_t num, uint64_t den);
// a * b, false when it overflows
bool mul64(uint64_t a, uint64_t b, uint64_t& out);
// num / den reduced (den > 0)
void reduce(uint64_t& num, uint64_t& den);
// UTF-16 to UTF-8 (`big`: big-endian); false at a lone surrogate or an odd length
bool utf16(std::string_view s, bool big, std::string& out);
bool isAscii(std::string_view s);
// ASCII text kept as such, else null with its hex and reason ("notAscii"): a chunk whose encoding
// isn't stated (RIFF INFO, AIFF's text chunks, bext)
void asciiMember(record::TreeBuilder& b, std::string_view name, const std::string& text);
// AsciiMember, or with a Text encoding chosen the text in it (Ctx::legacy); the text
// the common names take ("" when it isn't ASCII and none is chosen)
std::string legacyMember(Ctx& c, record::TreeBuilder& b, std::string_view name,
                         const std::string& text, uint64_t offset, std::string_view field);
// Trailing NULs (and spaces, `spaces`) off: ID3v1's fields, bext's, INFO's
std::string trimEnd(std::string s, bool spaces);
// A picture type's words (ID3v2's APIC table, which FLAC's PICTURE uses too), or nullptr
const char* pictureTypeName(uint64_t t);
// ID3v1's genre names (ID3v2.3's appendix A: 0 to 79, and Winamp's 80 to 125), or nullptr
const char* genreName(uint64_t g);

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
    // Where it's stated, for the video formats' ("quicktime:location.ISO6709",
    // "udta:©xyz", "3gpp:loci"); "" for Exif's, whose source is the exif object
    std::string source;
    std::string text; // ISO 6709's string as stated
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
    // The entries left before Most entries (a walk that stops with a warning instead)
    uint64_t entriesLeft() const {
        return opt.maxEntries > entries_ ? opt.maxEntries - entries_ : 0;
    }
    void warn(std::string code, uint64_t offset, std::string text);
    // Text the specifications define as ISO-8859-1 or ASCII, in the chosen Text
    // encoding (opt.textEncoding; legacyOn() false: as the specifications say). `bytes` are the
    // input's from `offset`, or a Src's from `pos` (an unsynchronised ID3 tag: each byte's own
    // offset); a unit the encoding doesn't define is U+FFFD, with a warning naming `field` and the
    // unit's offset
    bool legacyOn() const { return opt.textEncoding != nullptr; }
    std::string legacy(std::string_view bytes, uint64_t offset, std::string_view field,
                       const Src* s = nullptr, uint64_t pos = 0);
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
    // A JPEG's MPF index and attribute IFDs, its images (an object)
    record::TreeBuilder& mpf();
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
    // An audio file's attached picture: its type (-1: not stated), description and
    // size as stated, and `decoded` ("unsync", "zlib", "base64", "pages") with its bytes when the
    // file doesn't store it plainly. One for each of `pictures` once the first is asked for
    struct AudioPic {
        int64_t type = -1;
        std::string description;
        bool hasDescription = false;
        bool hasDims = false;
        uint64_t width = 0, height = 0, depth = 0, colors = 0;
        std::string decoded;
        std::string bytes;
    };
    std::vector<AudioPic> audioPics;
    // A picture at [offset, offset + size) (the encoded bytes' range when decoded); nullptr past
    // kMaxPictures
    AudioPic* audioPicture(uint64_t offset, uint64_t size, std::string source, std::string mime);

    // ---- audio ---------------------------------------------------------------------------------
    // The duration in seconds, num / den, as the file states it or as computed exactly from it;
    // `from` names the source ("samples", "xing", "vbri", "frames", "granule", "mvhd", "mdhd")
    bool hasDuration = false;
    uint64_t durationNum = 0, durationDen = 1;
    std::string durationFrom;
    void duration(uint64_t num, uint64_t den, std::string from);
    // The duration an MP4's edit lists play (their segments summed), beside mvhd's
    bool hasPlayed = false;
    uint64_t playedNum = 0, playedDen = 1;
    std::string playedFrom;
    // The streams: an array, each item its object (objectAt where it has a range)
    record::TreeBuilder& streams();
    // The chapters: an array, each {start, unit, end, title, source, ...}
    record::TreeBuilder& chapters();
    // A member of tags[source] beside its common names (an ID3 tag's header, its frames): built
    // detached, attached after them in the order first asked for
    record::TreeBuilder& tagMember(const std::string& source, const char* name, bool array);
    // A common name with several values (two ARTIST comments): joined by "; " in their order
    void tagJoin(const std::string& source, const std::string& name, const std::string& text);
    // A source name not used yet: `base`, else "base-2", "base-3"...
    std::string freshSource(const std::string& base);
    bool tiffSeen = false;           // an Exif block read (a second one is a warning)
    std::set<std::string> exifNames; // the exif object's IFD names, each once
    std::set<std::string> mpfNames;  // the mpf object's IFD names, each once

    // Writes the whole record (the root and its sections, in their order)
    void write(ChunkSink& out);

private:
    uint64_t entries_ = 0;
    std::unique_ptr<record::TreeBuilder> structure_, exif_, mpf_, iptc_, comments_, details_,
        streams_, chapters_;
    struct TagMember {
        std::string source, name;
        std::unique_ptr<record::TreeBuilder> b;
    };
    std::vector<TagMember> tagMembers_;
    std::vector<std::string> tagSources_;
    void noteSource(const std::string& s);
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
void parseMp3(Ctx& c);
void parseFlac(Ctx& c);
void parseOgg(Ctx& c);
void parseWav(Ctx& c);
void parseAiff(Ctx& c);
void parseM4a(Ctx& c); // M4A and the movies (MP4, MOV, 3GP)
void parseMatroska(Ctx& c);
void parseAvi(Ctx& c);
void parseFlv(Ctx& c);
void parseAsf(Ctx& c); // ASF, WMV and WMA

// ---- video's shared helpers --------------------------------------------------------------------

// A WAVEFORMATEX format tag's name (WAV's and AVI's), or nullptr
const char* waveFormatName(uint32_t tag);
// A BITMAPINFOHEADER compression FourCC's codec name (AVI's and ASF's), or nullptr
const char* videoCodecName(const std::string& fourcc);
// For Detect: an ASF file's word by its Header Object's stream types ("wmv", "wma",
// "asf"), the objects' headers walked
std::string asfWord(Bytes& in);

// Seconds since 1970-01-01 UTC as ISO 8601 ("2026-11-27T10:20:30Z"), with `nanos` as a fraction
// when not 0 ("…30.5Z"); "" past year 9999 or before year 1
std::string isoDate(int64_t seconds, uint32_t nanos = 0);
// ITU-T H.273's code points' names (colour primaries, transfer characteristics, matrix
// coefficients), as MP4's colr, Matroska's Colour and VP9's vpcC state them; nullptr when unknown
const char* primariesName(uint64_t v);
const char* transferName(uint64_t v);
const char* matrixName(uint64_t v);
// An ISO 6709 point ("+37.3349-122.0090+010.000/", degrees, or degrees and minutes and seconds)
// into c.gps with its source; a warning when it isn't one
void iso6709(Ctx& c, const std::string& s, uint64_t offset, const std::string& source);
// A double's exact value times mul / div as num / den, reduced (a binary double is a fraction whose
// denominator is a power of two): false when it's negative, not finite, or past 64 bits
bool exactRatio(double d, uint64_t mul, uint64_t div, uint64_t& num, uint64_t& den);
// A signed rational member {num, den, decimal} (decimal only where it's exact)
void signedRationalMember(record::TreeBuilder& b, std::string_view name, int64_t num, uint64_t den);

// ---- audio's shared readers --------------------------------------------------------------------

// An MPEG audio frame header (MPEG-1 and MPEG-2 audio, and MPEG 2.5), its 4 bytes read
struct MpegHeader {
    int version = 1; // 1 (MPEG-1), 2 (MPEG-2), 25 (MPEG 2.5)
    int layer = 3;
    uint32_t bitrate = 0; // bits a second; 0 for the free format
    uint32_t sampleRate = 0;
    uint32_t samples = 0;   // a frame's samples per channel
    uint32_t frameSize = 0; // its bytes, its header's included; 0 for the free format
    int mode = 0, modeExtension = 0, emphasis = 0, bitrateIndex = 0;
    bool crc = false, padding = false, privateBit = false, copyright = false, original = false;
};
// A valid header (the sync, and no reserved version, layer, bitrate, sample rate or emphasis)
bool mpegHeader(const uint8_t* p, MpegHeader& h);
// Two headers of one stream: the same version, layer and sample rate
inline bool sameStream(const MpegHeader& a, const MpegHeader& b) {
    return a.version == b.version && a.layer == b.layer && a.sampleRate == b.sampleRate;
}
// For Detect: an ISOBMFF file's tracks by their handlers, from moov (its top-level boxes walked,
// mdat skipped by its size): 1 all audio ('soun'), 2 any other, 0 no moov or no track
int mp4TrackKinds(Bytes& in);
// For Detect: a QuickTime file without ftyp has a moov among its top-level boxes
bool hasMoov(Bytes& in);
// For Detect: an EBML header's DocType ("matroska", "webm"), "" when it has none or
// isn't one (its elements read within the first 4 KiB)
std::string ebmlDocType(Bytes& in);

// An ID3v2 tag (2.2, 2.3, 2.4) whose header is at `at`, inside [at, limit): its frames to
// tags[source] (the common names, every frame with its range), its pictures, its chapters (CHAP),
// its structure node. Its whole size (header, frames, padding, footer), cut to `limit`; 0 when
// it isn't a tag (a warning)
uint64_t readId3v2(Ctx& c, uint64_t at, uint64_t limit, const std::string& source);
// An ID3v2.4 tag appended at the end, its footer ("3DI") at `footer`: the tag's first byte, or
// `footer` + 10 when it isn't one
uint64_t readId3v2Footer(Ctx& c, uint64_t footer, uint64_t floor);
// ID3v1 or v1.1 (its 128 bytes at `at`, "TAG")
void readId3v1(Ctx& c, uint64_t at);
// APEv2 (or v1) whose 32-byte footer is at `footer`, no lower than `floor`: its items' keys and
// values to tags["ape"]; the tag's first byte (its header's, when it has one), or `footer` + 32
// when it isn't one
uint64_t readApe(Ctx& c, uint64_t footer, uint64_t floor);
// Vorbis comments (the Vorbis I specification, 5.2.1) in `s` (the comment header after its
// packet type and "vorbis", OpusTags after its magic, a FLAC VORBIS_COMMENT block): the vendor,
// each comment with its range, the common names, METADATA_BLOCK_PICTURE (base64 FLAC pictures),
// CHAPTERxxx. To tags[source]; the vendor string ("" when there's none)
std::string readVorbisComments(Ctx& c, Src s, const std::string& source);
// A FLAC PICTURE block's body in `s` (RFC 9639, 8.8): a picture. `decoded` says how its bytes
// came ("base64", "pages"), "" when they're the input's own; the encoded bytes' range then
void readFlacPicture(Ctx& c, Src s, const std::string& source, const std::string& decoded,
                     uint64_t encodedAt, uint64_t encodedSize);
// STREAMINFO's 34 bytes (RFC 9639, 8.2)
struct FlacInfo {
    uint64_t sampleRate = 0, channels = 0, bits = 0, samples = 0;
    uint32_t minBlock = 0, maxBlock = 0, minFrame = 0, maxFrame = 0;
    std::string md5;
};
FlacInfo flacStreamInfo(const uint8_t* p);
// Its facts into an open stream object: codec, codecName, sampleRate, channels, bitsPerSample, and
// a "flac" object (block and frame sizes, total samples, MD5)
void flacStreamMembers(record::TreeBuilder& b, const FlacInfo& f);
// FLAC's metadata blocks after STREAMINFO, one at a time: its body in `s`, `at` its header's
// offset in the input (for words): into details' "blocks" (each {type, name, offset, size, ...})
// and the record's sections. `blocks` is the open array they go in
void flacBlock(Ctx& c, record::TreeBuilder& blocks, int type, Src s, uint64_t at,
               const std::string& source);
// The names of FLAC's block types (RFC 9639, 8.1), or nullptr
const char* flacBlockName(int type);

// An Exif block: a TIFF header and its IFDs at [offset, offset + size) of the input (JPEG's APP1
// after its "Exif\0\0", PNG's eXIf, WebP's EXIF, HEIC's Exif item). Its IFDs go to the record's
// exif, its GPS to gps, its common names to tags (source "exif"), its thumbnail to pictures;
// structure nodes under the one open. False, with a warning, when it isn't one
bool parseExif(Ctx& c, uint64_t offset, uint64_t size);
// A structure node built before it's written, with its children
struct MediaNode {
    std::string name;
    uint64_t offset = 0, size = 0;
    std::vector<MediaNode> children;
};
// Writes the nodes under the one open, each with its children
void writeNodes(Ctx& c, const std::vector<MediaNode>& nodes);
// An Exif block of another picture in the file (an MPF image's): its IFDs go to the record's exif,
// each name followed by `suffix`, and its nodes under the one open; nothing goes to tags, gps or
// the image's facts
bool parseOtherExif(Ctx& c, uint64_t offset, uint64_t size, const std::string& suffix);
// An MPF block (CIPA DC-007): the MP header at `offset` (after APP2's "MPF\0"), `size` bytes to the
// segment's end. `index`: the MP Index IFD, then the MP Attribute IFD it chains to (the first
// image's); else the MP Attribute IFD alone (another image's), named `attrName` in the record's
// mpf. The IFDs' entries go to the record's mpf, what the index states to the result, and the nodes
// (the header, the IFDs, their values' ranges) to `nodes`, not written. False, with a warning, when
// there's no MP header
struct MpfBlock {
    bool le = true;
    std::string version; // MPFVersion's 4 bytes, when they're ASCII
    bool hasCount = false;
    uint64_t count = 0; // NumberOfImages
    bool hasEntries = false;
    uint64_t entriesAt = 0, entriesSize = 0; // MPEntry's value, in the input
    std::vector<MediaNode> nodes;
};
bool readMpf(Ctx& c, uint64_t offset, uint64_t size, bool index, const std::string& attrName,
             MpfBlock& out);
// XMP's packet at [offset, offset + size) (its standard part): its common names to tags
void readXmpTags(Ctx& c, const std::string& packet, uint64_t offset);
// IPTC IIM datasets at [offset, offset + size) (Photoshop's 8BIM 0x0404 resource)
void parseIptc(Ctx& c, uint64_t offset, uint64_t size);
// Photoshop's image resources (APP13's "Photoshop 3.0\0", a TIFF's tag 34377) at [offset, +size)
void parsePhotoshop(Ctx& c, uint64_t offset, uint64_t size);
// What an ICC profile calls itself, its desc tag's text; none when it isn't text that can be read
enum class IccStep : uint8_t { Read, NotProfile, BadTags, BadText };
struct IccDescription {
    IccStep step;
    uint64_t tags; // how many it has
    std::optional<std::string> text;
};
IccDescription iccDescription(const std::string& profile);
// An ICC profile's facts from its bytes (joined or inflated): its size and its description
void readIcc(Ctx& c, const std::string& profile, uint64_t offset);

} // namespace bineye::media
