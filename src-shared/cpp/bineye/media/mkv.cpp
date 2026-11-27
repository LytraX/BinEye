// Parse media's Matroska and WebM reader (task 158): RFC 8794 (EBML) and RFC 9559 (Matroska), the
// Matroska tags and codec mappings documents; WebM is Matroska with its DocType.
//
// - **The elements:** an ID of 1 to 4 bytes (its marker kept), a size of 1 to 8 bytes (all ones:
//   unknown), the data. Every size is checked against what holds it: an element past its parent
//   is a warning with its offset, and what it holds isn't read past the parent.
// - **A large file is a few reads.** The Segment's top-level elements are read until the first
//   Cluster. With a SeekHead, the elements it names after that (Cues, Tags, Chapters,
//   Attachments, a second SeekHead) are read where it says, in their offsets' order, and the
//   Clusters aren't walked. Without one, the top-level elements are walked by their sizes, each
//   Cluster skipped (its header read, never its blocks). A Cluster of unknown size (live WebM) has
//   no size to skip by: its children are walked by theirs, at most the entries left before Most
//   entries, then the walk stops with a warning.
// - **The duration** is Info's Duration (a float, as stored) times its TimestampScale (1,000,000 ns
//   when not stated, RFC 9559's default), exactly: a binary float is a fraction whose denominator
//   is a power of two, so the seconds are num / den with a decimal that's always exact.
// - **Only what's stated:** an element a TrackEntry doesn't have is absent from its stream (the
//   specification's defaults, FlagDefault's 1 or Language's "eng", aren't written for it).
#include "media/internal.h"

#include <algorithm>

