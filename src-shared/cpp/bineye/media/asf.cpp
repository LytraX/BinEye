// Parse media's ASF reader (task 161): WMV, WMA and other ASF files, written without Microsoft's
// ASF specification, whose licence ended its grant in 2012 (159). SOURCES.md says which of these
// taught each object: VLC's demuxer and muxer (modules/demux/asf, modules/mux/asf.c at
// a75e766d82), read for the layout only, no code taken; the Windows Media Format SDK's public
// attribute list (the WM/ names and their types); the Library of Congress's format descriptions
// (the signature, the media types); and files Windows' own writers made with values we set (the
// WM/Picture value's layout, the Metadata Library's records, a GUID attribute's type 6, the
// marker's times, the duration's rule).
//
// - **Only the Header Object is read**, each object by its GUID and 64-bit size (little-endian):
//   File Properties, Stream Properties (WAVEFORMATEX, or 11 bytes and a BITMAPINFOHEADER), the
//   Header Extension's objects (Extended Stream Properties, Language List, Metadata, Metadata
//   Library), Stream Bitrate Properties, Content Description, Extended Content Description, Codec
//   List, Marker, and the encryption objects (only that they're there). An object this reader
//   doesn't read is a structure node, named when it's in our table.
// - **The Data Object and the indexes after it are skipped by their sizes:** their 24-byte object
//   headers are all that's read of them, so a 1 GiB WMV costs kilobytes.
// - **ASF's text is UTF-16LE** (NULs at its end dropped); the Text encoding doesn't apply to it.
// - **The duration** is File Properties' play duration less its preroll (Windows' own files and
//   the Shell's System.Media.Duration agree, and so does VLC), exactly, in 100 ns units; none for
//   a broadcast file (its durations aren't final) or when the preroll isn't less.
#include "media/internal.h"