namespace bineye::media {

namespace {

// The IDs read (RFC 9559's names; RFC 8794's for the header)
enum : uint32_t {
    kEbml = 0x1A45DFA3,
    kEbmlVersion = 0x4286,
    kEbmlReadVersion = 0x42F7,
    kEbmlMaxIdLength = 0x42F2,
    kEbmlMaxSizeLength = 0x42F3,
    kDocType = 0x4282,
    kDocTypeVersion = 0x4287,
    kDocTypeReadVersion = 0x4285,
    kVoid = 0xEC,
    kCrc32 = 0xBF,
    kSegment = 0x18538067,
    kSeekHead = 0x114D9B74,
    kSeek = 0x4DBB,
    kSeekId = 0x53AB,
    kSeekPosition = 0x53AC,
    kInfo = 0x1549A966,
    kTimestampScale = 0x2AD7B1,
    kDuration = 0x4489,
    kDateUtc = 0x4461,
    kTitle = 0x7BA9,
    kMuxingApp = 0x4D80,
    kWritingApp = 0x5741,
    kSegmentUuid = 0x73A4,
    kTracks = 0x1654AE6B,
    kTrackEntry = 0xAE,
    kTrackNumber = 0xD7,
    kTrackUid = 0x73C5,
    kTrackType = 0x83,
    kFlagEnabled = 0xB9,
    kFlagDefault = 0x88,
    kFlagForced = 0x55AA,
    kFlagLacing = 0x9C,
    kDefaultDuration = 0x23E383,
    kName = 0x536E,
    kLanguage = 0x22B59C,
    kLanguageBcp47 = 0x22B59D,
    kCodecId = 0x86,
    kCodecPrivate = 0x63A2,
    kCodecName = 0x258688,
    kCodecDelay = 0x56AA,
    kSeekPreRoll = 0x56BB,
    kVideo = 0xE0,
    kFlagInterlaced = 0x9A,
    kStereoMode = 0x53B8,
    kAlphaMode = 0x53C0,
    kPixelWidth = 0xB0,
    kPixelHeight = 0xBA,
    kPixelCropBottom = 0x54AA,
    kPixelCropTop = 0x54BB,
    kPixelCropLeft = 0x54CC,
    kPixelCropRight = 0x54DD,
    kDisplayWidth = 0x54B0,
    kDisplayHeight = 0x54BA,
    kDisplayUnit = 0x54B2,
    kColour = 0x55B0,
    kMatrixCoefficients = 0x55B1,
    kBitsPerChannel = 0x55B2,
    kRange = 0x55B9,
    kTransferCharacteristics = 0x55BA,
    kPrimaries = 0x55BB,
    kMaxCll = 0x55BC,
    kMaxFall = 0x55BD,
    kAudio = 0xE1,
    kSamplingFrequency = 0xB5,
    kOutputSamplingFrequency = 0x78B5,
    kChannels = 0x9F,
    kBitDepth = 0x6264,
    kCues = 0x1C53BB6B,
    kCuePoint = 0xBB,
    kChapters = 0x1043A770,
    kEditionEntry = 0x45B9,
    kEditionUid = 0x45BC,
    kEditionFlagHidden = 0x45BD,
    kEditionFlagDefault = 0x45DB,
    kEditionFlagOrdered = 0x45DD,
    kChapterAtom = 0xB6,
    kChapterUid = 0x73C4,
    kChapterStringUid = 0x5654,
    kChapterTimeStart = 0x91,
    kChapterTimeEnd = 0x92,
    kChapterFlagHidden = 0x98,
    kChapterFlagEnabled = 0x4598,
    kChapterDisplay = 0x80,
    kChapString = 0x85,
    kChapLanguage = 0x437C,
    kChapLanguageBcp47 = 0x437D,
    kChapCountry = 0x437E,
    kTags = 0x1254C367,
    kTag = 0x7373,
    kTargets = 0x63C0,
    kTargetTypeValue = 0x68CA,
    kTargetType = 0x63CA,
    kTagTrackUid = 0x63C5,
    kTagEditionUid = 0x63C9,
    kTagChapterUid = 0x63C4,
    kTagAttachmentUid = 0x63C6,
    kSimpleTag = 0x67C8,
    kTagName = 0x45A3,
    kTagLanguage = 0x447A,
    kTagLanguageBcp47 = 0x447B,
    kTagDefault = 0x4484,
    kTagString = 0x4487,
    kTagBinary = 0x4485,
    kAttachments = 0x1941A469,
    kAttachedFile = 0x61A7,
    kFileDescription = 0x467E,
    kFileName = 0x466E,
    kFileMediaType = 0x4660,
    kFileData = 0x465C,
    kFileUid = 0x46AE,
    kCluster = 0x1F43B675,
};

const char* levelOneName(uint32_t id) {
    switch (id) {
    case kSeekHead:
        return "SeekHead";
    case kInfo:
        return "Info";
    case kTracks:
        return "Tracks";
    case kCues:
        return "Cues";
    case kChapters:
        return "Chapters";
    case kTags:
        return "Tags";
    case kAttachments:
        return "Attachments";
    case kCluster:
        return "Cluster";
    case kVoid:
        return "Void";
    case kCrc32:
        return "CRC-32";
    }
    return nullptr;
}

std::string idHex(uint32_t id) {
    uint8_t b[4] = {static_cast<uint8_t>(id >> 24), static_cast<uint8_t>(id >> 16),
                    static_cast<uint8_t>(id >> 8), static_cast<uint8_t>(id)};
    size_t skip = id > 0xFFFFFF ? 0 : id > 0xFFFF ? 1 : id > 0xFF ? 2 : 3;
    return hex(b + skip, 4 - skip);
}

struct El {
    uint64_t at = 0;
    uint32_t id = 0;
    uint64_t head = 0; // the ID's and the size's bytes
    uint64_t size = 0; // as stated (unknown: what holds it, to its end)
    bool unknown = false;
    bool cut = false; // its stated size runs past what holds it: size is cut to it
    uint64_t data() const { return at + head; }
    uint64_t end() const { return at + head + size; }
};

// The element at `at` inside [at, limit): false when its header isn't there or isn't one (an ID
// of more than 4 bytes, a size of more than 8)
bool readEl(Bytes& in, uint64_t at, uint64_t limit, El& e) {
    e = El{};
    e.at = at;
    if (at >= limit) return false;
    uint8_t h[12] = {};
    size_t n = static_cast<size_t>(std::min<uint64_t>(12, limit - at));
    if (!in.read(at, n, h)) return false;
    int il = 0;
    while (il < 4 && !(h[0] & (0x80 >> il))) ++il;
    if (il == 4) return false;
    size_t idLen = static_cast<size_t>(il) + 1;
    if (idLen > n) return false;
    for (size_t k = 0; k < idLen; ++k) e.id = (e.id << 8) | h[k];
    uint8_t s0 = idLen < n ? h[idLen] : 0;
    if (idLen >= n || s0 == 0) return false;
    int sl = 0;
    while (!(s0 & (0x80 >> sl))) ++sl;
    size_t sizeLen = static_cast<size_t>(sl) + 1;
    if (idLen + sizeLen > n) return false;
    uint64_t v = s0 & (0xFF >> (sl + 1));
    bool ones = v == (0xFFu >> (sl + 1));
    for (size_t k = 1; k < sizeLen; ++k) {
        v = (v << 8) | h[idLen + k];
        ones = ones && h[idLen + k] == 0xFF;
    }
    e.head = idLen + sizeLen;
    uint64_t room = limit - at - e.head;
    if (ones) {
        e.unknown = true;
        e.size = room;
    } else if (v > room) {
        e.cut = true;
        e.size = room;
    } else {
        e.size = v;
    }
    return true;
}

uint64_t uintOf(Bytes& in, const El& e) {
    uint8_t b[8] = {};
    size_t n = static_cast<size_t>(std::min<uint64_t>(e.size, 8));
    in.read(e.data() + e.size - n, n, b);
    uint64_t v = 0;
    for (size_t k = 0; k < n; ++k) v = (v << 8) | b[k];
    return v;
}

int64_t intOf(Bytes& in, const El& e) {
    uint64_t v = uintOf(in, e);
    size_t n = static_cast<size_t>(std::min<uint64_t>(e.size, 8));
    if (n && n < 8 && (v >> (8 * n - 1)) & 1) v |= ~uint64_t{0} << (8 * n);
    return static_cast<int64_t>(v);
}

// A float of 4 or 8 bytes (0 bytes is 0.0); false for another size
bool floatOf(Bytes& in, const El& e, double& d) {
    uint8_t b[8];
    if (e.size == 0) {
        d = 0;
        return true;
    }
    if (e.size == 4 && in.read(e.data(), 4, b)) {
        uint32_t u = be32(b);
        float f;
        std::memcpy(&f, &u, 4);
        d = f;
        return true;
    }
    if (e.size == 8 && in.read(e.data(), 8, b)) {
        uint64_t u = be64(b);
        std::memcpy(&d, &u, 8);
        return true;
    }
    return false;
}

std::string textOf(Bytes& in, const El& e) {
    std::string s = in.str(e.data(), static_cast<size_t>(std::min<uint64_t>(e.size, kMaxText)));
    return trimEnd(s, false);
}

// A float's value as JSON: a whole number, else its shortest digits
void floatMember(record::TreeBuilder& b, std::string_view name, double d) {
    if (d >= 0 && d < 1e15 && d == static_cast<double>(static_cast<uint64_t>(d))) {
        b.number(name, static_cast<uint64_t>(d));
        return;
    }
    std::string j = jsonDouble(d);
    if (j.empty())
        b.null(name);
    else
        b.numberText(name, j, false);
}

const char* codecIdName(const std::string& id) {
    static const char* const m[][2] = {
        {"V_MPEG4/ISO/AVC", "H.264/AVC"},
        {"V_MPEGH/ISO/HEVC", "H.265/HEVC"},
        {"V_MPEGI/ISO/VVC", "H.266/VVC"},
        {"V_AV1", "AV1"},
        {"V_VP8", "VP8"},
        {"V_VP9", "VP9"},
        {"V_MPEG4/ISO/SP", "MPEG-4 Visual (Simple)"},
        {"V_MPEG4/ISO/ASP", "MPEG-4 Visual (Advanced Simple)"},
        {"V_MPEG4/ISO/AP", "MPEG-4 Visual (Advanced)"},
        {"V_MPEG4/MS/V3", "Microsoft MPEG-4 v3"},
        {"V_MPEG1", "MPEG-1 Video"},
        {"V_MPEG2", "MPEG-2 Video"},
        {"V_THEORA", "Theora"},
        {"V_PRORES", "Apple ProRes"},
        {"V_FFV1", "FFV1"},
        {"V_UNCOMPRESSED", "Uncompressed"},
        {"V_MS/VFW/FOURCC", "Video for Windows"},
        {"V_QUICKTIME", "QuickTime"},
        {"V_REAL/RV40", "RealVideo 4"},
        {"V_MJPEG", "Motion JPEG"},
        {"A_AAC", "AAC"},
        {"A_AAC/MPEG4/LC", "AAC LC"},
        {"A_AAC/MPEG4/LC/SBR", "HE-AAC (SBR)"},
        {"A_AAC/MPEG4/MAIN", "AAC Main"},
        {"A_AAC/MPEG2/LC", "MPEG-2 AAC LC"},
        {"A_OPUS", "Opus"},
        {"A_VORBIS", "Vorbis"},
        {"A_FLAC", "FLAC"},
        {"A_MPEG/L3", "MP3"},
        {"A_MPEG/L2", "MPEG Audio Layer II"},
        {"A_MPEG/L1", "MPEG Audio Layer I"},
        {"A_AC3", "AC-3"},
        {"A_EAC3", "E-AC-3"},
        {"A_DTS", "DTS"},
        {"A_TRUEHD", "Dolby TrueHD"},
        {"A_MLP", "MLP"},
        {"A_ALAC", "Apple Lossless"},
        {"A_PCM/INT/LIT", "PCM (little-endian)"},
        {"A_PCM/INT/BIG", "PCM (big-endian)"},
        {"A_PCM/FLOAT/IEEE", "PCM (float)"},
        {"A_MS/ACM", "Windows ACM"},
        {"A_WAVPACK4", "WavPack"},
        {"A_TTA1", "TTA"},
        {"S_TEXT/UTF8", "Text (SubRip)"},
        {"S_TEXT/ASCII", "Text (ASCII)"},
        {"S_TEXT/SSA", "SSA"},
        {"S_TEXT/ASS", "ASS"},
        {"S_TEXT/WEBVTT", "WebVTT"},
        {"S_TEXT/USF", "USF"},
        {"S_VOBSUB", "VobSub"},
        {"S_HDMV/PGS", "PGS"},
        {"S_HDMV/TEXTST", "HDMV Text"},
        {"S_DVBSUB", "DVB subtitles"},
        {"S_KATE", "Kate"},
        {"S_ARIBSUB", "ARIB subtitles"},
        {"B_VOBBTN", "VobBtn"},
        {"D_WEBVTT/SUBTITLES", "WebVTT"},
    };
    for (auto& x : m)
        if (id == x[0]) return x[1];
    return nullptr;
}

const char* trackKind(uint64_t t) {
    switch (t) {
    case 1:
        return "video";
    case 2:
        return "audio";
    case 3:
        return "complex";
    case 0x10:
        return "logo";
    case 0x11:
        return "subtitle";
    case 0x12:
        return "buttons";
    case 0x20:
        return "control";
    case 0x21:
        return "metadata";
    }
    return nullptr;
}

class Mkv {
public:
    explicit Mkv(Ctx& c) : c_(c), in_(c.in) {}
    void run();

private:
    // Each child of `p` (the parent's data, to its end): false stops the walk. An element past
    // its parent, or one that can't be read, is a warning; the walk stops there
    template <class F>
    void each(const El& p, const char* where, F f);
    void header(const El& e);
    void seekHead(const El& e, int depth);
    void info(const El& e);
    void tracks(const El& e);
    void track(const El& e);
    void tags(const El& e);
    void simpleTag(record::TreeBuilder& b, const El& e, bool whole, int depth);
    void chapters(const El& e);
    void atom(const El& e, uint64_t edition, int depth);
    void attachments(const El& e);
    void cues(const El& e);
    void levelOne(const El& e);
    // An unknown-size Cluster's children, by their sizes: where the next top-level element starts
    // (or 0, the walk stopped)
    uint64_t unknownCluster(const El& e);