namespace bineye::media {

namespace {

// ---- our GUID table: the objects', the stream types', the error corrections' ------------------

enum Kind : uint8_t {
    kUnknown,
    kHeader,
    kData,
    kSimpleIndex,
    kIndex,
    kFileProperties,
    kStreamProperties,
    kHeaderExtension,
    kCodecList,
    kMarker,
    kContentDescription,
    kExtendedContentDescription,
    kPadding,
    kMetadata,
    kMetadataLibrary,
    kExtendedStreamProperties,
    kLanguageList,
    kStreamBitrateProperties,
    kContentEncryption,
    kExtendedContentEncryption,
    kAdvancedContentEncryption,
    kOther, // named, not read
    kAudioMedia,
    kVideoMedia,
    kCommandMedia,
    kBinaryMedia,
    kExtendedAudio,
    kNoErrorCorrection,
    kAudioSpread,
};

struct GuidName {
    const char* text; // as GUIDs are written: the first three fields read little-endian
    Kind kind;
    const char* name;
};

const GuidName kGuids[] = {
    {"75B22630-668E-11CF-A6D9-00AA0062CE6C", kHeader, "Header"},
    {"75B22636-668E-11CF-A6D9-00AA0062CE6C", kData, "Data"},
    {"33000890-E5B1-11CF-89F4-00A0C90349CB", kSimpleIndex, "Simple Index"},
    {"D6E229D3-35DA-11D1-9034-00A0C90349BE", kIndex, "Index"},
    {"FEB103F8-12AD-4C64-840F-2A1D2F7AD48C", kOther, "Media Object Index"},
    {"3CB73FD0-0C4A-4803-953D-EDF7B6228F0C", kOther, "Timecode Index"},
    {"8CABDCA1-A947-11CF-8EE4-00C00C205365", kFileProperties, "File Properties"},
    {"B7DC0791-A9B7-11CF-8EE6-00C00C205365", kStreamProperties, "Stream Properties"},
    {"5FBF03B5-A92E-11CF-8EE3-00C00C205365", kHeaderExtension, "Header Extension"},
    {"86D15240-311D-11D0-A3A4-00A0C90348F6", kCodecList, "Codec List"},
    {"1EFB1A30-0B62-11D0-A39B-00A0C90348F6", kOther, "Script Command"},
    {"F487CD01-A951-11CF-8EE6-00C00C205365", kMarker, "Marker"},
    {"D6E229DC-35DA-11D1-9034-00A0C90349BE", kOther, "Bitrate Mutual Exclusion"},
    {"75B22635-668E-11CF-A6D9-00AA0062CE6C", kOther, "Error Correction"},
    {"75B22633-668E-11CF-A6D9-00AA0062CE6C", kContentDescription, "Content Description"},
    {"D2D0A440-E307-11D2-97F0-00A0C95EA850", kExtendedContentDescription,
     "Extended Content Description"},
    {"2211B3FA-BD23-11D2-B4B7-00A0C955FC6E", kOther, "Content Branding"},
    {"7BF875CE-468D-11D1-8D82-006097C9A2B2", kStreamBitrateProperties, "Stream Bitrate Properties"},
    {"2211B3FB-BD23-11D2-B4B7-00A0C955FC6E", kContentEncryption, "Content Encryption"},
    {"298AE614-2622-4C17-B935-DAE07EE9289C", kExtendedContentEncryption,
     "Extended Content Encryption"},
    {"2211B3FC-BD23-11D2-B4B7-00A0C955FC6E", kOther, "Digital Signature"},
    {"1806D474-CADF-4509-A4BA-9AABCB96AAE8", kPadding, "Padding"},
    // The Header Extension's
    {"14E6A5CB-C672-4332-8399-A96952065B5A", kExtendedStreamProperties,
     "Extended Stream Properties"},
    {"A08649CF-4775-4670-8A16-6E35357566CD", kOther, "Advanced Mutual Exclusion"},
    {"D1465A40-5A79-4338-B71B-E36B8FD6C249", kOther, "Group Mutual Exclusion"},
    {"D4FED15B-88D3-454F-81F0-ED5C45999E24", kOther, "Stream Prioritization"},
    {"A69609E6-517B-11D2-B6AF-00C04FD908E9", kOther, "Bandwidth Sharing"},
    {"7C4346A9-EFE0-4BFC-B229-393EDE415C85", kLanguageList, "Language List"},
    {"C5F8CBEA-5BAF-4877-8467-AA8C44FA4CCA", kMetadata, "Metadata"},
    {"44231C94-9498-49D1-A141-1D134E457054", kMetadataLibrary, "Metadata Library"},
    {"D6E229DF-35DA-11D1-9034-00A0C90349BE", kOther, "Index Parameters"},
    {"6B203BAD-3F11-48E4-ACA8-D7613DE2CFA7", kOther, "Media Object Index Parameters"},
    {"F55E496D-9797-4B5D-8C8B-604DFE9BFB24", kOther, "Timecode Index Parameters"},
    {"26F18B5D-4584-47EC-9F5F-0E651F0452C9", kOther, "Compatibility"},
    {"43058533-6981-49E6-9B74-AD12CB86D58C", kAdvancedContentEncryption,
     "Advanced Content Encryption"},
    // Stream types, and the binary stream's major type for audio
    {"F8699E40-5B4D-11CF-A8FD-00805F5C442B", kAudioMedia, "audio"},
    {"BC19EFC0-5B4D-11CF-A8FD-00805F5C442B", kVideoMedia, "video"},
    {"59DACFC0-59E6-11D0-A3AC-00A0C90348F6", kCommandMedia, "command"},
    {"3AFB65E2-47EF-40F2-AC2C-70A90D71D343", kBinaryMedia, "binary"},
    {"31178C9D-03E1-4528-B582-3DF9DB22F503", kExtendedAudio, "audio"},
    // Error corrections
    {"20FB5700-5B55-11CF-A8FD-00805F5C442B", kNoErrorCorrection, "none"},
    {"BFC3CD50-618F-11CF-8BB2-00AA00B4E220", kAudioSpread, "audioSpread"},
};

const char* const kHex = "0123456789ABCDEF";

// A GUID's text from its 16 stored bytes
std::string guidText(const uint8_t* p) {
    static const int order[16] = {3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15};
    std::string s;
    for (int i = 0; i < 16; ++i) {
        if (i == 4 || i == 6 || i == 8 || i == 10) s += '-';
        s += kHex[p[order[i]] >> 4];
        s += kHex[p[order[i]] & 15];
    }
    return s;
}

const GuidName* lookup(const std::string& g) {
    for (auto& x : kGuids)
        if (g == x.text) return &x;
    return nullptr;
}

// An object's 24-byte header: its GUID and its size (the header's 24 bytes included)
struct Obj {
    uint64_t at = 0, size = 0;
    std::string guid;
    Kind kind = kUnknown;
    std::string name; // our table's, else its GUID
    uint64_t end() const { return at + size; }
};

bool readObj(Bytes& in, uint64_t at, uint64_t limit, Obj& o) {
    uint8_t h[24];
    if (at > limit || limit - at < 24 || !in.read(at, 24, h)) return false;
    o.at = at;
    o.size = le64(h + 16);
    o.guid = guidText(h);
    const GuidName* g = lookup(o.guid);
    o.kind = g ? g->kind : kUnknown;
    o.name = g ? g->name : o.guid;
    return true;
}

// A cursor over [p, end) of the input: little-endian numbers and bytes, failing (ok false) once
// something isn't there
struct Cur {
    Bytes& in;
    uint64_t p, end;
    bool ok = true;
    bool has(uint64_t n) const { return ok && p <= end && n <= end - p; }
    uint64_t num(int n) {
        uint8_t b[8] = {};
        if (!has(static_cast<uint64_t>(n)) || !in.read(p, static_cast<size_t>(n), b)) {
            ok = false;
            return 0;
        }
        p += static_cast<uint64_t>(n);
        uint64_t v = 0;
        for (int k = n - 1; k >= 0; --k) v = (v << 8) | b[k];
        return v;
    }
    std::string bytes(uint64_t n) {
        if (!has(n)) {
            ok = false;
            return {};
        }
        std::string s = in.str(p, static_cast<size_t>(n));
        p += n;
        return s;
    }
    std::string guid() {
        std::string s = bytes(16);
        return ok ? guidText(reinterpret_cast<const uint8_t*>(s.data())) : std::string();
    }
    void skip(uint64_t n) {
        if (!has(n)) {
            ok = false;
            p = end;
        } else {
            p += n;
        }
    }
};

// UTF-16LE text as stored (`n` bytes at the cursor), its NULs at the end dropped. ok false when it
// isn't UTF-16 (`raw` keeps its first bytes for the hex). Past kMaxText (as UTF-8) it's cut, with a
// warning naming `where`
struct Text {
    bool ok = true;
    std::string text, raw;
};

Text readText(Ctx& c, Cur& cur, uint64_t n, const std::string& where) {
    Text t;
    uint64_t at = cur.p;
    // At most 4 bytes of UTF-16 a character of UTF-8's cut: read that much, skip the rest
    const uint64_t most = uint64_t{4} * kMaxText;
    std::string s = cur.bytes(std::min(n, most));
    if (n > most) cur.skip(n - most);
    if (!cur.ok) {
        t.ok = false;
        return t;
    }
    size_t len = s.size() & ~size_t{1};
    while (len >= 2 && s[len - 1] == 0 && s[len - 2] == 0) len -= 2;
    if (n > most && len >= 2) {
        // A high surrogate the cut left alone
        auto hi = static_cast<uint8_t>(s[len - 1]);
        if (hi >= 0xD8 && hi < 0xDC) len -= 2;
    }
    std::string units = s.substr(0, len);
    if ((n & 1) && n <= most) {
        t.ok = false;
        t.raw = s.substr(0, static_cast<size_t>(std::min<uint64_t>(s.size(), kMaxHexBytes)));
        return t;
    }
    if (!utf16(units, false, t.text)) {
        t.ok = false;
        t.raw = units.substr(0, static_cast<size_t>(std::min<uint64_t>(len, kMaxHexBytes)));
        t.text.clear();
        return t;
    }
    t.text = c.capText(t.text, kMaxText, at, where);
    return t;
}

// A text member, or null with its hex and reason when it isn't UTF-16
void textMember(record::TreeBuilder& b, std::string_view name, const Text& t) {
    if (t.ok) {
        b.string(name, t.text);
    } else {
        b.null(name);
        b.string(std::string(name) + "Hex", hex(t.raw));
        b.string(std::string(name) + "Error", "notUtf16");
    }
}

// A FILETIME (100 ns units since 1601-01-01 UTC) as ISO 8601; "" for 0
std::string fileTime(uint64_t ft) {
    if (!ft) return {};
    const int64_t from1601 = 11644473600;
    return isoDate(static_cast<int64_t>(ft / 10000000) - from1601,
                   static_cast<uint32_t>(ft % 10000000) * 100);
}

const char* const kTypeNames[] = {"string", "bytes", "bool", "dword", "qword", "word", "guid"};

// The common names: the WMF SDK's attribute list's (and Content Description's, below)
const char* const kCommon[][2] = {
    {"WM/AlbumTitle", "album"},  {"WM/AlbumArtist", "albumArtist"}, {"WM/Year", "date"},
    {"WM/Genre", "genre"},       {"WM/TrackNumber", "track"},       {"WM/PartOfSet", "disc"},
    {"WM/Composer", "composer"}, {"WM/ToolName", "encoder"},
};

// ---- what's gathered, written once the header is read ------------------------------------------

struct Attr {
    uint64_t at = 0, size = 0;
    const char* object = "";
    Text name;
    uint16_t type = 0;
    uint64_t valueSize = 0;
    bool hasStream = false, hasLanguage = false;
    uint16_t stream = 0, language = 0;
    // The value: by its type
    Text text;
    uint64_t number = 0;
    bool boolean = false;
    std::string bytes; // its first bytes (bytes), or a GUID's text
    bool bad = false;  // its size doesn't fit its type, or the type isn't known
    bool picture = false;
};

struct Stream {
    uint64_t at = 0, size = 0;
    std::string type, errorCorrection;
    Kind kind = kUnknown;
    uint64_t timeOffset = 0;
    uint32_t typeSize = 0, ecSize = 0, reserved = 0;
    uint16_t flags = 0;
    int number = 0;
    bool wfx = false;
    uint32_t tag = 0, channels = 0, rate = 0, avgBytes = 0, align = 0, bits = 0;
    bool hasCb = false;
    uint32_t cbSize = 0;
    std::string extra; // WAVEFORMATEX's or BITMAPINFOHEADER's bytes after it (their first ones)
    uint64_t extraSize = 0;
    bool image = false;
    uint32_t encWidth = 0, encHeight = 0, imageFlags = 0, formatSize = 0;
    bool bih = false;
    uint32_t bihSize = 0, planes = 0, bitCount = 0, sizeImage = 0, xppm = 0, yppm = 0, clrUsed = 0,
             clrImportant = 0;
    int32_t width = 0, height = 0;
    std::string compression;
    bool binary = false;
    std::string majorType, subtype, formatType;
    bool inEsp = false;
};

struct Esp {
    uint64_t at = 0, size = 0;
    uint64_t start = 0, endTime = 0, avgTimePerFrame = 0;
    uint32_t dataBitrate = 0, bufferSize = 0, initialFullness = 0, altBitrate = 0, altBuffer = 0,
             altFullness = 0, maxObject = 0, flags = 0;
    uint16_t number = 0, language = 0;
    std::vector<std::pair<uint16_t, Text>> names;
    struct Ext {
        std::string id;
        uint16_t dataSize = 0;
        uint32_t infoSize = 0;
    };
    std::vector<Ext> exts;
};

class Asf {
public:
    explicit Asf(Ctx& c) : c_(c), in_(c.in) {}
    void run();

private:
    Ctx& c_;
    Bytes& in_;
    std::vector<Stream> streams_;
    std::vector<Esp> esps_;
    std::vector<Attr> attrs_;
    std::vector<Text> languages_;
    std::vector<std::pair<uint16_t, uint32_t>> bitrates_; // stream number, average bitrate
    std::vector<std::string> drm_;
    bool hasFp_ = false;
    std::string fileId_;
    uint64_t fileSize_ = 0, created_ = 0, packets_ = 0, play_ = 0, send_ = 0, preroll_ = 0;
    uint32_t fpFlags_ = 0, minPacket_ = 0, maxPacket_ = 0, maxBitrate_ = 0;
    bool hasHe_ = false;
    uint64_t heAt_ = 0, heSize_ = 0, heData_ = 0;
    uint32_t heReserved_ = 0;
    struct Codec {
        uint64_t at = 0, size = 0;
        uint16_t type = 0;
        Text name, description;
        std::string info;
        uint64_t infoSize = 0;
    };
    std::vector<Codec> codecs_;
    bool hasCodecList_ = false;
    std::string markerName_;

    // Walks the objects in [from, to): the Header's (depth 0) or the Header Extension's (1)
    uint64_t walk(uint64_t from, uint64_t to, int depth);
    void object(const Obj& o, int depth);
    void fileProperties(const Obj& o);
    void streamProperties(const Obj& o, bool inEsp);
    void headerExtension(const Obj& o, int depth);
    void extendedStreamProperties(const Obj& o);
    void languageList(const Obj& o);
    void streamBitrates(const Obj& o);
    void contentDescription(const Obj& o);
    void attributes(const Obj& o);
    void codecList(const Obj& o);
    void marker(const Obj& o);
    void value(Attr& a, Cur& cur, bool small);
    void writeStreams();
    void writeAttributes();
};

void Asf::run() {
    const uint64_t size = in_.size();
    // The format's own object is "asf" for WMV and WMA too; the word is the streams', at the end
    c_.word = "asf";
    auto& d = c_.details();
    Obj h;
    uint8_t rest[6];
    if (!readObj(in_, 0, size, h) || h.kind != kHeader || !in_.read(24, 6, rest))
        throw MediaError("asfHeader");
    if (h.size < 30) throw MediaError("asfHeader");
    uint64_t end = h.size;
    if (h.size > size) {
        c_.say(
            "objectCut", 0,
            "The Header Object is {,} bytes long, past the file's end ({,}): its objects are read "
            "to the end",
            {h.size, size});
        end = size;
    }
    uint32_t count = le32(rest);
    c_.openNode("Header", 0, end);
    c_.node("header", 0, 30);
    uint64_t found = walk(30, end, 0);
    c_.closeNode();
    if (found != count)
        c_.say("objectCount", 24, "The Header Object says it holds {,} objects, and {,} are there",
               {count, found});
    d.beginObject("header");
    d.number("objects", count);
    d.number("reserved1", rest[4]);
    d.number("reserved2", rest[5]);
    d.end();
    // The objects after the Header: their headers only, each skipped by its size
    uint64_t at = end;
    bool data = false;
    std::vector<Obj> indexes;
    while (h.size <= size && at < size) {
        Obj o;
        if (!readObj(in_, at, size, o)) {
            c_.say("trailing", at, "{,} bytes after the last object, from {}, aren't an object",
                   {size - at, at});
            break;
        }
        c_.count();
        if (o.size < 24) {
            c_.say("objectSize", at,
                   "The object at {} says it's {,} bytes, less than its 24-byte header: what "
                   "follows isn't read",
                   {at, o.size});
            break;
        }
        bool cut = o.size > size - at;
        c_.node(o.name, at, cut ? size - at : o.size);
        if (o.kind == kData && !data) {
            data = true;
            d.beginObject("data");
            d.number("offset", at);
            d.number("size", o.size);
            d.end();
        } else if (o.kind == kSimpleIndex || o.kind == kIndex || o.kind == kOther) {
            indexes.push_back(o);
        }
        if (cut) {
            c_.say("objectCut", at,
                   "The {} object at {} is {,} bytes long, past the file's end ({,})",
                   {o.name, at, o.size, size});
            break;
        }
        at += o.size;
    }
    if (!data) c_.say("noData", end, "No Data Object after the Header");
    if (!indexes.empty()) {
        d.beginArray("indexes");
        for (auto& o : indexes) {
            d.objectAt(o.at, std::min(o.size, size - o.at));
            d.string("object", o.name);
            d.number("offset", o.at);
            d.number("size", o.size);
            d.end();
        }
        d.end();
    }
    if (!hasFp_)
        c_.say("noFileProperties", 30, "No File Properties Object: the durations aren't known");
    writeStreams();
    writeAttributes();
    // The file's facts, in a fixed order
    if (hasFp_) {
        d.beginObject("fileProperties");
        d.string("fileId", fileId_);
        d.number("fileSize", fileSize_);
        d.number("creationDate", created_);
        std::string iso = fileTime(created_);
        if (!iso.empty()) d.string("creationTime", iso);
        d.number("dataPackets", packets_);
        d.number("playDuration", play_);
        d.number("sendDuration", send_);
        d.number("preroll", preroll_);
        d.number("flags", fpFlags_);
        d.boolean("broadcast", fpFlags_ & 1);
        d.boolean("seekable", fpFlags_ & 2);
        d.number("minDataPacketSize", minPacket_);
        d.number("maxDataPacketSize", maxPacket_);
        d.number("maxBitrate", maxBitrate_);
        d.end();
        // Play duration (100 ns) less the preroll (ms), as Windows and VLC give it
        uint64_t pre;
        if ((fpFlags_ & 1) == 0 && mul64(preroll_, 10000, pre) && play_ > pre)
            c_.duration(play_ - pre, 10000000, "asf");
    }
    if (hasHe_) {
        d.beginObject("headerExtension");
        d.number("offset", heAt_);
        d.number("size", heSize_);
        d.number("reserved", heReserved_);
        d.number("dataSize", heData_);
        d.end();
    }
    if (!languages_.empty()) {
        d.beginArray("languages");
        for (auto& l : languages_) {
            if (l.ok)
                d.string("", l.text);
            else
                d.null("");
        }
        d.end();
    }
    if (hasCodecList_) {
        d.beginArray("codecs");
        for (auto& k : codecs_) {
            d.objectAt(k.at, k.size);
            d.number("type", k.type);
            d.string("typeName", k.type == 1 ? "video" : k.type == 2 ? "audio" : "unknown");
            textMember(d, "name", k.name);
            textMember(d, "description", k.description);
            d.number("informationSize", k.infoSize);
            d.string("information", hex(k.info));
            d.end();
        }
        d.end();
    }
    if (!drm_.empty()) {
        d.beginArray("drm");
        for (auto& x : drm_) d.string("", x);
        d.end();
    }
    if (!markerName_.empty()) d.string("markerName", markerName_);
    // The word by the streams: WMV with a video stream, WMA with audio only
    bool video = false, audio = false;
    for (auto& s : streams_) {
        video = video || s.kind == kVideoMedia;
        audio = audio || s.wfx;
    }
    c_.word = video ? "wmv" : audio ? "wma" : "asf";
    c_.mime = video ? "video/x-ms-wmv" : audio ? "audio/x-ms-wma" : "application/vnd.ms-asf";
}

uint64_t Asf::walk(uint64_t from, uint64_t to, int depth) {
    uint64_t at = from, n = 0;
    while (at < to) {
        Obj o;
        if (!readObj(in_, at, to, o)) {
            c_.say("objectTail", at,
                   "{,} bytes at {} are left in the {}, too few for an object's header",
                   {to - at, at, depth ? "Header Extension" : "Header Object"});
            break;
        }
        c_.count();
        if (o.size < 24) {
            c_.say("objectSize", at,
                   "The object at {} says it's {,} bytes, less than its 24-byte header: the "
                   "objects after it aren't read",
                   {at, o.size});
            break;
        }
        bool cut = o.size > to - at;
        if (cut) {
            c_.say("objectCut", at,
                   "The {} object at {} is {,} bytes long, past the end of the {} ({}): it's read "
                   "to there",
                   {o.name, at, o.size, depth ? "Header Extension" : "Header Object", to});
            o.size = to - at;
        }
        ++n;
        object(o, depth);
        if (cut) break;
        at += o.size;
    }
    return n;
}

void Asf::object(const Obj& o, int depth) {
    if (o.kind == kHeaderExtension) {
        c_.openNode(o.name, o.at, o.size);
        headerExtension(o, depth);
        c_.closeNode();
        return;
    }
    // Extended Stream Properties names its own node: it may hold a Stream Properties Object
    if (o.kind != kExtendedStreamProperties) c_.node(o.name, o.at, o.size);
    switch (o.kind) {
    case kFileProperties:
        fileProperties(o);
        break;
    case kStreamProperties:
        streamProperties(o, false);
        break;
    case kExtendedStreamProperties:
        extendedStreamProperties(o);
        break;
    case kLanguageList:
        languageList(o);
        break;
    case kStreamBitrateProperties:
        streamBitrates(o);
        break;
    case kContentDescription:
        contentDescription(o);
        break;
    case kExtendedContentDescription:
    case kMetadata:
    case kMetadataLibrary:
        attributes(o);
        break;
    case kCodecList:
        codecList(o);
        break;
    case kMarker:
        marker(o);
        break;
    case kContentEncryption:
        drm_.push_back("contentEncryption");
        break;
    case kExtendedContentEncryption:
        drm_.push_back("extendedContentEncryption");
        break;
    case kAdvancedContentEncryption:
        drm_.push_back("advancedContentEncryption");
        break;
    default:
        break;
    }
}

void Asf::fileProperties(const Obj& o) {
    if (hasFp_) {
        c_.say("secondObject", o.at, "A second File Properties Object at {}: it isn't read",
               {o.at});
        return;
    }
    Cur cur{in_, o.at + 24, o.end()};
    fileId_ = cur.guid();
    fileSize_ = cur.num(8);
    created_ = cur.num(8);
    packets_ = cur.num(8);
    play_ = cur.num(8);
    send_ = cur.num(8);
    preroll_ = cur.num(8);
    fpFlags_ = static_cast<uint32_t>(cur.num(4));
    minPacket_ = static_cast<uint32_t>(cur.num(4));
    maxPacket_ = static_cast<uint32_t>(cur.num(4));
    maxBitrate_ = static_cast<uint32_t>(cur.num(4));
    if (!cur.ok) {
        c_.say("fileProperties", o.at,
               "The File Properties Object at {} is {,} bytes, short of its 104", {o.at, o.size});
        return;
    }
    hasFp_ = true;
}

void Asf::streamProperties(const Obj& o, bool inEsp) {
    Cur cur{in_, o.at + 24, o.end()};
    Stream s;
    s.at = o.at;
    s.size = o.size;
    s.inEsp = inEsp;
    s.type = cur.guid();
    s.errorCorrection = cur.guid();
    s.timeOffset = cur.num(8);
    s.typeSize = static_cast<uint32_t>(cur.num(4));
    s.ecSize = static_cast<uint32_t>(cur.num(4));
    s.flags = static_cast<uint16_t>(cur.num(2));
    s.reserved = static_cast<uint32_t>(cur.num(4));
    if (!cur.ok) {
        c_.say("streamProperties", o.at,
               "The Stream Properties Object at {} is {,} bytes, short of its 78", {o.at, o.size});
        return;
    }
    s.number = s.flags & 0x7F;
    const GuidName* g = lookup(s.type);
    s.kind = g ? g->kind : kUnknown;
    if (!cur.has(s.typeSize)) {
        c_.say("streamProperties", o.at,
               "The Stream Properties Object at {} says its type-specific data is {,} bytes, past "
               "its end",
               {o.at, s.typeSize});
        streams_.push_back(std::move(s));
        return;
    }
    Cur t{in_, cur.p, cur.p + s.typeSize};
    // WAVEFORMATEX at `t` (its 16 bytes, cbSize and what follows when there)
    auto wave = [&](Cur& w) {
        if (!w.has(16)) return;
        s.wfx = true;
        s.tag = static_cast<uint32_t>(w.num(2));
        s.channels = static_cast<uint32_t>(w.num(2));
        s.rate = static_cast<uint32_t>(w.num(4));
        s.avgBytes = static_cast<uint32_t>(w.num(4));
        s.align = static_cast<uint32_t>(w.num(2));
        s.bits = static_cast<uint32_t>(w.num(2));
        if (w.has(2)) {
            s.hasCb = true;
            s.cbSize = static_cast<uint32_t>(w.num(2));
            s.extraSize = w.end - w.p;
            s.extra = w.bytes(std::min<uint64_t>(s.extraSize, kMaxHexBytes));
        }
    };
    if (s.kind == kAudioMedia) {
        wave(t);
    } else if (s.kind == kVideoMedia && t.has(11 + 40)) {
        s.image = true;
        s.encWidth = static_cast<uint32_t>(t.num(4));
        s.encHeight = static_cast<uint32_t>(t.num(4));
        s.imageFlags = static_cast<uint32_t>(t.num(1));
        s.formatSize = static_cast<uint32_t>(t.num(2));
        s.bih = true;
        s.bihSize = static_cast<uint32_t>(t.num(4));
        s.width = static_cast<int32_t>(t.num(4));
        s.height = static_cast<int32_t>(t.num(4));
        s.planes = static_cast<uint32_t>(t.num(2));
        s.bitCount = static_cast<uint32_t>(t.num(2));
        std::string cc = t.bytes(4);
        s.compression = fourcc(reinterpret_cast<const uint8_t*>(cc.data()));
        s.sizeImage = static_cast<uint32_t>(t.num(4));
        s.xppm = static_cast<uint32_t>(t.num(4));
        s.yppm = static_cast<uint32_t>(t.num(4));
        s.clrUsed = static_cast<uint32_t>(t.num(4));
        s.clrImportant = static_cast<uint32_t>(t.num(4));
        s.extraSize = t.end - t.p;
        s.extra = t.bytes(std::min<uint64_t>(s.extraSize, kMaxHexBytes));
    } else if (s.kind == kBinaryMedia && t.has(64)) {
        // The major type, the subtype, three numbers not read, the format type, its data's size
        s.binary = true;
        s.majorType = t.guid();
        s.subtype = t.guid();
        t.skip(12);
        s.formatType = t.guid();
        t.skip(4);
        const GuidName* m = lookup(s.majorType);
        if (m && m->kind == kExtendedAudio) wave(t);
    }
    streams_.push_back(std::move(s));
}

void Asf::headerExtension(const Obj& o, int depth) {
    Cur cur{in_, o.at + 24, o.end()};
    cur.skip(16);
    uint32_t reserved = static_cast<uint32_t>(cur.num(2));
    uint64_t dataSize = cur.num(4);
    if (!cur.ok) {
        c_.say("headerExtension", o.at, "The Header Extension at {} is {,} bytes, short of its 46",
               {o.at, o.size});
        return;
    }
    if (!hasHe_ && depth == 0) {
        hasHe_ = true;
        heAt_ = o.at;
        heSize_ = o.size;
        heReserved_ = reserved;
        heData_ = dataSize;
    }
    if (depth > 0) {
        c_.say("asfDepth", o.at, "A Header Extension inside a Header Extension, at {}: not opened",
               {o.at});
        return;
    }
    uint64_t end = o.at + 46 + dataSize;
    if (dataSize > o.size - 46) {
        c_.say("headerExtension", o.at,
               "The Header Extension at {} says its objects are {,} bytes, past its end: they're "
               "read to there",
               {o.at, dataSize});
        end = o.end();
    }
    walk(o.at + 46, end, depth + 1);
}

void Asf::extendedStreamProperties(const Obj& o) {
    Cur cur{in_, o.at + 24, o.end()};
    Esp e;
    e.at = o.at;
    e.size = o.size;
    e.start = cur.num(8);
    e.endTime = cur.num(8);
    e.dataBitrate = static_cast<uint32_t>(cur.num(4));
    e.bufferSize = static_cast<uint32_t>(cur.num(4));
    e.initialFullness = static_cast<uint32_t>(cur.num(4));
    e.altBitrate = static_cast<uint32_t>(cur.num(4));
    e.altBuffer = static_cast<uint32_t>(cur.num(4));
    e.altFullness = static_cast<uint32_t>(cur.num(4));
    e.maxObject = static_cast<uint32_t>(cur.num(4));
    e.flags = static_cast<uint32_t>(cur.num(4));
    e.number = static_cast<uint16_t>(cur.num(2));
    e.language = static_cast<uint16_t>(cur.num(2));
    e.avgTimePerFrame = cur.num(8);
    uint64_t names = cur.num(2), exts = cur.num(2);
    if (!cur.ok) {
        c_.node(o.name, o.at, o.size);
        c_.say("extendedStreamProperties", o.at,
               "The Extended Stream Properties Object at {} is {,} bytes, short of its 88",
               {o.at, o.size});
        return;
    }
    for (uint64_t k = 0; k < names && cur.ok; ++k) {
        c_.count();
        uint16_t lang = static_cast<uint16_t>(cur.num(2));
        uint64_t len = cur.num(2);
        Text t = readText(c_, cur, len, "A stream name");
        if (cur.ok) e.names.push_back({lang, t});
    }
    for (uint64_t k = 0; k < exts && cur.ok; ++k) {
        c_.count();
        Esp::Ext x;
        x.id = cur.guid();
        x.dataSize = static_cast<uint16_t>(cur.num(2));
        x.infoSize = static_cast<uint32_t>(cur.num(4));
        cur.skip(x.infoSize);
        if (cur.ok) e.exts.push_back(x);
    }
    // A Stream Properties Object of its own after them: a child node
    Obj sp;
    bool inner = cur.ok && cur.end - cur.p >= 24 && readObj(in_, cur.p, cur.end, sp);
    if (inner && sp.size >= 24 && sp.size <= cur.end - cur.p) {
        c_.count();
        c_.openNode(o.name, o.at, o.size);
        c_.node(sp.name, sp.at, sp.size);
        c_.closeNode();
        if (sp.kind == kStreamProperties) streamProperties(sp, true);
    } else {
        c_.node(o.name, o.at, o.size);
        if (inner)
            c_.say("objectCut", sp.at,
                   "The {} object at {} is {,} bytes long, past the end of its Extended Stream "
                   "Properties ({})",
                   {sp.name, sp.at, sp.size, cur.end});
    }
    if (!cur.ok)
        c_.say("extendedStreamProperties", o.at,
               "The Extended Stream Properties Object at {}: its names or payload extensions run "
               "past its end",
               {o.at});
    esps_.push_back(std::move(e));
}

void Asf::languageList(const Obj& o) {
    if (!languages_.empty()) return;
    Cur cur{in_, o.at + 24, o.end()};
    uint64_t n = cur.num(2);
    for (uint64_t k = 0; k < n && cur.ok; ++k) {
        c_.count();
        uint64_t len = cur.num(1);
        Text t = readText(c_, cur, len, "A language");
        if (cur.ok) languages_.push_back(t);
    }
    if (!cur.ok)
        c_.say("languageList", o.at, "The Language List at {} runs past its end after {} of {}",
               {o.at, languages_.size(), n});
}

void Asf::streamBitrates(const Obj& o) {
    Cur cur{in_, o.at + 24, o.end()};
    uint64_t n = cur.num(2);
    for (uint64_t k = 0; k < n && cur.ok; ++k) {
        c_.count();
        uint16_t fl = static_cast<uint16_t>(cur.num(2));
        uint32_t br = static_cast<uint32_t>(cur.num(4));
        if (cur.ok) bitrates_.push_back({static_cast<uint16_t>(fl & 0x7F), br});
    }
    if (!cur.ok)
        c_.say("streamBitrates", o.at,
               "The Stream Bitrate Properties Object at {} runs past its end", {o.at});
}

void Asf::contentDescription(const Obj& o) {
    Cur cur{in_, o.at + 24, o.end()};
    uint64_t len[5];
    for (auto& l : len) l = cur.num(2);
    if (!cur.ok) {
        c_.say("contentDescription", o.at, "The Content Description at {} is cut short", {o.at});
        return;
    }
    static const char* const field[5] = {"title", "author", "copyright", "description", "rating"};
    static const char* const common[5] = {"title", "artist", "copyright", "comment", nullptr};
    auto& b = c_.tagMember("asf", "contentDescription", false);
    for (int k = 0; k < 5; ++k) {
        Text t = readText(c_, cur, len[k], std::string("The Content Description's ") + field[k]);
        if (!cur.ok) {
            c_.say("contentDescription", o.at,
                   "The Content Description at {}: its {} runs past its end", {o.at, field[k]});
            return;
        }
        textMember(b, field[k], t);
        if (common[k] && t.ok && !t.text.empty()) c_.tag("asf", common[k], t.text);
    }
}

void Asf::attributes(const Obj& o) {
    const bool ecd = o.kind == kExtendedContentDescription, lib = o.kind == kMetadataLibrary;
    const char* object = ecd ? "extendedContentDescription" : lib ? "metadataLibrary" : "metadata";
    Cur cur{in_, o.at + 24, o.end()};
    uint64_t n = cur.num(2), k = 0;
    for (; k < n && cur.ok; ++k) {
        c_.count();
        Attr a;
        a.at = cur.p;
        a.object = object;
        uint64_t nameLen;
        if (ecd) {
            nameLen = cur.num(2);
            a.name = readText(c_, cur, nameLen, "An attribute's name");
            a.type = static_cast<uint16_t>(cur.num(2));
            a.valueSize = cur.num(2);
        } else {
            // The language list's index (the library's; the Metadata Object's is 0) and the
            // stream's number, before the name's and the value's sizes
            uint16_t lang = static_cast<uint16_t>(cur.num(2));
            a.hasStream = true;
            a.stream = static_cast<uint16_t>(cur.num(2));
            nameLen = cur.num(2);
            a.type = static_cast<uint16_t>(cur.num(2));
            a.valueSize = cur.num(4);
            a.hasLanguage = lib || lang;
            a.language = lang;
            a.name = readText(c_, cur, nameLen, "An attribute's name");
        }
        if (!cur.ok || !cur.has(a.valueSize)) {
            cur.ok = false;
            break;
        }
        Cur v{in_, cur.p, cur.p + a.valueSize};
        value(a, v, !ecd);
        cur.skip(a.valueSize);
        a.size = cur.p - a.at;
        attrs_.push_back(std::move(a));
    }
    if (!cur.ok)
        c_.say("attributeCut", o.at,
               "The {} Object at {}: its attribute {} of {} runs past its end",
               {o.name, o.at, k + 1, n});
}

void Asf::value(Attr& a, Cur& v, bool small) {
    const uint64_t n = a.valueSize;
    auto fixed = [&](uint64_t want) {
        if (n != want) {
            a.bad = true;
            return false;
        }
        a.number = v.num(static_cast<int>(want));
        return true;
    };
    switch (a.type) {
    case 0:
        a.text = readText(c_, v, n, "The attribute " + a.name.text);
        break;
    case 1: {
        a.bytes = v.bytes(std::min<uint64_t>(n, kMaxHexBytes));
        if (a.name.ok && a.name.text == "WM/Picture") a.picture = true;
        break;
    }
    case 2:
        // A BOOL: 4 bytes in the Extended Content Description, 2 in the metadata objects
        if (fixed(small ? 2 : 4)) a.boolean = a.number != 0;
        break;
    case 3:
        fixed(4);
        break;
    case 4:
        fixed(8);
        break;
    case 5:
        fixed(2);
        break;
    case 6: {
        if (n != 16) {
            a.bad = true;
            break;
        }
        a.bytes = v.guid();
        break;
    }
    default:
        a.bad = true;
        break;
    }
    if (a.bad) {
        a.bytes = in_.str(v.p, static_cast<size_t>(std::min<uint64_t>(n, kMaxHexBytes)));
        if (a.type > 6)
            c_.say("attributeType", a.at,
                   "The attribute {} at {} has type {}, which isn't one this reader knows: its "
                   "bytes are kept",
                   {a.name.text, a.at, a.type});
        else
            c_.say("attributeSize", a.at,
                   "The attribute {} at {} is a {} of {,} bytes: its bytes are kept",
                   {a.name.text, a.at, kTypeNames[a.type], n});
    }
}

void Asf::codecList(const Obj& o) {
    if (hasCodecList_) return;
    hasCodecList_ = true;
    Cur cur{in_, o.at + 24, o.end()};
    cur.skip(16);
    uint64_t n = cur.num(4);
    for (uint64_t k = 0; k < n && cur.ok; ++k) {
        c_.count();
        Codec x;
        x.at = cur.p;
        x.type = static_cast<uint16_t>(cur.num(2));
        // Their lengths are in characters
        uint64_t nl = cur.num(2);
        x.name = readText(c_, cur, nl * 2, "A codec's name");
        uint64_t dl = cur.num(2);
        x.description = readText(c_, cur, dl * 2, "A codec's description");
        x.infoSize = cur.num(2);
        x.info = cur.bytes(std::min<uint64_t>(x.infoSize, kMaxHexBytes));
        if (x.infoSize > kMaxHexBytes) cur.skip(x.infoSize - kMaxHexBytes);
        x.size = cur.p - x.at;
        if (cur.ok) codecs_.push_back(std::move(x));
    }
    if (!cur.ok)
        c_.say("codecList", o.at, "The Codec List at {} runs past its end after {} of {} codecs",
               {o.at, codecs_.size(), n});
}

void Asf::marker(const Obj& o) {
    Cur cur{in_, o.at + 24, o.end()};
    cur.skip(16);
    uint64_t n = cur.num(4);
    cur.skip(2);
    uint64_t nameLen = cur.num(2);
    Text name = readText(c_, cur, nameLen, "The Marker Object's name");
    uint64_t k = 0;
    for (; k < n && cur.ok; ++k) {
        c_.count();
        uint64_t at = cur.p;
        uint64_t offset = cur.num(8), time = cur.num(8);
        uint64_t entryLength = cur.num(2), sendTime = cur.num(4), flags = cur.num(4);
        uint64_t len = cur.num(4);
        Text t = readText(c_, cur, len * 2, "A marker's description");
        if (!cur.ok) break;
        auto& ch = c_.chapters();
        ch.objectAt(at, cur.p - at);
        ch.string("source", "asf:marker");
        // Its presentation time counts the preroll (Windows' own markers: one at 0 is stored as
        // the preroll)
        uint64_t pre;
        if (hasFp_ && mul64(preroll_, 10000, pre) && time >= pre) ch.number("start", time - pre);
        ch.string("unit", "100 ns");
        textMember(ch, "title", t);
        ch.number("presentationTime", time);
        ch.number("packetOffset", offset);
        ch.number("entryLength", entryLength);
        ch.number("sendTime", sendTime);
        ch.number("flags", flags);
        ch.end();
    }
    if (!cur.ok)
        c_.say("marker", o.at, "The Marker Object at {} runs past its end after {} of {} markers",
               {o.at, k, n});
    else if (name.ok && !name.text.empty())
        markerName_ = name.text;
}

void Asf::writeStreams() {
    for (auto& s : streams_) {
        auto& b = c_.streams();
        b.objectAt(s.at, s.size);
        const GuidName* g = lookup(s.type);
        bool audio = s.wfx;
        b.string("kind", audio ? "audio" : g && g->kind != kUnknown ? g->name : s.type.c_str());
        b.number("number", static_cast<uint64_t>(s.number));
        if (s.wfx) {
            char tag[7] = {'0',
                           'x',
                           kHex[(s.tag >> 12) & 15],
                           kHex[(s.tag >> 8) & 15],
                           kHex[(s.tag >> 4) & 15],
                           kHex[s.tag & 15],
                           0};
            b.string("codec", tag);
            if (const char* nm = waveFormatName(s.tag)) b.string("codecName", nm);
            b.number("sampleRate", s.rate);
            b.number("channels", s.channels);
            if (s.bits) b.number("bitsPerSample", s.bits);
            if (s.avgBytes) b.number("bitrate", uint64_t{s.avgBytes} * 8);
        }
        if (s.bih) {
            b.string("codec", s.compression);
            if (const char* nm = videoCodecName(s.compression)) b.string("codecName", nm);
            b.number("width", static_cast<uint64_t>(s.width < 0 ? -int64_t{s.width} : s.width));
            b.number("height", static_cast<uint64_t>(s.height < 0 ? -int64_t{s.height} : s.height));
            b.number("bitsPerPixel", s.bitCount);
        }
        const Esp* e = nullptr;
        for (auto& x : esps_)
            if (x.number == s.number) {
                e = &x;
                break;
            }
        if (e && s.kind == kVideoMedia && e->avgTimePerFrame) {
            uint64_t num = 10000000, den = e->avgTimePerFrame;
            reduce(num, den);
            rateMember(b, "frameRate", num, den);
        }
        if (e && e->language < languages_.size() && languages_[e->language].ok)
            b.string("language", languages_[e->language].text);
        for (auto& br : bitrates_)
            if (br.first == s.number) {
                b.number("averageBitrate", br.second);
                break;
            }
        b.boolean("encrypted", s.flags & 0x8000);
        b.beginObject("streamProperties");
        b.string("type", s.type);
        b.string("errorCorrection", s.errorCorrection);
        if (const GuidName* ec = lookup(s.errorCorrection))
            b.string("errorCorrectionName", ec->name);
        b.number("timeOffset", s.timeOffset);
        b.number("typeSpecificSize", s.typeSize);
        b.number("errorCorrectionSize", s.ecSize);
        b.number("flags", s.flags);
        b.number("reserved", s.reserved);
        if (s.inEsp) b.boolean("inExtendedStreamProperties", true);
        b.end();
        if (s.binary) {
            b.beginObject("binary");
            b.string("majorType", s.majorType);
            b.string("subtype", s.subtype);
            b.string("formatType", s.formatType);
            b.end();
        }
        if (s.image) {
            b.beginObject("image");
            b.number("encodedWidth", s.encWidth);
            b.number("encodedHeight", s.encHeight);
            b.number("flags", s.imageFlags);
            b.number("formatDataSize", s.formatSize);
            b.end();
        }
        if (s.wfx) {
            b.beginObject("waveFormatEx");
            b.number("formatTag", s.tag);
            b.number("channels", s.channels);
            b.number("samplesPerSec", s.rate);
            b.number("avgBytesPerSec", s.avgBytes);
            b.number("blockAlign", s.align);
            b.number("bitsPerSample", s.bits);
            if (s.hasCb) b.number("cbSize", s.cbSize);
            if (s.hasCb) {
                b.number("extraSize", s.extraSize);
                b.string("extra", hex(s.extra));
            }
            b.end();
        }
        if (s.bih) {
            b.beginObject("bitmapInfoHeader");
            b.number("size", s.bihSize);
            b.integer("width", s.width);
            b.integer("height", s.height);
            b.number("planes", s.planes);
            b.number("bitCount", s.bitCount);
            b.string("compression", s.compression);
            b.number("sizeImage", s.sizeImage);
            b.number("xPelsPerMeter", s.xppm);
            b.number("yPelsPerMeter", s.yppm);
            b.number("clrUsed", s.clrUsed);
            b.number("clrImportant", s.clrImportant);
            b.number("extraSize", s.extraSize);
            b.string("extra", hex(s.extra));
            b.end();
        }
        if (e) {
            b.beginObject("extendedStreamProperties");
            b.number("offset", e->at);
            b.number("size", e->size);
            b.number("startTime", e->start);
            b.number("endTime", e->endTime);
            b.number("dataBitrate", e->dataBitrate);
            b.number("bufferSize", e->bufferSize);
            b.number("initialBufferFullness", e->initialFullness);
            b.number("alternateDataBitrate", e->altBitrate);
            b.number("alternateBufferSize", e->altBuffer);
            b.number("alternateInitialBufferFullness", e->altFullness);
            b.number("maximumObjectSize", e->maxObject);
            b.number("flags", e->flags);
            b.number("languageIndex", e->language);
            b.number("averageTimePerFrame", e->avgTimePerFrame);
            if (!e->names.empty()) {
                b.beginArray("names");
                for (auto& nm : e->names) {
                    b.beginObject("");
                    b.number("languageIndex", nm.first);
                    textMember(b, "name", nm.second);
                    b.end();
                }
                b.end();
            }
            if (!e->exts.empty()) {
                b.beginArray("payloadExtensions");
                for (auto& x : e->exts) {
                    b.beginObject("");
                    b.string("id", x.id);
                    b.number("dataSize", x.dataSize);
                    b.number("infoSize", x.infoSize);
                    b.end();
                }
                b.end();
            }
            b.end();
        }
        b.end();
    }
}

void Asf::writeAttributes() {
    if (attrs_.empty()) return;
    // The common names first (the file's, stream 0 and language 0), then every attribute
    for (auto& a : attrs_) {
        if (!a.name.ok || a.stream || a.language || a.bad) continue;
        for (auto& m : kCommon) {
            if (a.name.text != m[0]) continue;
            if (a.type == 0 && a.text.ok && !a.text.text.empty())
                c_.tag("asf", m[1], a.text.text);
            else if (a.type == 3 || a.type == 5)
                c_.tagNumber("asf", m[1], static_cast<int64_t>(a.number));
        }
    }
    auto& b = c_.tagMember("asf", "attributes", true);
    for (auto& a : attrs_) {
        b.objectAt(a.at, a.size);
        textMember(b, "name", a.name);
        b.number("type", a.type);
        if (a.type <= 6) b.string("typeName", kTypeNames[a.type]);
        b.string("object", a.object);
        if (a.hasStream) b.number("stream", a.stream);
        if (a.hasLanguage) {
            b.number("languageIndex", a.language);
            if (a.language < languages_.size() && languages_[a.language].ok)
                b.string("language", languages_[a.language].text);
        }
        b.number("valueSize", a.valueSize);
        if (a.bad) {
            b.null("value");
            b.string("valueHex", hex(a.bytes));
            b.string("valueError", a.type > 6 ? "type" : "size");
        } else {
            switch (a.type) {
            case 0:
                textMember(b, "value", a.text);
                break;
            case 1:
                b.string("valueHex", hex(a.bytes));
                break;
            case 2:
                b.boolean("value", a.boolean);
                break;
            case 3:
            case 4:
            case 5:
                b.number("value", a.number);
                if (a.type == 4 && a.name.ok && a.name.text == "WM/EncodingTime") {
                    std::string iso = fileTime(a.number);
                    if (!iso.empty()) b.string("time", iso);
                }
                break;
            case 6:
                b.string("value", a.bytes);
                break;
            }
        }
        b.number("offset", a.at);
        b.number("size", a.size);
        b.end();
    }
    // WM/Picture (the layout Windows writes: the picture type, the data's size, the MIME type and
    // the description, each UTF-16 ending with a NUL, then the data), each as a picture
    for (auto& a : attrs_) {
        if (!a.picture) continue;
        uint64_t valueAt = a.at + a.size - a.valueSize;
        // Its first bytes in memory: the type, the size, and the two texts (each at most
        // 4 × kMaxText bytes: past that they're not looked for)
        std::string head = in_.str(valueAt, static_cast<size_t>(std::min<uint64_t>(
                                                a.valueSize, 5 + 8 * uint64_t{kMaxText})));
        size_t p0 = 5;
        auto zText = [&](Text& t) {
            for (size_t i = p0; i + 1 < head.size(); i += 2) {
                if (head[i] == 0 && head[i + 1] == 0) {
                    std::string units = head.substr(p0, i - p0);
                    t.ok = utf16(units, false, t.text);
                    if (!t.ok)
                        t.raw = units.substr(
                            0, static_cast<size_t>(std::min<uint64_t>(units.size(), kMaxHexBytes)));
                    t.text = c_.capText(t.text, kMaxText, valueAt + p0, "WM/Picture's text");
                    p0 = i + 2;
                    return true;
                }
            }
            return false;
        };
        Text mime, desc;
        bool texts = head.size() >= 5 && zText(mime) && zText(desc);
        uint64_t type = head.size() >= 5 ? static_cast<uint8_t>(head[0]) : 0;
        uint64_t len =
            head.size() >= 5 ? le32(reinterpret_cast<const uint8_t*>(head.data() + 1)) : 0;
        if (!texts || len > a.valueSize - p0) {
            c_.say("pictureCut", a.at,
                   "The WM/Picture at {} is cut short: its {} run past its {,} bytes",
                   {a.at, texts ? "data" : "MIME type or description", a.valueSize});
            continue;
        }
        Ctx::AudioPic* p = c_.audioPicture(valueAt + p0, len, "asf:WM/Picture",
                                           mime.ok && isAscii(mime.text) ? mime.text : "");
        if (!p) continue;
        p->type = static_cast<int64_t>(type);
        if (desc.ok) {
            p->description = desc.text;
            p->hasDescription = true;
        }
    }
}

} // namespace

// For Detect: the Header Object's Stream Properties' types, its objects' headers walked (at most
// 256): "wmv" with a video stream, "wma" with audio only, else "asf"
std::string asfWord(Bytes& in) {
    Obj h;
    if (!readObj(in, 0, in.size(), h) || h.kind != kHeader) return "asf";
    uint64_t end = std::min(h.size, in.size());
    uint64_t at = 30;
    bool video = false, audio = false;
    for (int k = 0; k < 256; ++k) {
        Obj o;
        if (!readObj(in, at, end, o) || o.size < 24 || o.size > end - at) break;
        uint8_t t[16];
        if (o.kind == kStreamProperties && o.size >= 40 && in.read(at + 24, 16, t)) {
            const GuidName* g = lookup(guidText(t));
            video = video || (g && g->kind == kVideoMedia);
            audio = audio || (g && g->kind == kAudioMedia);
        }
        at += o.size;
    }
    return video ? "wmv" : audio ? "wma" : "asf";
}

void parseAsf(Ctx& c) {
    Asf(c).run();
}

} // namespace bineye::media