    Ctx& c_;
    Bytes& in_;
    uint64_t segData_ = 0, segEnd_ = 0;
    uint64_t scale_ = 1000000;
    bool hasDuration_ = false;
    double duration_ = 0;
    std::vector<std::pair<uint64_t, uint32_t>> seeks_; // the input's offset, the ID
    std::vector<uint64_t> done_;                       // offsets read
    uint64_t clusters_ = 0;
    int seekHeads_ = 0;
    bool clustersWalked_ = true;
    uint64_t cuePoints_ = 0;
    bool hasCues_ = false;
    uint64_t cuesAt_ = 0, cuesSize_ = 0;
    struct Attachment {
        uint64_t at = 0, size = 0;
        std::string name, mime, description;
        bool hasUid = false;
        uint64_t uid = 0;
        uint64_t dataAt = 0, dataSize = 0;
        bool hasData = false;
    };
    std::vector<Attachment> attachments_;
    struct Edition {
        uint64_t at = 0, size = 0;
        bool hasUid = false, hidden = false, isDefault = false, ordered = false;
        bool hasHidden = false, hasDefault = false, hasOrdered = false;
        uint64_t uid = 0, atoms = 0;
    };
    std::vector<Edition> editions_;
    std::vector<std::pair<std::string, uint64_t>> seekList_; // for the record: name or ID, position
    struct SeekEntry {
        uint64_t at, size, position;
        uint32_t id;
    };
    std::vector<SeekEntry> seekEntries_;
};

template <class F>
void Mkv::each(const El& p, const char* where, F f) {
    uint64_t at = p.data(), end = p.end();
    while (at < end) {
        El e;
        if (!readEl(in_, at, end, e)) {
            c_.say("ebml", at,
                   "The {} at {} has an element at {} that can't be read: what follows "
                   "in it isn't read",
                   {where, p.at, at});
            return;
        }
        c_.count();
        if (e.cut) {
            c_.say("ebmlSize", at,
                   "The element {} at {} is longer than the {} at {} that holds it: it's read to "
                   "its parent's end, and nothing after it",
                   {idHex(e.id), at, where, p.at});
        }
        if (!f(e)) return;
        if (e.cut || e.unknown) return;
        at = e.end();
    }
}

void Mkv::header(const El& h) {
    auto& d = c_.details();
    d.beginObject("ebml");
    each(h, "EBML header", [&](const El& e) {
        switch (e.id) {
        case kEbmlVersion:
            d.number("version", uintOf(in_, e));
            break;
        case kEbmlReadVersion:
            d.number("readVersion", uintOf(in_, e));
            break;
        case kEbmlMaxIdLength:
            d.number("maxIdLength", uintOf(in_, e));
            break;
        case kEbmlMaxSizeLength:
            d.number("maxSizeLength", uintOf(in_, e));
            break;
        case kDocType:
            asciiMember(d, "docType", textOf(in_, e));
            break;
        case kDocTypeVersion:
            d.number("docTypeVersion", uintOf(in_, e));
            break;
        case kDocTypeReadVersion:
            d.number("docTypeReadVersion", uintOf(in_, e));
            break;
        }
        return true;
    });
    d.end();
}

void Mkv::seekHead(const El& sh, int depth) {
    each(sh, "SeekHead", [&](const El& s) {
        if (s.id != kSeek) return true;
        uint32_t id = 0;
        bool hasId = false, hasPos = false;
        uint64_t pos = 0;
        each(s, "Seek", [&](const El& e) {
            if (e.id == kSeekId && e.size >= 1 && e.size <= 4) {
                hasId = true;
                id = static_cast<uint32_t>(uintOf(in_, e));
            } else if (e.id == kSeekPosition && e.size <= 8) {
                hasPos = true;
                pos = uintOf(in_, e);
            }
            return true;
        });
        if (!hasId || !hasPos) return true;
        seekEntries_.push_back({s.at, s.end() - s.at, pos, id});
        if (pos >= segEnd_ - segData_) {
            c_.say("seekOutside", s.at,
                   "The SeekHead's entry at {} points at {,} in the Segment, past its end ({,}): "
                   "it isn't followed",
                   {s.at, pos, segEnd_ - segData_});
            return true;
        }
        // The first two SeekHeads' entries are followed (a SeekHead may point at a second one)
        if (depth <= 2) seeks_.push_back({segData_ + pos, id});
        return true;
    });
}

void Mkv::info(const El& ie) {
    auto& d = c_.details();
    d.beginObject("info");
    each(ie, "Info", [&](const El& e) {
        switch (e.id) {
        case kTimestampScale:
            scale_ = uintOf(in_, e);
            d.number("timestampScale", scale_);
            break;
        case kDuration: {
            double v;
            if (floatOf(in_, e, v)) {
                hasDuration_ = true;
                duration_ = v;
                floatMember(d, "duration", v);
                d.number("durationBytes", e.size);
            }
            break;
        }
        case kDateUtc:
            if (e.size == 8) {
                int64_t ns = intOf(in_, e);
                d.integer("dateUtc", ns);
                // Nanoseconds since 2001-01-01T00:00:00 UTC (RFC 9559, 5.1.2.6)
                const int64_t from2001 = 978307200;
                int64_t sec = ns / 1000000000, rem = ns % 1000000000;
                if (rem < 0) {
                    rem += 1000000000;
                    --sec;
                }
                std::string iso = isoDate(sec + from2001, static_cast<uint32_t>(rem));
                if (!iso.empty()) d.string("date", iso);
            }
            break;
        case kTitle: {
            std::string t = textOf(in_, e);
            if (record::validUtf8(t)) {
                d.string("title", t);
                if (!t.empty()) c_.tag("matroska", "title", t);
            }
            break;
        }
        case kMuxingApp: {
            std::string t = textOf(in_, e);
            if (record::validUtf8(t)) d.string("muxingApp", t);
            break;
        }
        case kWritingApp: {
            std::string t = textOf(in_, e);
            if (record::validUtf8(t)) {
                d.string("writingApp", t);
            }
            break;
        }
        case kSegmentUuid:
            if (e.size == 16) d.string("segmentUuid", hex(in_.str(e.data(), 16)));
            break;
        }
        return true;
    });
    d.end();
}

void Mkv::track(const El& te) {
    auto& s = c_.streams();
    s.objectAt(te.at, te.end() - te.at);
    // The elements in the order RFC 9559 lists them don't matter: each is written as found, the
    // kind and codec first
    uint64_t type = 0, number = 0, uid = 0, dd = 0, delay = 0, preroll = 0;
    bool hasType = false, hasNumber = false, hasUid = false, hasDd = false, hasDelay = false,
         hasPreroll = false;
    int enabled = -1, isDefault = -1, forced = -1, lacing = -1;
    std::string codec, codecName, name, lang, bcp;
    bool hasCodec = false, hasName = false, hasCodecName = false, hasLang = false, hasBcp = false;
    uint64_t privAt = 0, privSize = 0;
    bool hasPriv = false;
    El video{}, audio{};
    bool hasVideo = false, hasAudio = false;
    each(te, "TrackEntry", [&](const El& e) {
        switch (e.id) {
        case kTrackNumber:
            hasNumber = true;
            number = uintOf(in_, e);
            break;
        case kTrackUid:
            hasUid = true;
            uid = uintOf(in_, e);
            break;
        case kTrackType:
            hasType = true;
            type = uintOf(in_, e);
            break;
        case kFlagEnabled:
            enabled = uintOf(in_, e) != 0;
            break;
        case kFlagDefault:
            isDefault = uintOf(in_, e) != 0;
            break;
        case kFlagForced:
            forced = uintOf(in_, e) != 0;
            break;
        case kFlagLacing:
            lacing = uintOf(in_, e) != 0;
            break;
        case kDefaultDuration:
            hasDd = true;
            dd = uintOf(in_, e);
            break;
        case kName:
            name = textOf(in_, e);
            hasName = record::validUtf8(name);
            break;
        case kLanguage:
            lang = textOf(in_, e);
            hasLang = true;
            break;
        case kLanguageBcp47:
            bcp = textOf(in_, e);
            hasBcp = true;
            break;
        case kCodecId:
            codec = textOf(in_, e);
            hasCodec = true;
            break;
        case kCodecPrivate:
            hasPriv = true;
            privAt = e.data();
            privSize = e.size;
            break;
        case kCodecName:
            codecName = textOf(in_, e);
            hasCodecName = record::validUtf8(codecName);
            break;
        case kCodecDelay:
            hasDelay = true;
            delay = uintOf(in_, e);
            break;
        case kSeekPreRoll:
            hasPreroll = true;
            preroll = uintOf(in_, e);
            break;
        case kVideo:
            hasVideo = true;
            video = e;
            break;
        case kAudio:
            hasAudio = true;
            audio = e;
            break;
        }
        return true;
    });
    if (hasType) {
        const char* k = trackKind(type);
        if (k)
            s.string("kind", k);
        else
            s.number("kind", type);
    }
    if (hasCodec) {
        asciiMember(s, "codec", codec);
        if (const char* n = codecIdName(codec)) s.string("codecName", n);
    }
    // A Video for Windows or ACM track's FourCC or format tag, in CodecPrivate's header
    if (hasCodec && hasPriv && codec == "V_MS/VFW/FOURCC" && privSize >= 20) {
        uint8_t b[4];
        in_.read(privAt + 16, 4, b);
        s.string("fourcc", fourcc(b));
    } else if (hasCodec && hasPriv && codec == "A_MS/ACM" && privSize >= 2) {
        uint8_t b[2];
        in_.read(privAt, 2, b);
        s.number("formatTag", le16(b));
    } else if (hasCodec && hasPriv && codec == "V_MPEG4/ISO/AVC" && privSize >= 4) {
        // Its AVCDecoderConfigurationRecord: RFC 6381's codecs from its profile and level
        uint8_t b[4];
        in_.read(privAt, 4, b);
        if (b[0] == 1) {
            static const char* x = "0123456789ABCDEF";
            std::string v = "avc1.";
            for (int i = 1; i < 4; ++i) {
                v += x[b[i] >> 4];
                v += x[b[i] & 15];
            }
            s.string("codecs", v);
        }
    }
    if (hasVideo) {
        uint64_t w = 0, h = 0;
        bool hw = false, hh = false;
        std::vector<std::pair<const char*, uint64_t>> more;
        El colour{};
        bool hasColour = false;
        each(video, "Video", [&](const El& e) {
            switch (e.id) {
            case kPixelWidth:
                hw = true;
                w = uintOf(in_, e);
                break;
            case kPixelHeight:
                hh = true;
                h = uintOf(in_, e);
                break;
            case kDisplayWidth:
                more.push_back({"displayWidth", uintOf(in_, e)});
                break;
            case kDisplayHeight:
                more.push_back({"displayHeight", uintOf(in_, e)});
                break;
            case kDisplayUnit:
                more.push_back({"displayUnit", uintOf(in_, e)});
                break;
            case kPixelCropTop:
                more.push_back({"cropTop", uintOf(in_, e)});
                break;
            case kPixelCropBottom:
                more.push_back({"cropBottom", uintOf(in_, e)});
                break;
            case kPixelCropLeft:
                more.push_back({"cropLeft", uintOf(in_, e)});
                break;
            case kPixelCropRight:
                more.push_back({"cropRight", uintOf(in_, e)});
                break;
            case kFlagInterlaced:
                more.push_back({"interlaced", uintOf(in_, e)});
                break;
            case kStereoMode:
                more.push_back({"stereoMode", uintOf(in_, e)});
                break;
            case kAlphaMode:
                more.push_back({"alphaMode", uintOf(in_, e)});
                break;
            case kColour:
                hasColour = true;
                colour = e;
                break;
            }
            return true;
        });
        if (hw) s.number("width", w);
        if (hh) s.number("height", h);
        for (auto& m : more) s.number(m.first, m.second);
        if (hasColour) {
            s.beginObject("colour");
            each(colour, "Colour", [&](const El& e) {
                uint64_t v = uintOf(in_, e);
                switch (e.id) {
                case kMatrixCoefficients:
                    s.number("matrixCoefficients", v);
                    if (const char* n = matrixName(v)) s.string("matrixCoefficientsName", n);
                    break;
                case kBitsPerChannel:
                    s.number("bitsPerChannel", v);
                    break;
                case kRange:
                    s.number("colourRange", v);
                    break;
                case kTransferCharacteristics:
                    s.number("transferCharacteristics", v);
                    if (const char* n = transferName(v)) s.string("transferCharacteristicsName", n);
                    break;
                case kPrimaries:
                    s.number("primaries", v);
                    if (const char* n = primariesName(v)) s.string("primariesName", n);
                    break;
                case kMaxCll:
                    s.number("maxCll", v);
                    break;
                case kMaxFall:
                    s.number("maxFall", v);
                    break;
                }
                return true;
            });
            s.end();
        }
    }
    if (hasAudio) {
        each(audio, "Audio", [&](const El& e) {
            double v;
            switch (e.id) {
            case kSamplingFrequency:
                if (floatOf(in_, e, v)) floatMember(s, "sampleRate", v);
                break;
            case kOutputSamplingFrequency:
                if (floatOf(in_, e, v)) floatMember(s, "outputSampleRate", v);
                break;
            case kChannels:
                s.number("channels", uintOf(in_, e));
                break;
            case kBitDepth:
                s.number("bitsPerSample", uintOf(in_, e));
                break;
            }
            return true;
        });
    }
    if (hasDd && dd) {
        // DefaultDuration: nanoseconds a frame, stated; the rate is exactly its inverse
        s.number("defaultDuration", dd);
        if (type == 1) {
            uint64_t num = 1000000000, den = dd;
            reduce(num, den);
            rateMember(s, "frameRate", num, den);
        }
    }
    if (hasBcp) {
        asciiMember(s, "language", bcp);
        if (hasLang) asciiMember(s, "languageLegacy", lang);
    } else if (hasLang) {
        asciiMember(s, "language", lang);
    }
    if (hasNumber) s.number("trackNumber", number);
    if (hasUid) s.number("trackUid", uid);
    if (hasName) s.string("name", name);
    if (hasCodecName) s.string("codecNameStated", codecName);
    if (enabled >= 0) s.boolean("enabled", enabled);
    if (isDefault >= 0) s.boolean("default", isDefault);
    if (forced >= 0) s.boolean("forced", forced);
    if (lacing >= 0) s.boolean("lacing", lacing);
    if (hasDelay) s.number("codecDelay", delay);
    if (hasPreroll) s.number("seekPreRoll", preroll);
    if (hasPriv) {
        s.beginObject("codecPrivate");
        s.number("offset", privAt);
        s.number("size", privSize);
        s.end();
    }
    s.end();
}

void Mkv::tracks(const El& t) {
    each(t, "Tracks", [&](const El& e) {
        if (e.id == kTrackEntry) track(e);
        return true;
    });
}

// The common names, from a tag for the whole segment (no UIDs in its Targets, its TargetTypeValue
// 50 or not stated): the Matroska tags document's names
const char* tagCommon(const std::string& n) {
    static const char* const m[][2] = {{"TITLE", "title"},        {"ARTIST", "artist"},
                                       {"COMPOSER", "composer"},  {"GENRE", "genre"},
                                       {"COMMENT", "comment"},    {"COPYRIGHT", "copyright"},
                                       {"ENCODER", "encoder"},    {"DESCRIPTION", "description"},
                                       {"DATE_RELEASED", "date"}, {"DATE_RECORDED", "date"}};
    for (auto& x : m)
        if (n == x[0]) return x[1];
    return nullptr;
}

void Mkv::simpleTag(record::TreeBuilder& b, const El& st, bool whole, int depth) {
    b.objectAt(st.at, st.end() - st.at);
    std::string name;
    bool hasName = false;
    bool kids = false;
    each(st, "SimpleTag", [&](const El& e) {
        switch (e.id) {
        case kTagName:
            name = textOf(in_, e);
            hasName = record::validUtf8(name);
            if (hasName) b.string("name", name);
            break;
        case kTagLanguage:
            asciiMember(b, "language", textOf(in_, e));
            break;
        case kTagLanguageBcp47:
            asciiMember(b, "languageBcp47", textOf(in_, e));
            break;
        case kTagDefault:
            b.boolean("default", uintOf(in_, e) != 0);
            break;
        case kTagString: {
            std::string v =
                in_.str(e.data(), static_cast<size_t>(std::min<uint64_t>(e.size, kMaxComment)));
            v = trimEnd(v, false);
            if (record::validUtf8(v)) {
                b.string("string", v);
                if (whole && depth == 0 && hasName)
                    if (const char* nm = tagCommon(name))
                        if (!v.empty()) c_.tag("matroska", nm, v);
            } else {
                b.null("string");
                b.string("stringHex", hex(v.substr(0, static_cast<size_t>(kMaxHexBytes))));
                b.string("stringError", "notUtf8");
            }
            break;
        }
        case kTagBinary:
            b.beginObject("binary");
            b.number("offset", e.data());
            b.number("size", e.size);
            b.end();
            break;
        case kSimpleTag:
            if (!kids) {
                kids = true;
                b.beginArray("children");
            }
            if (depth < 8) simpleTag(b, e, whole, depth + 1);
            break;
        }
        return true;
    });
    if (kids) b.end();
    b.end();
}

void Mkv::tags(const El& t) {
    auto& b = c_.tagMember("matroska", "tags", true);
    each(t, "Tags", [&](const El& tag) {
        if (tag.id != kTag) return true;
        b.objectAt(tag.at, tag.end() - tag.at);
        // Targets first (where it is in the Tag doesn't matter): whether it's the whole segment's
        bool whole = true, typeStated = false;
        uint64_t typeValue = 50;
        each(tag, "Tag", [&](const El& e) {
            if (e.id != kTargets) return true;
            b.beginObject("targets");
            each(e, "Targets", [&](const El& x) {
                switch (x.id) {
                case kTargetTypeValue:
                    typeStated = true;
                    typeValue = uintOf(in_, x);
                    b.number("typeValue", typeValue);
                    break;
                case kTargetType:
                    asciiMember(b, "type", textOf(in_, x));
                    break;
                case kTagTrackUid:
                    whole = false;
                    b.number("trackUid", uintOf(in_, x));
                    break;
                case kTagEditionUid:
                    whole = false;
                    b.number("editionUid", uintOf(in_, x));
                    break;
                case kTagChapterUid:
                    whole = false;
                    b.number("chapterUid", uintOf(in_, x));
                    break;
                case kTagAttachmentUid:
                    whole = false;
                    b.number("attachmentUid", uintOf(in_, x));
                    break;
                }
                return true;
            });
            b.end();
            return false;
        });
        (void)typeStated;
        if (typeValue != 50) whole = false;
        b.beginArray("simpleTags");
        each(tag, "Tag", [&](const El& e) {
            if (e.id == kSimpleTag) simpleTag(b, e, whole, 0);
            return true;
        });
        b.end();
        b.end();
        return true;
    });
}

void Mkv::atom(const El& ae, uint64_t edition, int depth) {
    auto& ch = c_.chapters();
    ch.objectAt(ae.at, ae.end() - ae.at);
    ch.string("source", "matroska");
    ch.number("edition", edition);
    if (depth) ch.number("depth", static_cast<uint64_t>(depth));
    bool title = false, display = false;
    std::vector<El> nested;
    each(ae, "ChapterAtom", [&](const El& e) {
        switch (e.id) {
        case kChapterUid:
            ch.number("uid", uintOf(in_, e));
            break;
        case kChapterStringUid: {
            std::string v = textOf(in_, e);
            if (record::validUtf8(v)) ch.string("stringUid", v);
            break;
        }
        case kChapterTimeStart:
            ch.number("start", uintOf(in_, e));
            ch.string("unit", "ns");
            break;
        case kChapterTimeEnd:
            ch.number("end", uintOf(in_, e));
            break;
        case kChapterFlagHidden:
            ch.boolean("hidden", uintOf(in_, e) != 0);
            break;
        case kChapterFlagEnabled:
            ch.boolean("enabled", uintOf(in_, e) != 0);
            break;
        case kChapterDisplay:
            // The first ChapterDisplay's string and language
            if (display) break;
            display = true;
            each(e, "ChapterDisplay", [&](const El& x) {
                if (x.id == kChapString && !title) {
                    std::string v = textOf(in_, x);
                    if (record::validUtf8(v)) {
                        title = true;
                        ch.string("title", v);
                    }
                } else if (x.id == kChapLanguage) {
                    asciiMember(ch, "language", textOf(in_, x));
                } else if (x.id == kChapLanguageBcp47) {
                    asciiMember(ch, "languageBcp47", textOf(in_, x));
                }
                return true;
            });
            break;
        case kChapterAtom:
            nested.push_back(e);
            break;
        }
        return true;
    });
    ch.end();
    // Nested atoms after it, with their depth
    if (depth < 8)
        for (auto& n : nested) atom(n, edition, depth + 1);
}

void Mkv::chapters(const El& c) {
    uint64_t index = 0;
    each(c, "Chapters", [&](const El& ed) {
        if (ed.id != kEditionEntry) return true;
        Edition e;
        e.at = ed.at;
        e.size = ed.end() - ed.at;
        ++index;
        each(ed, "EditionEntry", [&](const El& x) {
            switch (x.id) {
            case kEditionUid:
                e.hasUid = true;
                e.uid = uintOf(in_, x);
                break;
            case kEditionFlagHidden:
                e.hasHidden = true;
                e.hidden = uintOf(in_, x) != 0;
                break;
            case kEditionFlagDefault:
                e.hasDefault = true;
                e.isDefault = uintOf(in_, x) != 0;
                break;
            case kEditionFlagOrdered:
                e.hasOrdered = true;
                e.ordered = uintOf(in_, x) != 0;
                break;
            case kChapterAtom:
                ++e.atoms;
                atom(x, index, 0);
                break;
            }
            return true;
        });
        editions_.push_back(e);
        return true;
    });
}

void Mkv::attachments(const El& a) {
    each(a, "Attachments", [&](const El& f) {
        if (f.id != kAttachedFile) return true;
        Attachment at;
        at.at = f.at;
        at.size = f.end() - f.at;
        each(f, "AttachedFile", [&](const El& e) {
            switch (e.id) {
            case kFileName:
                at.name = textOf(in_, e);
                if (!record::validUtf8(at.name)) at.name.clear();
                break;
            case kFileMediaType:
                at.mime = textOf(in_, e);
                if (!isAscii(at.mime)) at.mime.clear();
                break;
            case kFileDescription:
                at.description = textOf(in_, e);
                if (!record::validUtf8(at.description)) at.description.clear();
                break;
            case kFileUid:
                at.hasUid = true;
                at.uid = uintOf(in_, e);
                break;
            case kFileData:
                at.hasData = true;
                at.dataAt = e.data();
                at.dataSize = e.size;
                break;
            }
            return true;
        });
        attachments_.push_back(at);
        if (at.hasData && at.mime.compare(0, 6, "image/") == 0) {
            if (auto* p = c_.audioPicture(at.dataAt, at.dataSize, "matroska:attachment", at.mime))
                if (!at.description.empty()) {
                    p->hasDescription = true;
                    p->description = at.description;
                }
        }
        return true;
    });
}

void Mkv::cues(const El& e) {
    hasCues_ = true;
    cuesAt_ = e.at;
    cuesSize_ = e.end() - e.at;
    each(e, "Cues", [&](const El& x) {
        if (x.id == kCuePoint) ++cuePoints_;
        return true;
    });
}

uint64_t Mkv::unknownCluster(const El& cl) {
    uint64_t at = cl.data(), left = c_.entriesLeft(), n = 0;
    while (at < segEnd_) {
        El e;
        if (!readEl(in_, at, segEnd_, e)) {
            c_.say("ebml", at,
                   "The Cluster at {} of unknown size has an element at {} that can't "
                   "be read: the rest of the Segment isn't read",
                   {cl.at, at});
            return 0;
        }
        // A top-level element ends the cluster
        if (levelOneName(e.id) && e.id != kVoid && e.id != kCrc32) return at;
        if (e.id == kEbml) return at;
        if (n + 1 >= left) {
            c_.count(n);
            c_.say("clusterWalk", at,
                   "The Cluster at {} has an unknown size: its children were walked to {} ({,} "
                   "elements, Most entries), and the {,} bytes after it aren't read",
                   {cl.at, at, n, segEnd_ - at});
            return 0;
        }
        ++n;
        if (e.cut || e.unknown) {
            c_.count(n);
            c_.say("ebmlSize", at,
                   "The element {} at {} in the Cluster of unknown size at {} "
                   "runs past the Segment's end",
                   {idHex(e.id), at, cl.at});
            return 0;
        }
        at = e.end();
    }
    c_.count(n);
    return at;
}

void Mkv::levelOne(const El& e) {
    done_.push_back(e.at);
    switch (e.id) {
    case kSeekHead:
        seekHead(e, ++seekHeads_);
        break;
    case kInfo:
        info(e);
        break;
    case kTracks:
        tracks(e);
        break;
    case kTags:
        tags(e);
        break;
    case kChapters:
        chapters(e);
        break;
    case kAttachments:
        attachments(e);
        break;
    case kCues:
        cues(e);
        break;
    }
}

void Mkv::run() {
    const uint64_t size = in_.size();
    El h;
    if (!readEl(in_, 0, size, h) || h.id != kEbml) {
        c_.say("ebml", 0, "The EBML header can't be read");
        return;
    }
    c_.node("EBML", 0, h.end());
    header(h);
    auto& d = c_.details();
    // The Segment after the header (a Void may come between)
    uint64_t at = h.end();
    El seg;
    bool found = false;
    while (at < size) {
        if (!readEl(in_, at, size, seg)) break;
        c_.count();
        if (seg.id == kSegment) {
            found = true;
            break;
        }
        c_.node(levelOneName(seg.id) ? levelOneName(seg.id) : idHex(seg.id), at, seg.end() - at);
        if (seg.unknown) break;
        at = seg.end();
    }
    if (!found) {
        c_.say("noSegment", at,
               "No Segment after the EBML header: the tracks and tags aren't known");
        return;
    }
    segData_ = seg.data();
    segEnd_ = seg.end();
    d.beginObject("segment");
    d.number("offset", seg.at);
    d.number("dataOffset", seg.data());
    if (seg.unknown)
        d.null("size");
    else
        d.number("size", seg.size);
    d.end();
    if (seg.cut)
        c_.say("segmentCut", seg.at,
               "The Segment at {} says it's longer than the file: it's read to the file's end",
               {seg.at});
    c_.openNode("Segment", seg.at, seg.end() - seg.at);
    // The top-level elements, to the first Cluster
    struct Node {
        uint64_t at, size;
        std::string name;
    };
    std::vector<Node> nodes;
    auto note = [&](const El& e) {
        const char* n = levelOneName(e.id);
        nodes.push_back({e.at, e.end() - e.at, n ? n : idHex(e.id)});
    };
    at = segData_;
    bool stopped = false, viaSeek = false;
    while (at < segEnd_) {
        El e;
        if (!readEl(in_, at, segEnd_, e)) {
            c_.say("ebml", at,
                   "The Segment has an element at {} that can't be read: what follows "
                   "isn't read",
                   {at});
            stopped = true;
            break;
        }
        c_.count();
        if (e.cut)
            c_.say("ebmlSize", at,
                   "The element {} at {} is longer than the Segment that holds it: it's read to "
                   "the Segment's end, and nothing after it",
                   {levelOneName(e.id) ? levelOneName(e.id) : idHex(e.id).c_str(), at});
        if (e.id == kCluster) {
            ++clusters_;
            note(e);
            // With a SeekHead naming elements after this, jump; else walk on
            bool ahead = false;
            for (auto& s : seeks_) ahead = ahead || (s.first > at && s.second != kCluster);
            if (ahead) {
                viaSeek = true;
                break;
            }
            if (e.unknown) {
                uint64_t next = unknownCluster(e);
                if (!next) {
                    stopped = true;
                    break;
                }
                nodes.back().size = next - e.at;
                at = next;
                continue;
            }
        } else {
            note(e);
            levelOne(e);
        }
        if (e.cut || e.unknown) break;
        at = e.end();
    }
    if (viaSeek) {
        clustersWalked_ = false;
        // The SeekHead's elements after the first Cluster, in their offsets' order, each once (a
        // second SeekHead's too)
        for (size_t round = 0; round < 3; ++round) {
            auto list = seeks_;
            seeks_.clear();
            insertionSort(list, [](const auto& x, const auto& y) { return x.first < y.first; });
            for (auto& s : list) {
                if (std::find(done_.begin(), done_.end(), s.first) != done_.end()) continue;
                if (s.second == kCluster) continue;
                El e;
                if (!readEl(in_, s.first, segEnd_, e)) {
                    c_.say("seek", s.first,
                           "The SeekHead points at {}, where no element can be "
                           "read",
                           {s.first});
                    continue;
                }
                c_.count();
                if (e.id != s.second) {
                    c_.say("seekMismatch", s.first,
                           "The SeekHead points at {} for the element {}, and {} is there",
                           {s.first, idHex(s.second), idHex(e.id)});
                    continue;
                }
                if (e.cut)
                    c_.say("ebmlSize", s.first,
                           "The element {} at {} is longer than the Segment that holds it: it's "
                           "read to the Segment's end",
                           {idHex(e.id), s.first});
                note(e);
                levelOne(e);
            }
            if (seeks_.empty()) break;
        }
    }
    (void)stopped;
    insertionSort(nodes, [](const Node& x, const Node& y) { return x.at < y.at; });
    for (auto& n : nodes) c_.node(n.name, n.at, n.size);
    c_.closeNode();
    // The record's parts gathered on the way
    if (!seekEntries_.empty()) {
        d.beginArray("seekHead");
        for (auto& s : seekEntries_) {
            d.objectAt(s.at, s.size);
            d.string("id", idHex(s.id));
            if (const char* n = levelOneName(s.id)) d.string("name", n);
            d.number("position", s.position);
            d.number("offset", segData_ + s.position);
            d.end();
        }
        d.end();
    }
    if (clustersWalked_) d.number("clusters", clusters_);
    if (hasCues_) {
        d.beginObject("cues");
        d.number("offset", cuesAt_);
        d.number("size", cuesSize_);
        d.number("cuePoints", cuePoints_);
        d.end();
    }
    if (!editions_.empty()) {
        d.beginArray("editions");
        for (auto& e : editions_) {
            d.objectAt(e.at, e.size);
            if (e.hasUid) d.number("uid", e.uid);
            if (e.hasHidden) d.boolean("hidden", e.hidden);
            if (e.hasDefault) d.boolean("default", e.isDefault);
            if (e.hasOrdered) d.boolean("ordered", e.ordered);
            d.number("chapters", e.atoms);
            d.end();
        }
        d.end();
    }
    if (!attachments_.empty()) {
        d.beginArray("attachments");
        for (auto& a : attachments_) {
            d.objectAt(a.at, a.size);
            if (!a.name.empty()) d.string("name", a.name);
            if (!a.mime.empty()) d.string("mime", a.mime);
            if (!a.description.empty()) d.string("description", a.description);
            if (a.hasUid) d.number("uid", a.uid);
            if (a.hasData) {
                d.number("dataOffset", a.dataAt);
                d.number("dataSize", a.dataSize);
            }
            d.end();
        }
        d.end();
    }
    // The duration: Duration × TimestampScale ns, exactly (a double is m × 2^e)
    if (hasDuration_ && scale_) {
        uint64_t num, den;
        if (exactRatio(duration_, scale_, 1000000000, num, den))
            c_.duration(num, den, "info");
        else
            c_.say("durationRange", 0,
                   "Info's Duration times its TimestampScale isn't a number of 64 bits over 64 "
                   "bits: no duration");
    }
}

} // namespace

std::string ebmlDocType(const Rope& r) {
    Bytes in(r);
    uint64_t limit = std::min<uint64_t>(in.size(), 4096);
    El h;
    if (!readEl(in, 0, limit, h) || h.id != kEbml || h.cut || h.unknown) return "";
    uint64_t at = h.data();
    while (at < h.end()) {
        El e;
        if (!readEl(in, at, h.end(), e) || e.cut || e.unknown) return "";
        if (e.id == kDocType) return textOf(in, e);
        at = e.end();
    }
    return "";
}

void parseMatroska(Ctx& c) {
    Mkv m(c);
    m.run();
}

} // namespace bineye::media
