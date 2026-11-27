// Parse media's moov reader, M4A and the movies (tasks 157 and 158): mp4.h says the rules.
// ISO/IEC 14496-12 (2022) for the boxes; 14496-1's descriptors (ES_Descriptor,
// DecoderConfigDescriptor, DecoderSpecificInfo) as 14496-14 puts them in esds, and 14496-3's
// AudioSpecificConfig, from their public summaries (the standards aren't free: SOURCES.md says
// which); Apple's ALAC (its open-source release's ALACMagicCookieDescription), "Encapsulation of
// Opus in ISO-BMFF" (dOps), "Encapsulation of FLAC in ISO-BMFF" (dfLa); Apple's QuickTime File
// Format Specification for the sample descriptions (video, sound v1 and v2, timecode), meta's keys
// and well-known data types, and the user data's ©-items; 3GPP TS 26.244 for its user data
// boxes; the codec configuration records: AVCDecoderConfigurationRecord and
// HEVCDecoderConfigurationRecord (14496-15, not free: their public descriptions), AV1's
// "AV1 Codec ISO Media File Format Binding" (av1C), VP9's "VP Codec ISO Media File Format
// Binding" (vpcC). iTunes' own items (aART, trkn, disk, gnre, covr, ----) and Nero's chpl aren't in
// a public specification: ENGINE.md says how they're read.
#include "media/mp4.h"

#include <algorithm>

namespace bineye::media {

namespace mp4 {

namespace {

using isobmff::Box;
using isobmff::Read;

template <class F>
void children(Ctx& c, uint64_t from, uint64_t to, F f) {
    uint64_t at = from;
    while (at + 8 <= to) {
        Box b;
        if (isobmff::readBox(c.in, at, to, b) != Read::Ok) return;
        f(b);
        if (!b.size) return;
        at = b.end();
    }
}

// An ilst item's key as text: © (0xA9 in Mac Roman and ISO 8859-1) and printable ASCII, else hex
std::string itemKey(const uint8_t* t) {
    std::string s;
    for (int i = 0; i < 4; ++i) {
        if (t[i] == 0xA9)
            s += "\xC2\xA9";
        else if (t[i] >= 0x20 && t[i] < 0x7F)
            s += static_cast<char>(t[i]);
        else
            return "0x" + hex(t, 4);
    }
    return s;
}

// ISO 639-2/T's three letters packed 5 bits each (a is 1); "" when they aren't all a to z (a
// QuickTime writer's 0, say), and the number is given instead
std::string language(uint16_t v) {
    std::string s;
    for (int k = 2; k >= 0; --k) {
        int c = (v >> (5 * k)) & 31;
        if (c < 1 || c > 26) return "";
        s += static_cast<char>(c + 0x60);
    }
    return s;
}

// 14496-1's expandable size: up to 4 bytes of 7 bits
bool descriptor(Bytes& in, uint64_t& at, uint64_t end, uint8_t& tag, uint64_t& len) {
    uint8_t b;
    if (at >= end || !in.read(at++, 1, &b)) return false;
    tag = b;
    len = 0;
    for (int k = 0; k < 4; ++k) {
        if (at >= end || !in.read(at++, 1, &b)) return false;
        len = (len << 7) | (b & 0x7F);
        if (!(b & 0x80)) return len <= end - at;
    }
    return false;
}

const char* objectTypeName(uint32_t t) {
    switch (t) {
    case 0x20:
        return "MPEG-4 Visual";
    case 0x21:
        return "H.264/AVC";
    case 0x23:
        return "H.265/HEVC";
    case 0x40:
        return "MPEG-4 Audio";
    case 0x60:
    case 0x61:
    case 0x62:
    case 0x63:
    case 0x64:
    case 0x65:
        return "MPEG-2 Visual (13818-2)";
    case 0x66:
        return "MPEG-2 AAC Main";
    case 0x67:
        return "MPEG-2 AAC LC";
    case 0x68:
        return "MPEG-2 AAC SSR";
    case 0x69:
        return "MPEG-2 Audio (13818-3)";
    case 0x6A:
        return "MPEG-1 Visual (11172-2)";
    case 0x6B:
        return "MPEG-1 Audio (11172-3)";
    case 0x6C:
        return "JPEG";
    }
    return nullptr;
}

const char* audioObjectTypeName(uint32_t t) {
    switch (t) {
    case 1:
        return "AAC Main";
    case 2:
        return "AAC LC";
    case 3:
        return "AAC SSR";
    case 4:
        return "AAC LTP";
    case 5:
        return "HE-AAC (SBR)";
    case 6:
        return "AAC Scalable";
    case 29:
        return "HE-AAC v2 (PS)";
    case 32:
        return "Layer-1";
    case 33:
        return "Layer-2";
    case 34:
        return "Layer-3";
    case 42:
        return "USAC";
    }
    return nullptr;
}

// H.264's profile_idc (Annex A), the ones a file names
const char* avcProfileName(uint32_t p) {
    switch (p) {
    case 44:
        return "CAVLC 4:4:4 Intra";
    case 66:
        return "Baseline";
    case 77:
        return "Main";
    case 88:
        return "Extended";
    case 100:
        return "High";
    case 110:
        return "High 10";
    case 122:
        return "High 4:2:2";
    case 244:
        return "High 4:4:4 Predictive";
    }
    return nullptr;
}

// H.265's general_profile_idc (Annex A)
const char* hevcProfileName(uint32_t p) {
    switch (p) {
    case 1:
        return "Main";
    case 2:
        return "Main 10";
    case 3:
        return "Main Still Picture";
    case 4:
        return "Format range extensions";
    case 5:
        return "High throughput";
    case 9:
        return "Screen content coding extensions";
    }
    return nullptr;
}

const char* chromaName(uint32_t c) {
    static const char* const n[] = {"4:0:0", "4:2:0", "4:2:2", "4:4:4"};
    return c < 4 ? n[c] : nullptr;
}

struct Esds {
    bool ok = false;
    uint32_t objectType = 0, streamType = 0, bufferSize = 0, maxBitrate = 0, avgBitrate = 0;
    bool hasAsc = false;
    uint32_t aot = 0, freqIndex = 0, freq = 0, channelConfig = 0;
};

struct Edit {
    uint64_t duration = 0;
    int64_t mediaTime = 0;
    int32_t rate = 0; // 16.16
};

struct Track {
    uint64_t at = 0, size = 0;
    uint64_t id = 0;
    bool hasTkhd = false;
    uint64_t tkDuration = 0;
    uint32_t tkFlags = 0;
    int32_t matrix[9] = {};
    uint32_t tkWidth = 0, tkHeight = 0; // 16.16
    std::string handler, handlerName;
    bool hasMdhd = false;
    uint64_t timescale = 0, duration = 0;
    std::string lang;
    uint16_t langCode = 0;
    std::string entry; // the first sample entry's FourCC
    uint64_t entries = 0;
    uint64_t channels = 0, sampleSize = 0, rate = 0; // the audio sample entry's
    bool audioEntry = false;
    uint16_t soundVersion = 0;
    bool v2 = false;
    double v2Rate = 0;
    uint32_t v2Channels = 0, v2Bits = 0;
    Esds esds;
    bool alac = false;
    uint32_t alacFrame = 0, alacAvg = 0, alacMax = 0, alacRate = 0;
    uint8_t alacBits = 0, alacChannels = 0;
    bool dops = false;
    uint32_t dopsRate = 0, dopsPreSkip = 0, dopsFamily = 0, dopsChannels = 0, dopsVersion = 0;
    int32_t dopsGain = 0;
    bool dfla = false;
    FlacInfo flac;
    bool btrt = false;
    uint32_t btrtBuffer = 0, btrtMax = 0, btrtAvg = 0;
    // ---- task 158: video ----
    bool visual = false;
    uint64_t width = 0, height = 0, depth = 0;
    std::string compressor; // its compressor name, when it's text
    bool avcc = false;
    uint32_t avcVersion = 0, avcProfile = 0, avcCompat = 0, avcLevel = 0, avcNal = 0;
    uint32_t avcSps = 0, avcPps = 0;
    bool hvcc = false;
    uint32_t hvVersion = 0, hvSpace = 0, hvTier = 0, hvProfile = 0, hvLevel = 0, hvChroma = 0;
    uint32_t hvLuma = 0, hvChromaBits = 0, hvAvgRate = 0, hvConstRate = 0, hvLayers = 0;
    uint32_t hvNal = 0, hvCompat = 0;
    std::string hvConstraints;
    std::vector<std::pair<uint32_t, uint32_t>> hvArrays; // NAL unit type, count
    bool av1c = false;
    uint32_t avProfile = 0, avLevel = 0, avTier = 0, avBits = 0, avMono = 0, avSubX = 0, avSubY = 0,
             avPos = 0;
    bool vpcc = false;
    uint32_t vpProfile = 0, vpLevel = 0, vpBits = 0, vpChroma = 0, vpRange = 0, vpPrim = 0,
             vpTrc = 0, vpMat = 0;
    bool pasp = false;
    uint32_t paspH = 0, paspV = 0;
    bool colr = false;
    std::string colrType;
    uint32_t prim = 0, trc = 0, mat = 0;
    bool colrRange = false, fullRange = false;
    uint64_t iccAt = 0, iccSize = 0;
    bool clap = false;
    int32_t clapv[8] = {};
    bool stts = false;
    uint64_t sttsEntries = 0, sttsCount = 0, sttsDelta = 0;
    bool edts = false, elstOk = false;
    uint64_t editCount = 0, editSum = 0;
    std::vector<Edit> edits;
    bool tmcd = false;
    uint32_t tcFlags = 0, tcScale = 0, tcDuration = 0, tcFrames = 0;
};

// The data boxes' value types (QTFF's "well-known types")
const char* const kItunesCommon[][2] = {{"\xC2\xA9nam", "title"},
                                        {"\xC2\xA9"
                                         "ART",
                                         "artist"},
                                        {"\xC2\xA9"
                                         "alb",
                                         "album"},
                                        {"aART", "albumArtist"},
                                        {"\xC2\xA9"
                                         "day",
                                         "date"},
                                        {"\xC2\xA9gen", "genre"},
                                        {"\xC2\xA9"
                                         "cmt",
                                         "comment"},
                                        {"\xC2\xA9wrt", "composer"},
                                        {"\xC2\xA9lyr", "lyrics"},
                                        {"\xC2\xA9too", "encoder"},
                                        {"cprt", "copyright"}};
// QuickTime metadata's keys (QTFF, "QuickTime Metadata Keys") with a common name
const char* const kQtCommon[][2] = {{"com.apple.quicktime.title", "title"},
                                    {"com.apple.quicktime.artist", "artist"},
                                    {"com.apple.quicktime.album", "album"},
                                    {"com.apple.quicktime.creationdate", "date"},
                                    {"com.apple.quicktime.genre", "genre"},
                                    {"com.apple.quicktime.comment", "comment"},
                                    {"com.apple.quicktime.composer", "composer"},
                                    {"com.apple.quicktime.copyright", "copyright"},
                                    {"com.apple.quicktime.description", "description"},
                                    {"com.apple.quicktime.make", "make"},
                                    {"com.apple.quicktime.model", "model"},
                                    {"com.apple.quicktime.software", "software"}};
// The user data's ©-items (QTFF, "User Data Text Atoms") with a common name
const char* const kUdtaCommon[][2] = {{"\xC2\xA9nam", "title"},
                                      {"\xC2\xA9"
                                       "ART",
                                       "artist"},
                                      {"\xC2\xA9"
                                       "alb",
                                       "album"},
                                      {"\xC2\xA9"
                                       "day",
                                       "date"},
                                      {"\xC2\xA9"
                                       "cmt",
                                       "comment"},
                                      {"\xC2\xA9too", "encoder"},
                                      {"\xC2\xA9wrt", "composer"},
                                      {"\xC2\xA9"
                                       "cpy",
                                       "copyright"},
                                      {"\xC2\xA9mak", "make"},
                                      {"\xC2\xA9mod", "model"},
                                      {"\xC2\xA9swr", "software"},
                                      {"\xC2\xA9"
                                       "des",
                                       "description"},
                                      {"\xC2\xA9gen", "genre"}};

template <size_t N>
const char* commonOf(const char* const (&m)[N][2], const std::string& key) {
    for (auto& x : m)
        if (key == x[0]) return x[1];
    return nullptr;
}

class Moov {
public:
    explicit Moov(Ctx& c) : c_(c) {}
    Movie run(const Box& moov);

private:
    void trak(const Box& b);
    void stsd(const Box& b, Track& t);
    void visual(const Box& e, Track& t);
    void esds(const Box& b, Esds& e);
    void elst(const Box& b, Track& t);
    void meta(const Box& b);
    void ilst(const Box& b);
    void qtMeta(const Box& meta, uint64_t from);
    void udta(const Box& b);
    void udtaText(const Box& u, const std::string& key);
    void gpp(const Box& u, const std::string& key);
    void chpl(const Box& b);
    // A box's data boxes ('data') into the open item's "data" array: their type and value
    void dataBoxes(record::TreeBuilder& items, const Box& it, const std::string& key,
                   const std::string& src, bool itunes);
    void writeTrack(const Track& t);
    void writeVideo(record::TreeBuilder& s, const Track& t);

    Ctx& c_;
    Movie m_;
    std::vector<Track> tracks_;
    bool hasMvhd_ = false;
    uint64_t mvScale_ = 0, mvDuration_ = 0;
    bool mvUnknown_ = false;
    bool mehd_ = false;
    uint64_t fragmentDuration_ = 0;
};

void Moov::esds(const Box& b, Esds& e) {
    Bytes& in = c_.in;
    uint64_t at = b.data() + 4, end = b.end();
    uint8_t tag;
    uint64_t len;
    auto bad = [&]() {
        c_.say("esds", b.offset,
               "The esds box at {} has a descriptor whose length runs past it: it isn't read",
               {b.offset});
    };
    if (!descriptor(in, at, end, tag, len) || tag != 3) return bad();
    uint64_t esEnd = at + len;
    uint8_t h[3];
    if (len < 3 || !in.read(at, 3, h)) return bad();
    at += 3;
    if (h[2] & 0x80) at += 2;
    if (h[2] & 0x40) {
        uint8_t n;
        if (!in.read(at, 1, &n)) return bad();
        at += 1 + n;
    }
    if (h[2] & 0x20) at += 2;
    if (at > esEnd) return bad();
    while (at < esEnd) {
        if (!descriptor(in, at, esEnd, tag, len)) return bad();
        if (tag == 4) {
            uint8_t d[13];
            if (len < 13 || !in.read(at, 13, d)) return bad();
            e.ok = true;
            e.objectType = d[0];
            e.streamType = d[1] >> 2;
            e.bufferSize = (uint32_t{d[2]} << 16) | (uint32_t{d[3]} << 8) | d[4];
            e.maxBitrate = be32(d + 5);
            e.avgBitrate = be32(d + 9);
            uint64_t p = at + 13, dend = at + len;
            uint8_t t2;
            uint64_t l2;
            // An audio stream's DecoderSpecificInfo is its AudioSpecificConfig; a visual one's
            // (MPEG-4 Visual's VOL header) isn't read
            while (e.streamType == 5 && p < dend && descriptor(in, p, dend, t2, l2)) {
                if (t2 == 5 && l2 >= 2) {
                    uint8_t a[5] = {};
                    in.read(p, static_cast<size_t>(std::min<uint64_t>(l2, 5)), a);
                    // AudioSpecificConfig: its bits from the first byte's top
                    uint64_t bits = (uint64_t{a[0]} << 32) | (uint64_t{a[1]} << 24) |
                                    (uint64_t{a[2]} << 16) | (uint64_t{a[3]} << 8) | a[4];
                    int pos = 40;
                    auto take = [&](int n) {
                        pos -= n;
                        return static_cast<uint32_t>((bits >> pos) & ((uint64_t{1} << n) - 1));
                    };
                    e.aot = take(5);
                    if (e.aot == 31) e.aot = 32 + take(6);
                    e.freqIndex = take(4);
                    if (e.freqIndex == 15) {
                        if (l2 < 5 && pos - 24 - 4 < 0) break;
                        e.freq = take(24);
                    } else {
                        static const uint32_t f[] = {96000, 88200, 64000, 48000, 44100,
                                                     32000, 24000, 22050, 16000, 12000,
                                                     11025, 8000,  7350};
                        e.freq = e.freqIndex < 13 ? f[e.freqIndex] : 0;
                    }
                    e.channelConfig = take(4);
                    e.hasAsc = true;
                }
                p += l2;
            }
        }
        at += len;
    }
}

// A VisualSampleEntry (14496-12, 12.1.3; QTFF's video sample description: the same bytes) and
// its boxes
void Moov::visual(const Box& e, Track& t) {
    Bytes& in = c_.in;
    uint8_t v[78];
    if (e.dataSize() < 78 || !in.read(e.data(), 78, v)) return;
    t.visual = true;
    t.width = be16(v + 24);
    t.height = be16(v + 26);
    t.depth = be16(v + 74);
    // compressorname: a count, then up to 31 bytes
    size_t n = std::min<size_t>(v[42], 31);
    std::string name(reinterpret_cast<const char*>(v + 43), n);
    name = trimEnd(name, false);
    if (!name.empty() && record::validUtf8(name)) t.compressor = name;
    children(c_, e.data() + 78, e.end(), [&](const Box& k) {
        uint64_t ks = k.dataSize();
        if (k.is("avcC") && ks >= 7) {
            uint8_t a[6];
            in.read(k.data(), 6, a);
            t.avcc = true;
            t.avcVersion = a[0];
            t.avcProfile = a[1];
            t.avcCompat = a[2];
            t.avcLevel = a[3];
            t.avcNal = (a[4] & 3) + 1u;
            t.avcSps = a[5] & 0x1F;
            // The parameter sets: each a 16-bit length, then the NAL unit
            uint64_t p = k.data() + 6, end = k.end();
            bool ok = true;
            for (uint32_t i = 0; i < t.avcSps && ok; ++i) {
                uint8_t l[2];
                ok = p + 2 <= end && in.read(p, 2, l) && be16(l) <= end - p - 2;
                if (ok) p += 2 + be16(l);
            }
            uint8_t np;
            if (ok && p < end && in.read(p, 1, &np))
                t.avcPps = np;
            else
                c_.say("avcC", k.offset,
                       "The avcC box at {} ends inside its parameter sets: the PPS count isn't "
                       "known",
                       {k.offset});
        } else if (k.is("hvcC") && ks >= 23) {
            uint8_t h[23];
            in.read(k.data(), 23, h);
            t.hvcc = true;
            t.hvVersion = h[0];
            t.hvSpace = h[1] >> 6;
            t.hvTier = (h[1] >> 5) & 1;
            t.hvProfile = h[1] & 31;
            t.hvCompat = be32(h + 2);
            t.hvConstraints = hex(h + 6, 6);
            t.hvLevel = h[12];
            t.hvChroma = h[16] & 3;
            t.hvLuma = (h[17] & 7) + 8u;
            t.hvChromaBits = (h[18] & 7) + 8u;
            t.hvAvgRate = be16(h + 19);
            t.hvConstRate = h[21] >> 6;
            t.hvLayers = (h[21] >> 3) & 7;
            t.hvNal = (h[21] & 3) + 1u;
            uint64_t p = k.data() + 23, end = k.end();
            for (uint32_t a = 0; a < h[22]; ++a) {
                uint8_t ah[3];
                if (p + 3 > end || !in.read(p, 3, ah)) break;
                c_.count();
                uint32_t type = ah[0] & 0x3F, n2 = be16(ah + 1);
                t.hvArrays.push_back({type, n2});
                p += 3;
                bool ok = true;
                for (uint32_t i = 0; i < n2 && ok; ++i) {
                    uint8_t l[2];
                    ok = p + 2 <= end && in.read(p, 2, l) && be16(l) <= end - p - 2;
                    if (ok) p += 2 + be16(l);
                }
                if (!ok) {
                    c_.say("hvcC", k.offset,
                           "The hvcC box at {} ends inside its NAL unit arrays: the arrays after "
                           "the {} read aren't known",
                           {k.offset, t.hvArrays.size()});
                    break;
                }
            }
        } else if (k.is("av1C") && ks >= 4) {
            uint8_t a[4];
            in.read(k.data(), 4, a);
            if ((a[0] & 0x80) == 0) return;
            t.av1c = true;
            t.avProfile = a[1] >> 5;
            t.avLevel = a[1] & 31;
            t.avTier = a[2] >> 7;
            bool high = (a[2] >> 6) & 1, twelve = (a[2] >> 5) & 1;
            t.avBits = high ? (twelve && t.avProfile == 2 ? 12 : 10) : 8;
            t.avMono = (a[2] >> 4) & 1;
            t.avSubX = (a[2] >> 3) & 1;
            t.avSubY = (a[2] >> 2) & 1;
            t.avPos = a[2] & 3;
        } else if (k.is("vpcC") && ks >= 12) {
            uint8_t a[12];
            in.read(k.data(), 12, a);
            if (a[0] != 1) return; // version 1, the binding's
            t.vpcc = true;
            t.vpProfile = a[4];
            t.vpLevel = a[5];
            t.vpBits = a[6] >> 4;
            t.vpChroma = (a[6] >> 1) & 7;
            t.vpRange = a[6] & 1;
            t.vpPrim = a[7];
            t.vpTrc = a[8];
            t.vpMat = a[9];
        } else if (k.is("esds")) {
            esds(k, t.esds);
        } else if (k.is("pasp") && ks >= 8) {
            uint8_t a[8];
            in.read(k.data(), 8, a);
            t.pasp = true;
            t.paspH = be32(a);
            t.paspV = be32(a + 4);
        } else if (k.is("colr") && ks >= 4 && !t.colr) {
            uint8_t a[11] = {};
            in.read(k.data(), static_cast<size_t>(std::min<uint64_t>(ks, 11)), a);
            t.colr = true;
            t.colrType = fourcc(a);
            if ((k.dataSize() >= 10 && t.colrType == "nclc") ||
                (ks >= 11 && t.colrType == "nclx")) {
                t.prim = be16(a + 4);
                t.trc = be16(a + 6);
                t.mat = be16(a + 8);
                if (t.colrType == "nclx") {
                    t.colrRange = true;
                    t.fullRange = a[10] >> 7;
                }
            } else if (t.colrType == "prof" || t.colrType == "rICC") {
                t.iccAt = k.data() + 4;
                t.iccSize = ks - 4;
            }
        } else if (k.is("clap") && ks >= 32) {
            uint8_t a[32];
            in.read(k.data(), 32, a);
            t.clap = true;
            for (int i = 0; i < 8; ++i) t.clapv[i] = static_cast<int32_t>(be32(a + 4 * i));
        } else if (k.is("btrt") && ks >= 12) {
            uint8_t f[12];
            in.read(k.data(), 12, f);
            t.btrt = true;
            t.btrtBuffer = be32(f);
            t.btrtMax = be32(f + 4);
            t.btrtAvg = be32(f + 8);
        }
    });
}

void Moov::stsd(const Box& b, Track& t) {
    Bytes& in = c_.in;
    uint8_t n[8];
    if (b.dataSize() < 8 || !in.read(b.data(), 8, n)) return;
    t.entries = be32(n + 4);
    bool first = true;
    children(c_, b.data() + 8, b.end(), [&](const Box& e) {
        if (!first) return;
        first = false;
        t.entry = e.name;
        if (t.handler == "vide") return visual(e, t);
        if (t.handler == "tmcd") {
            // QTFF's timecode sample description: reserved, flags, timescale, frame duration,
            // number of frames
            uint8_t a[25];
            if (e.dataSize() >= 25 && in.read(e.data(), 25, a)) {
                t.tmcd = true;
                t.tcFlags = be32(a + 12);
                t.tcScale = be32(a + 16);
                t.tcDuration = be32(a + 20);
                t.tcFrames = a[24];
            }
            return;
        }
        if (t.handler != "soun") return;
        uint8_t a[28];
        if (e.dataSize() < 28 || !in.read(e.data(), 28, a)) return;
        t.audioEntry = true;
        uint16_t version = be16(a + 8);
        t.soundVersion = version;
        t.channels = be16(a + 16);
        t.sampleSize = be16(a + 18);
        t.rate = be32(a + 24) >> 16;
        if (version == 2) {
            // QTFF's sound description v2: the rate a 64-bit float, the channels 32 bits
            uint8_t v[36];
            if (e.dataSize() >= 64 && in.read(e.data() + 28, 36, v)) {
                t.v2 = true;
                uint64_t bits = be64(v + 4);
                std::memcpy(&t.v2Rate, &bits, 8);
                t.v2Channels = be32(v + 12);
                t.v2Bits = be32(v + 20);
            }
        }
        uint64_t kids = e.data() + 28 + (version == 1 ? 16 : version == 2 ? 36 : 0);
        children(c_, kids, e.end(), [&](const Box& k) {
            // QuickTime's v1 and v2 put a 'wave' box of the codec's boxes in between
            auto one = [&](const Box& k2) {
                if (k2.is("esds")) {
                    esds(k2, t.esds);
                } else if (k2.is("alac")) {
                    uint8_t f[28];
                    if (k2.dataSize() >= 28 && in.read(k2.data(), 28, f)) {
                        t.alac = true;
                        t.alacFrame = be32(f + 4);
                        t.alacBits = f[9];
                        t.alacChannels = f[13];
                        t.alacMax = be32(f + 16);
                        t.alacAvg = be32(f + 20);
                        t.alacRate = be32(f + 24);
                    }
                } else if (k2.is("dOps")) {
                    uint8_t f[11];
                    if (k2.dataSize() >= 11 && in.read(k2.data(), 11, f)) {
                        t.dops = true;
                        t.dopsVersion = f[0];
                        t.dopsChannels = f[1];
                        t.dopsPreSkip = be16(f + 2);
                        t.dopsRate = be32(f + 4);
                        t.dopsGain = static_cast<int16_t>(be16(f + 8));
                        t.dopsFamily = f[10];
                    }
                } else if (k2.is("dfLa")) {
                    // A full box, then FLAC's metadata blocks: STREAMINFO first
                    uint8_t f[42];
                    if (k2.dataSize() >= 42 && in.read(k2.data(), 42, f) && (f[4] & 0x7F) == 0) {
                        t.dfla = true;
                        t.flac = flacStreamInfo(f + 8);
                    }
                } else if (k2.is("btrt")) {
                    uint8_t f[12];
                    if (k2.dataSize() >= 12 && in.read(k2.data(), 12, f)) {
                        t.btrt = true;
                        t.btrtBuffer = be32(f);
                        t.btrtMax = be32(f + 4);
                        t.btrtAvg = be32(f + 8);
                    }
                }
            };
            if (k.is("wave"))
                children(c_, k.data(), k.end(), one);
            else
                one(k);
        });
    });
}

void Moov::elst(const Box& b, Track& t) {
    Bytes& in = c_.in;
    uint8_t v = 0;
    uint32_t fl = 0;
    uint8_t n[4];
    if (!isobmff::fullBox(in, b, v, fl) || b.dataSize() < 8 || !in.read(b.data() + 4, 4, n)) return;
    uint64_t count = be32(n);
    uint64_t each = v == 1 ? 20 : 12;
    t.editCount = count;
    uint64_t p = b.data() + 8;
    if (count > (b.end() - p) / each) {
        c_.say("elst", b.offset,
               "The elst box at {} states {,} edits, more than it holds: the edits aren't read",
               {b.offset, count});
        return;
    }
    uint64_t sum = 0;
    bool over = false;
    for (uint64_t k = 0; k < count; ++k, p += each) {
        c_.count();
        uint8_t e[20];
        in.read(p, static_cast<size_t>(each), e);
        Edit ed;
        ed.duration = v == 1 ? be64(e) : be32(e);
        ed.mediaTime = v == 1 ? static_cast<int64_t>(be64(e + 8))
                              : static_cast<int64_t>(static_cast<int32_t>(be32(e + 4)));
        ed.rate = static_cast<int32_t>(be32(e + (v == 1 ? 16 : 8)));
        if (sum > UINT64_MAX - ed.duration) over = true;
        sum += ed.duration;
        if (t.edits.size() < kMaxValues) t.edits.push_back(ed);
    }
    if (over) {
        c_.say("elst", b.offset,
               "The elst box at {}'s segment durations sum past 64 bits: no played duration",
               {b.offset});
        return;
    }
    t.elstOk = true;
    t.editSum = sum;
}

void Moov::trak(const Box& tb) {
    Bytes& in = c_.in;
    Track t;
    t.at = tb.offset;
    t.size = tb.size;
    children(c_, tb.data(), tb.end(), [&](const Box& b) {
        uint8_t v = 0;
        uint32_t fl = 0;
        if (b.is("tkhd") && isobmff::fullBox(in, b, v, fl)) {
            uint8_t d[44];
            size_t n = v == 1 ? 92 : 80;
            size_t rest = v == 1 ? 32 : 20;
            if (b.dataSize() >= 4 + rest && in.read(b.data() + 4, rest, d)) {
                t.hasTkhd = true;
                t.tkFlags = fl;
                t.id = v == 1 ? be32(d + 16) : be32(d + 8);
                t.tkDuration = v == 1 ? be64(d + 24) : be32(d + 16);
                // reserved, layer, alternate group, volume, reserved, the matrix, width, height
                if (b.dataSize() >= 4 + n && in.read(b.data() + 4 + rest + 16, 44, d)) {
                    for (int i = 0; i < 9; ++i) t.matrix[i] = static_cast<int32_t>(be32(d + 4 * i));
                    t.tkWidth = be32(d + 36);
                    t.tkHeight = be32(d + 40);
                }
            }
        } else if (b.is("edts")) {
            t.edts = true;
            children(c_, b.data(), b.end(), [&](const Box& e) {
                if (e.is("elst")) elst(e, t);
            });
        } else if (b.is("mdia")) {
            // hdlr first: the sample entries are read by the handler
            children(c_, b.data(), b.end(), [&](const Box& m) {
                if (m.is("hdlr") && m.dataSize() >= 24) {
                    uint8_t h[24];
                    in.read(m.data(), 24, h);
                    t.handler = fourcc(h + 8);
                    std::string name =
                        in.str(m.data() + 24,
                               static_cast<size_t>(std::min<uint64_t>(m.dataSize() - 24, 256)));
                    // QuickTime's (component type mhlr or dhlr) is a Pascal string
                    if ((std::memcmp(h + 4, "mhlr", 4) == 0 ||
                         std::memcmp(h + 4, "dhlr", 4) == 0) &&
                        !name.empty() && static_cast<uint8_t>(name[0]) < name.size())
                        name = name.substr(1, static_cast<uint8_t>(name[0]));
                    name = trimEnd(name, false);
                    if (record::validUtf8(name)) t.handlerName = name;
                }
            });
            children(c_, b.data(), b.end(), [&](const Box& m) {
                if (m.is("mdhd") && isobmff::fullBox(in, m, v, fl)) {
                    uint8_t d[30];
                    size_t n = v == 1 ? 30 : 18;
                    if (m.dataSize() >= 4 + n && in.read(m.data() + 4, n, d)) {
                        t.hasMdhd = true;
                        t.timescale = v == 1 ? be32(d + 16) : be32(d + 8);
                        t.duration = v == 1 ? be64(d + 20) : be32(d + 12);
                        t.langCode = be16(d + (v == 1 ? 28 : 16));
                        t.lang = language(t.langCode);
                    }
                } else if (m.is("minf")) {
                    children(c_, m.data(), m.end(), [&](const Box& s) {
                        if (!s.is("stbl")) return;
                        children(c_, s.data(), s.end(), [&](const Box& x) {
                            if (x.is("stsd")) {
                                stsd(x, t);
                            } else if (x.is("stts")) {
                                // Its count and first entry only: one entry is a constant delta
                                uint8_t d2[12];
                                if (x.dataSize() >= 8 && in.read(x.data() + 4, 4, d2)) {
                                    t.stts = true;
                                    t.sttsEntries = be32(d2);
                                    if (t.sttsEntries == 1 && x.dataSize() >= 16 &&
                                        in.read(x.data() + 8, 8, d2 + 4)) {
                                        t.sttsCount = be32(d2 + 4);
                                        t.sttsDelta = be32(d2 + 8);
                                    }
                                }
                            }
                        });
                    });
                }
            });
        }
    });
    if (t.handler != "soun") m_.audioOnly = false;
    if (t.handler == "vide") m_.video = true;
    tracks_.push_back(std::move(t));
}

// The matrix's rotation in degrees, when it's exactly one (a, b, c, d of 0 and ±1, u, v of 0, w
// of 1): -1 otherwise. QTFF's display: x' = a x + c y + tx, y' = b x + d y + ty
int rotationOf(const int32_t* m) {
    const int32_t one = 0x10000;
    if (m[2] != 0 || m[5] != 0 || m[8] != 0x40000000) return -1;
    if (m[0] == one && m[1] == 0 && m[3] == 0 && m[4] == one) return 0;
    if (m[0] == 0 && m[1] == one && m[3] == -one && m[4] == 0) return 90;
    if (m[0] == -one && m[1] == 0 && m[3] == 0 && m[4] == -one) return 180;
    if (m[0] == 0 && m[1] == -one && m[3] == one && m[4] == 0) return 270;
    return -1;
}

bool identity(const int32_t* m) {
    return rotationOf(m) == 0 && m[6] == 0 && m[7] == 0;
}

std::string hex2(uint32_t v) {
    static const char* d = "0123456789ABCDEF";
    return std::string{d[(v >> 4) & 15], d[v & 15]};
}

std::string dec2(uint32_t v) {
    return std::string{static_cast<char>('0' + (v / 10) % 10), static_cast<char>('0' + v % 10)};
}

void Moov::writeVideo(record::TreeBuilder& s, const Track& t) {
    // RFC 6381's codecs parameter, from the configuration record's stated bytes
    if (t.avcc && (t.entry == "avc1" || t.entry == "avc3"))
        s.string("codecs",
                 t.entry + "." + hex2(t.avcProfile) + hex2(t.avcCompat) + hex2(t.avcLevel));
    else if (t.av1c && t.entry == "av01")
        s.string("codecs", "av01." + std::to_string(t.avProfile) + "." + dec2(t.avLevel) +
                               (t.avTier ? "H" : "M") + "." + dec2(t.avBits));
    else if (t.vpcc && t.entry == "vp09")
        s.string("codecs",
                 "vp09." + dec2(t.vpProfile) + "." + dec2(t.vpLevel) + "." + dec2(t.vpBits));
    if (t.visual) {
        s.number("width", t.width);
        s.number("height", t.height);
    }
    if (t.hasTkhd) {
        rateMember(s, "displayWidth", t.tkWidth, 0x10000);
        rateMember(s, "displayHeight", t.tkHeight, 0x10000);
        int r = rotationOf(t.matrix);
        if (r >= 0) s.number("rotation", static_cast<uint64_t>(r));
        if (!identity(t.matrix)) {
            s.beginArray("matrix");
            for (int i = 0; i < 9; ++i) s.integer("", t.matrix[i]);
            s.end();
        }
    }
    if (t.stts && t.sttsEntries == 1 && t.sttsDelta && t.timescale) {
        uint64_t num = t.timescale, den = t.sttsDelta;
        reduce(num, den);
        rateMember(s, "frameRate", num, den);
        s.number("frameCount", t.sttsCount);
    }
}

void Moov::writeTrack(const Track& t) {
    auto& s = c_.streams();
    s.objectAt(t.at, t.size);
    const std::string& h = t.handler;
    s.string("kind", h == "soun"                                                ? "audio"
                     : h == "vide"                                              ? "video"
                     : h == "text" || h == "sbtl" || h == "subt" || h == "clcp" ? "text"
                     : h == "tmcd"                                              ? "timecode"
                     : h == "meta"                                              ? "metadata"
                                                                                : h);
    if (!t.entry.empty()) s.string("codec", t.entry);
    if (t.dfla) {
        flacStreamMembers(s, t.flac);
    } else {
        const char* nm = codecName(t.entry);
        std::string name = nm ? nm : "";
        if (t.entry == "mp4a" && t.esds.ok) {
            if (t.esds.objectType == 0x40 && t.esds.hasAsc && audioObjectTypeName(t.esds.aot))
                name = audioObjectTypeName(t.esds.aot);
            else if (t.esds.objectType == 0x69 || t.esds.objectType == 0x6B)
                name = "MP3";
            else if (t.esds.objectType >= 0x66 && t.esds.objectType <= 0x68)
                name = objectTypeName(t.esds.objectType);
        }
        if (!name.empty()) s.string("codecName", name);
        if (t.audioEntry) {
            uint64_t rate = t.alac && t.alacRate ? t.alacRate : t.rate;
            if (t.v2) {
                // v2's rate is a double as stored: a whole number, else its shortest digits
                double r = t.v2Rate;
                if (r > 0 && r < 1e15 && r == static_cast<double>(static_cast<uint64_t>(r)))
                    s.number("sampleRate", static_cast<uint64_t>(r));
                else if (!jsonDouble(r).empty())
                    s.numberText("sampleRate", jsonDouble(r), false);
                s.number("channels", t.v2Channels);
            } else {
                if (rate) s.number("sampleRate", rate);
                s.number("channels", t.alac && t.alacChannels ? t.alacChannels : t.channels);
            }
            if (t.alac)
                s.number("bitsPerSample", t.alacBits);
            else if (t.entry == "twos" || t.entry == "sowt" || t.entry == "ipcm" ||
                     t.entry == "lpcm" || t.entry == "in24" || t.entry == "in32" ||
                     t.entry == "fl32" || t.entry == "fl64" || t.entry == "raw ")
                s.number("bitsPerSample", t.v2 ? t.v2Bits : t.sampleSize);
        }
    }
    if (h == "vide") writeVideo(s, t);
    uint64_t br = t.esds.ok && t.esds.avgBitrate ? t.esds.avgBitrate
                  : t.alac && t.alacAvg          ? t.alacAvg
                  : t.btrt && t.btrtAvg          ? t.btrtAvg
                                                 : 0;
    if (br) s.number("bitrate", br);
    if (t.hasMdhd && !t.lang.empty())
        s.string("language", t.lang);
    else if (t.hasMdhd)
        s.number("languageCode", t.langCode);
    if (t.hasTkhd) s.number("trackId", t.id);
    if (!t.handlerName.empty()) s.string("handlerName", t.handlerName);
    if (t.hasMdhd && t.timescale) {
        rationalMember(s, "duration", t.duration, t.timescale);
        s.number("timescale", t.timescale);
    }
    if (t.hasTkhd) s.boolean("enabled", t.tkFlags & 1);
    if (t.elstOk) {
        // The edit list as stated: each segment's duration (the movie's timescale), its media
        // time (the track's; -1 an empty edit) and rate
        s.beginArray("edits");
        for (auto& e : t.edits) {
            s.beginObject("");
            s.number("segmentDuration", e.duration);
            s.integer("mediaTime", e.mediaTime);
            std::string r = exactDecimal(e.rate, 0x10000);
            s.numberText("mediaRate", r, r.find('.') == std::string::npos);
            s.end();
        }
        s.end();
        if (t.editCount > t.edits.size()) s.number("editsMore", t.editCount - t.edits.size());
        if (hasMvhd_ && mvScale_) rationalMember(s, "playedDuration", t.editSum, mvScale_);
    }
    if (t.entries > 1) s.number("sampleEntries", t.entries);
    if (t.visual) {
        if (!t.compressor.empty()) s.string("compressorName", t.compressor);
        s.number("depth", t.depth);
    }
    if (t.pasp) {
        s.beginObject("pixelAspectRatio");
        s.number("hSpacing", t.paspH);
        s.number("vSpacing", t.paspV);
        s.end();
    }
    if (t.colr) {
        s.beginObject("colour");
        s.string("type", t.colrType);
        if (t.colrType == "nclx" || t.colrType == "nclc") {
            s.number("colourPrimaries", t.prim);
            if (const char* n = primariesName(t.prim)) s.string("colourPrimariesName", n);
            s.number("transferCharacteristics", t.trc);
            if (const char* n = transferName(t.trc)) s.string("transferCharacteristicsName", n);
            s.number("matrixCoefficients", t.mat);
            if (const char* n = matrixName(t.mat)) s.string("matrixCoefficientsName", n);
            if (t.colrRange) s.boolean("fullRange", t.fullRange);
        } else if (t.iccSize) {
            s.number("iccOffset", t.iccAt);
            s.number("iccSize", t.iccSize);
        }
        s.end();
    }
    if (t.clap) {
        s.beginObject("cleanAperture");
        static const char* const names[] = {"width", "height", "horizOffset", "vertOffset"};
        for (int i = 0; i < 4; ++i) {
            if (t.clapv[2 * i + 1] <= 0) {
                s.null(names[i]);
                continue;
            }
            signedRationalMember(s, names[i], t.clapv[2 * i],
                                 static_cast<uint64_t>(t.clapv[2 * i + 1]));
        }
        s.end();
    }
    if (t.avcc) {
        s.beginObject("avcC");
        s.number("configurationVersion", t.avcVersion);
        s.number("profile", t.avcProfile);
        if (const char* n = avcProfileName(t.avcProfile)) s.string("profileName", n);
        s.string("profileCompatibility", hex2(t.avcCompat));
        s.number("level", t.avcLevel);
        s.number("nalLengthSize", t.avcNal);
        s.number("sequenceParameterSets", t.avcSps);
        s.number("pictureParameterSets", t.avcPps);
        s.end();
    }
    if (t.hvcc) {
        s.beginObject("hvcC");
        s.number("configurationVersion", t.hvVersion);
        s.number("profileSpace", t.hvSpace);
        s.string("tier", t.hvTier ? "High" : "Main");
        s.number("profile", t.hvProfile);
        if (const char* n = hevcProfileName(t.hvProfile)) s.string("profileName", n);
        s.string("profileCompatibility", hex2(t.hvCompat >> 24) + hex2(t.hvCompat >> 16) +
                                             hex2(t.hvCompat >> 8) + hex2(t.hvCompat));
        s.string("constraints", t.hvConstraints);
        s.number("level", t.hvLevel);
        s.number("chromaFormat", t.hvChroma);
        if (const char* n = chromaName(t.hvChroma)) s.string("chromaFormatName", n);
        s.number("bitDepthLuma", t.hvLuma);
        s.number("bitDepthChroma", t.hvChromaBits);
        s.number("avgFrameRate", t.hvAvgRate);
        s.number("constantFrameRate", t.hvConstRate);
        s.number("temporalLayers", t.hvLayers);
        s.number("nalLengthSize", t.hvNal);
        s.beginArray("arrays");
        for (auto& a : t.hvArrays) {
            s.beginObject("");
            s.number("nalUnitType", a.first);
            s.number("count", a.second);
            s.end();
        }
        s.end();
        s.end();
    }
    if (t.av1c) {
        s.beginObject("av1C");
        s.number("profile", t.avProfile);
        s.number("level", t.avLevel);
        s.number("tier", t.avTier);
        s.number("bitDepth", t.avBits);
        s.boolean("monochrome", t.avMono);
        s.number("chromaSubsamplingX", t.avSubX);
        s.number("chromaSubsamplingY", t.avSubY);
        s.number("chromaSamplePosition", t.avPos);
        s.end();
    }
    if (t.vpcc) {
        s.beginObject("vpcC");
        s.number("profile", t.vpProfile);
        s.number("level", t.vpLevel);
        s.number("bitDepth", t.vpBits);
        s.number("chromaSubsampling", t.vpChroma);
        s.boolean("fullRange", t.vpRange);
        s.number("colourPrimaries", t.vpPrim);
        s.number("transferCharacteristics", t.vpTrc);
        s.number("matrixCoefficients", t.vpMat);
        s.end();
    }
    if (t.esds.ok) {
        s.beginObject("esds");
        s.number("objectType", t.esds.objectType);
        if (const char* n = objectTypeName(t.esds.objectType)) s.string("objectTypeName", n);
        s.number("streamType", t.esds.streamType);
        s.number("bufferSize", t.esds.bufferSize);
        s.number("maxBitrate", t.esds.maxBitrate);
        s.number("avgBitrate", t.esds.avgBitrate);
        if (t.esds.hasAsc) {
            s.number("audioObjectType", t.esds.aot);
            if (const char* n = audioObjectTypeName(t.esds.aot)) s.string("audioObjectTypeName", n);
            s.number("samplingFrequencyIndex", t.esds.freqIndex);
            if (t.esds.freq) s.number("samplingFrequency", t.esds.freq);
            s.number("channelConfiguration", t.esds.channelConfig);
        }
        s.end();
    }
    if (t.alac) {
        s.beginObject("alac");
        s.number("frameLength", t.alacFrame);
        s.number("bitDepth", t.alacBits);
        s.number("channels", t.alacChannels);
        s.number("maxFrameBytes", t.alacMax);
        s.number("avgBitRate", t.alacAvg);
        s.number("sampleRate", t.alacRate);
        s.end();
    }
    if (t.dops) {
        s.beginObject("opus");
        s.number("version", t.dopsVersion);
        s.number("outputChannels", t.dopsChannels);
        s.number("preSkip", t.dopsPreSkip);
        s.number("inputSampleRate", t.dopsRate);
        s.integer("outputGain", t.dopsGain);
        s.number("mappingFamily", t.dopsFamily);
        s.end();
    }
    if (t.btrt) {
        s.beginObject("btrt");
        s.number("bufferSize", t.btrtBuffer);
        s.number("maxBitrate", t.btrtMax);
        s.number("avgBitrate", t.btrtAvg);
        s.end();
    }
    if (t.tmcd) {
        s.beginObject("timecode");
        s.number("flags", t.tcFlags);
        s.boolean("dropFrame", t.tcFlags & 1);
        s.number("timescale", t.tcScale);
        s.number("frameDuration", t.tcDuration);
        s.number("framesPerSecond", t.tcFrames);
        s.end();
    }
    s.end();
}

void Moov::meta(const Box& b) {
    Bytes& in = c_.in;
    // ISO's meta is a full box; QuickTime's isn't: a box's header after 4 bytes tells
    uint64_t from = b.data() + 4;
    uint8_t h[8];
    if (in.read(b.data(), 8, h) && be32(h) >= 8 && std::memcmp(h + 4, "hdlr", 4) == 0)
        from = b.data();
    // QuickTime's metadata (hdlr 'mdta') has keys, and its ilst items are their indexes
    bool keys = false;
    children(c_, from, b.end(), [&](const Box& k) { keys = keys || k.is("keys"); });
    if (keys) return qtMeta(b, from);
    children(c_, from, b.end(), [&](const Box& k) {
        if (k.is("ilst")) ilst(k);
    });
}

void Moov::dataBoxes(record::TreeBuilder& items, const Box& it, const std::string& key,
                     const std::string& src, bool itunes) {
    Bytes& in = c_.in;
    std::string mean, name;
    items.beginArray("data");
    bool firstText = true;
    children(c_, it.data(), it.end(), [&](const Box& d) {
        if (itunes && (d.is("mean") || d.is("name")) && d.dataSize() >= 4) {
            std::string v = in.str(
                d.data() + 4, static_cast<size_t>(std::min<uint64_t>(d.dataSize() - 4, kMaxText)));
            if (!record::validUtf8(v)) v.clear();
            (d.is("mean") ? mean : name) = v;
            return;
        }
        if (!d.is("data") || d.dataSize() < 8) return;
        c_.count();
        uint8_t th[8];
        in.read(d.data(), 8, th);
        uint32_t type = be32(th) & 0xFFFFFF;
        uint64_t va = d.data() + 8, vn = d.dataSize() - 8;
        items.objectAt(d.offset, d.size);
        items.number("type", type);
        if (be32(th + 4)) items.number("locale", be32(th + 4));
        const char* common = itunes ? commonOf(kItunesCommon, key) : commonOf(kQtCommon, key);
        if (type == 1 || type == 2 || type == 4 || type == 5) {
            std::string raw = in.str(va, static_cast<size_t>(std::min<uint64_t>(vn, kMaxComment)));
            std::string v;
            bool ok = type == 1 || type == 4 ? record::validUtf8(raw) : utf16(raw, true, v);
            if (type == 1 || type == 4) v = raw;
            if (ok) {
                items.string("value", v);
                if (common && firstText && !v.empty()) c_.tag(src, common, v);
                if (!itunes && key == "com.apple.quicktime.location.ISO6709" && firstText)
                    iso6709(c_, v, va, "quicktime:location.ISO6709");
                firstText = false;
            } else {
                items.null("value");
                items.string("valueHex", hex(raw.substr(0, static_cast<size_t>(kMaxHexBytes))));
                items.string("valueError", type == 1 || type == 4 ? "notUtf8" : "notUtf16");
            }
        } else if ((type == 21 || type == 22) &&
                   (vn == 1 || vn == 2 || vn == 3 || vn == 4 || vn == 8)) {
            uint8_t v[8];
            in.read(va, static_cast<size_t>(vn), v);
            uint64_t u = 0;
            for (uint64_t k = 0; k < vn; ++k) u = (u << 8) | v[k];
            if (type == 21 && vn < 8 && (v[0] & 0x80)) u -= uint64_t{1} << (8 * vn);
            if (type == 21)
                items.integer("value", static_cast<int64_t>(u));
            else
                items.number("value", u);
        } else if ((type == 23 && vn == 4) || (type == 24 && vn == 8)) {
            // Big-endian IEEE 754 floats, as stored
            uint8_t v[8];
            in.read(va, static_cast<size_t>(vn), v);
            double x;
            if (vn == 4) {
                uint32_t bits = be32(v);
                float f;
                std::memcpy(&f, &bits, 4);
                x = f;
            } else {
                uint64_t bits = be64(v);
                std::memcpy(&x, &bits, 8);
            }
            std::string j = jsonDouble(x);
            if (j.empty())
                items.null("value");
            else
                items.numberText("value", j, false);
        } else if ((type == 13 || type == 14 || type == 27 ||
                    (type == 0 && (key == "covr" || key == "com.apple.quicktime.artwork")))) {
            const char* mime = type == 13   ? "image/jpeg"
                               : type == 14 ? "image/png"
                               : type == 27 ? "image/bmp"
                                            : "";
            items.number("dataOffset", va);
            items.number("dataSize", vn);
            if (key == "covr") c_.audioPicture(va, vn, "itunes:covr", mime);
            if (key == "com.apple.quicktime.artwork")
                c_.audioPicture(va, vn, "quicktime:artwork", mime);
        } else {
            // Implicit (0) or another type: its bytes as hex, and iTunes' track and disc numbers
            // and genre as real files lay them out (no public specification)
            std::string raw = in.str(va, static_cast<size_t>(std::min<uint64_t>(vn, kMaxHexBytes)));
            items.string("valueHex", hex(raw));
            const auto* u = reinterpret_cast<const uint8_t*>(raw.data());
            if (itunes && (key == "trkn" || key == "disk") && type == 0 && vn >= 6) {
                items.number("number", be16(u + 2));
                items.number("total", be16(u + 4));
                const char* nm = key == "trkn" ? "track" : "disc";
                if (firstText) {
                    c_.tagNumber(src, nm, be16(u + 2));
                    c_.tagNumber(src, std::string(nm) + "Total", be16(u + 4));
                }
            } else if (itunes && key == "gnre" && type == 0 && vn == 2) {
                uint64_t g = be16(u);
                items.number("genre", g);
                // ID3v1's genre, plus one
                if (g >= 1)
                    if (const char* nm = genreName(g - 1)) {
                        items.string("genreName", nm);
                        if (firstText) c_.tag(src, "genre", nm);
                    }
            }
        }
        items.end();
    });
    items.end();
    if (!mean.empty()) items.string("mean", mean);
    if (!name.empty()) items.string("name", name);
}

void Moov::ilst(const Box& lb) {
    Bytes& in = c_.in;
    const std::string src = "itunes";
    auto& items = c_.tagMember(src, "items", true);
    uint64_t at = lb.data();
    while (at + 8 <= lb.end()) {
        Box it;
        Read r = isobmff::readBox(in, at, lb.end(), it);
        // The structure's walk says why (a "box" warning): the items after it aren't read
        if (r != Read::Ok) return;
        c_.count();
        std::string key = itemKey(it.type);
        items.objectAt(it.offset, it.size);
        items.string("key", key);
        items.number("offset", it.offset);
        items.number("size", it.size);
        dataBoxes(items, it, key, src, true);
        items.end();
        at = it.end();
    }
}

void Moov::qtMeta(const Box& mb, uint64_t from) {
    Bytes& in = c_.in;
    const std::string src = "quicktime";
    // keys: a full box, its count, then each key: its size, namespace and value
    std::vector<std::pair<std::string, std::string>> keys; // namespace, key
    children(c_, from, mb.end(), [&](const Box& k) {
        if (!k.is("keys") || !keys.empty() || k.dataSize() < 8) return;
        uint8_t n[4];
        in.read(k.data() + 4, 4, n);
        uint64_t count = be32(n), p = k.data() + 8;
        for (uint64_t i = 0; i < count; ++i) {
            uint8_t e[8];
            if (p + 8 > k.end() || !in.read(p, 8, e) || be32(e) < 8 || be32(e) > k.end() - p) {
                c_.say("keys", p,
                       "The keys box's key {} at {} runs past it: the keys after it "
                       "aren't known",
                       {i + 1, p});
                break;
            }
            c_.count();
            std::string v =
                in.str(p + 8, static_cast<size_t>(std::min<uint64_t>(be32(e) - 8, kMaxText)));
            if (!record::validUtf8(v)) v = "0x" + hex(v);
            keys.push_back({fourcc(e + 4), v});
            p += be32(e);
        }
    });
    children(c_, from, mb.end(), [&](const Box& lb) {
        if (!lb.is("ilst")) return;
        auto& items = c_.tagMember(src, "items", true);
        uint64_t at = lb.data();
        while (at + 8 <= lb.end()) {
            Box it;
            if (isobmff::readBox(in, at, lb.end(), it) != Read::Ok) return;
            c_.count();
            uint64_t index = be32(it.type);
            items.objectAt(it.offset, it.size);
            std::string key;
            if (index >= 1 && index <= keys.size()) {
                key = keys[index - 1].second;
                items.string("key", key);
                items.string("namespace", keys[index - 1].first);
            } else {
                items.null("key");
                c_.say("keyIndex", it.offset,
                       "The ilst item at {} names key {}, which the keys box doesn't have",
                       {it.offset, index});
            }
            items.number("index", index);
            items.number("offset", it.offset);
            items.number("size", it.size);
            dataBoxes(items, it, key, src, false);
            items.end();
            at = it.end();
        }
    });
}

// QTFF's user data text: a list of (16-bit size, 16-bit language, text)
void Moov::udtaText(const Box& u, const std::string& key) {
    Bytes& in = c_.in;
    auto& items = c_.tagMember("udta", "items", true);
    items.objectAt(u.offset, u.size);
    items.string("key", key);
    items.number("offset", u.offset);
    items.number("size", u.size);
    items.beginArray("values");
    uint64_t p = u.data();
    bool first = true;
    while (p + 4 <= u.end()) {
        uint8_t h[4];
        in.read(p, 4, h);
        uint64_t n = be16(h);
        if (n > u.end() - p - 4) {
            c_.say("udtaText", p, "The user data text {} at {} runs past its box", {key, p});
            break;
        }
        c_.count();
        std::string v = in.str(p + 4, static_cast<size_t>(std::min<uint64_t>(n, kMaxComment)));
        v = trimEnd(v, false);
        uint16_t lang = be16(h + 2);
        items.objectAt(p, 4 + n);
        // Below 0x400 a Macintosh language code; else ISO 639-2/T packed
        if (lang < 0x400)
            items.number("macLanguage", lang);
        else if (!language(lang & 0x7FFF).empty())
            items.string("language", language(lang & 0x7FFF));
        // A Mac language code's text is in that language's Mac encoding: the Text encoding chosen
        // reads it (task 159); else UTF-8 when it's valid
        bool mac = lang < 0x400 && c_.legacyOn();
        if (mac) v = c_.legacy(v, p + 4, "user data text " + key);
        if (mac || record::validUtf8(v)) {
            items.string("value", v);
            if (first) {
                if (const char* nm = commonOf(kUdtaCommon, key))
                    if (!v.empty()) c_.tag("udta", nm, v);
                if (key == "\xC2\xA9xyz") iso6709(c_, v, p + 4, "udta:\xC2\xA9xyz");
            }
        } else {
            items.null("value");
            items.string("valueHex", hex(v.substr(0, static_cast<size_t>(kMaxHexBytes))));
            items.string("valueError", "notUtf8");
        }
        items.end();
        first = false;
        p += 4 + n;
    }
    items.end();
    items.end();
}

// 3GPP TS 26.244's user data (8.1): full boxes of a language and a string, and loci's place
void Moov::gpp(const Box& u, const std::string& key) {
    Bytes& in = c_.in;
    const std::string src = "3gpp";
    auto& items = c_.tagMember(src, "items", true);
    uint64_t end = u.end(), p = u.data() + 4;
    items.objectAt(u.offset, u.size);
    items.string("key", key);
    items.number("offset", u.offset);
    items.number("size", u.size);
    // A string: UTF-8, or UTF-16 with its BOM, ended by a NUL (of its width)
    auto str = [&](uint64_t& at, std::string& out) {
        out.clear();
        if (at >= end) return false;
        std::string rest =
            in.str(at, static_cast<size_t>(std::min<uint64_t>(end - at, kMaxComment)));
        if (rest.size() >= 2 && static_cast<uint8_t>(rest[0]) == 0xFE &&
            static_cast<uint8_t>(rest[1]) == 0xFF) {
            size_t z = 2;
            while (z + 1 < rest.size() && (rest[z] || rest[z + 1])) z += 2;
            bool ok = utf16(std::string_view(rest).substr(2, z - 2), true, out);
            at += std::min(z + 2, rest.size());
            return ok;
        }
        size_t z = rest.find('\0');
        if (z == std::string::npos) z = rest.size();
        out = rest.substr(0, z);
        at += std::min(z + 1, rest.size());
        return record::validUtf8(out);
    };
    auto lang = [&](uint64_t at) {
        uint8_t l[2];
        if (at + 2 <= end && in.read(at, 2, l)) {
            std::string s = language(be16(l) & 0x7FFF);
            if (!s.empty()) items.string("language", s);
        }
    };
    auto text = [&](uint64_t& at, const char* name, const char* common) {
        std::string v;
        if (!str(at, v)) {
            items.null(name);
            return;
        }
        items.string(name, v);
        if (common && !v.empty()) c_.tag(src, common, v);
    };
    c_.count();
    if (key == "titl" || key == "dscp" || key == "cprt" || key == "perf" || key == "auth" ||
        key == "gnre" || key == "albm") {
        lang(p);
        p += 2;
        const char* common = key == "titl"   ? "title"
                             : key == "perf" ? "artist"
                             : key == "cprt" ? "copyright"
                             : key == "gnre" ? "genre"
                             : key == "albm" ? "album"
                             : key == "dscp" ? "description"
                                             : nullptr;
        text(p, "value", common);
        uint8_t tn;
        if (key == "albm" && p < end && in.read(p, 1, &tn)) items.number("track", tn);
    } else if (key == "yrrc") {
        uint8_t y[2];
        if (p + 2 <= end && in.read(p, 2, y)) {
            items.number("year", be16(y));
            c_.tagNumber(src, "date", be16(y));
        }
    } else if (key == "rtng" || key == "clsf") {
        uint8_t h[10];
        size_t n = key == "rtng" ? 10 : 8;
        if (p + n <= end && in.read(p, n, h)) {
            items.string("entity", fourcc(h));
            if (key == "rtng") {
                items.string("criteria", fourcc(h + 4));
                lang(p + 8);
            } else {
                items.number("table", be16(h + 4));
                lang(p + 6);
            }
            p += n;
            text(p, "value", nullptr);
        }
    } else if (key == "kywd") {
        lang(p);
        uint8_t n;
        p += 2;
        if (p < end && in.read(p++, 1, &n)) {
            items.beginArray("keywords");
            for (int k = 0; k < n; ++k) {
                uint8_t len;
                if (p >= end || !in.read(p++, 1, &len) || len > end - p) break;
                uint64_t q = p;
                std::string v;
                end = std::min(end, p + len);
                if (str(q, v))
                    items.string("", v);
                else
                    items.null("");
                end = u.end();
                p += len;
            }
            items.end();
        }
    } else if (key == "loci") {
        lang(p);
        p += 2;
        text(p, "name", nullptr);
        uint8_t f[13];
        if (p + 13 <= end && in.read(p, 13, f)) {
            items.number("role", f[0]);
            int64_t lon = static_cast<int32_t>(be32(f + 1)),
                    lat = static_cast<int32_t>(be32(f + 5)),
                    alt = static_cast<int32_t>(be32(f + 9));
            signedRationalMember(items, "longitude", lon, 0x10000);
            signedRationalMember(items, "latitude", lat, 0x10000);
            signedRationalMember(items, "altitude", alt, 0x10000);
            if (!c_.hasGps) {
                c_.hasGps = true;
                Gps& g = c_.gps;
                g.hasLatitude = g.hasLongitude = g.hasAltitude = true;
                g.latitude = exactDecimal(lat, 0x10000);
                g.longitude = exactDecimal(lon, 0x10000);
                g.altitude = exactDecimal(alt, 0x10000);
                g.source = "3gpp:loci";
            }
            p += 13;
            text(p, "astronomicalBody", nullptr);
            text(p, "notes", nullptr);
        }
    }
    items.end();
}

void Moov::udta(const Box& b) {
    Bytes& in = c_.in;
    children(c_, b.data(), b.end(), [&](const Box& u) {
        if (u.is("meta")) return meta(u);
        if (u.is("chpl")) return chpl(u);
        std::string key = itemKey(u.type);
        if (u.type[0] == 0xA9) {
            // iTunes-style data boxes inside, or QTFF's text list
            uint8_t h[8];
            if (u.dataSize() >= 8 && in.read(u.data(), 8, h) &&
                std::memcmp(h + 4, "data", 4) == 0) {
                auto& items = c_.tagMember("udta", "items", true);
                items.objectAt(u.offset, u.size);
                items.string("key", key);
                items.number("offset", u.offset);
                items.number("size", u.size);
                dataBoxes(items, u, key, "udta", true);
                items.end();
                return;
            }
            return udtaText(u, key);
        }
        static const char* const gppKeys[] = {"titl", "dscp", "cprt", "perf", "auth", "gnre",
                                              "rtng", "clsf", "kywd", "loci", "albm", "yrrc"};
        for (const char* g : gppKeys)
            if (u.is(g)) return gpp(u, key);
        if (u.is("XMP_") && !c_.xmp.present && u.dataSize()) {
            // Adobe's XMP in the user data (XMP Specification Part 3, 1.2.7)
            c_.xmp.present = true;
            c_.xmp.source = "udta:XMP_";
            c_.xmp.offset = u.data();
            c_.xmp.size = std::min<uint64_t>(u.dataSize(), kMaxXmp);
            readXmpTags(c_, in.str(u.data(), static_cast<size_t>(c_.xmp.size)), u.data());
            return;
        }
        // Another box: its key and range
        c_.count();
        auto& items = c_.tagMember("udta", "items", true);
        items.objectAt(u.offset, u.size);
        items.string("key", key);
        items.number("offset", u.offset);
        items.number("size", u.size);
        items.end();
    });
}

void Moov::chpl(const Box& b) {
    Bytes& in = c_.in;
    uint8_t v = 0;
    uint32_t fl = 0;
    if (!isobmff::fullBox(in, b, v, fl)) return;
    uint64_t p = b.data() + 4 + (v == 1 ? 4 : 0);
    uint8_t n;
    if (p >= b.end() || !in.read(p, 1, &n)) return;
    ++p;
    for (int k = 0; k < n; ++k) {
        uint8_t e[9];
        if (p + 9 > b.end() || !in.read(p, 9, e)) {
            c_.say("chpl", p, "The chpl box's chapter {} at {} runs past it", {k + 1, p});
            return;
        }
        c_.count();
        uint64_t len = e[8];
        if (len > b.end() - p - 9) {
            c_.say("chpl", p, "The chpl box's chapter {} at {} runs past it", {k + 1, p});
            return;
        }
        std::string title = in.str(p + 9, static_cast<size_t>(len));
        auto& ch = c_.chapters();
        ch.objectAt(p, 9 + len);
        ch.string("source", "m4a:chpl");
        ch.number("start", be64(e));
        ch.string("unit", "100 ns");
        if (record::validUtf8(title)) ch.string("title", title);
        ch.end();
        p += 9 + len;
    }
}

Movie Moov::run(const Box& moov) {
    Bytes& in = c_.in;
    auto& d = c_.details();
    children(c_, moov.data(), moov.end(), [&](const Box& b) {
        uint8_t v = 0;
        uint32_t fl = 0;
        if (b.is("mvhd") && isobmff::fullBox(in, b, v, fl)) {
            uint8_t m[28];
            size_t n = v == 1 ? 28 : 16;
            if (b.dataSize() >= 4 + n && in.read(b.data() + 4, n, m)) {
                hasMvhd_ = true;
                uint64_t created = v == 1 ? be64(m) : be32(m);
                uint64_t modified = v == 1 ? be64(m + 8) : be32(m + 4);
                mvScale_ = v == 1 ? be32(m + 16) : be32(m + 8);
                mvDuration_ = v == 1 ? be64(m + 20) : be32(m + 12);
                mvUnknown_ = v == 1 ? mvDuration_ == UINT64_MAX : mvDuration_ == 0xFFFFFFFF;
                d.beginObject("mvhd");
                d.number("version", v);
                d.number("creationTime", created);
                // Seconds since 1904-01-01 UTC (14496-12, 8.2.2); 0 is unset
                const int64_t from1904 = 2082844800;
                if (created && created < (uint64_t{1} << 62)) {
                    std::string iso = isoDate(static_cast<int64_t>(created) - from1904);
                    if (!iso.empty()) d.string("creationDate", iso);
                }
                d.number("modificationTime", modified);
                if (modified && modified < (uint64_t{1} << 62)) {
                    std::string iso = isoDate(static_cast<int64_t>(modified) - from1904);
                    if (!iso.empty()) d.string("modificationDate", iso);
                }
                d.number("timescale", mvScale_);
                d.number("duration", mvDuration_);
                d.end();
            }
        } else if (b.is("trak")) {
            c_.count();
            trak(b);
        } else if (b.is("udta")) {
            udta(b);
        } else if (b.is("meta")) {
            meta(b);
        } else if (b.is("mvex")) {
            // Fragmented (14496-12, 8.8): mehd's whole duration, the tracks' trex count
            uint64_t trex = 0;
            d.beginObject("mvex");
            children(c_, b.data(), b.end(), [&](const Box& x) {
                uint8_t v2 = 0;
                uint32_t f2 = 0;
                if (x.is("mehd") && isobmff::fullBox(in, x, v2, f2)) {
                    uint8_t m[8];
                    size_t n = v2 == 1 ? 8 : 4;
                    if (x.dataSize() >= 4 + n && in.read(x.data() + 4, n, m) && !mehd_) {
                        mehd_ = true;
                        fragmentDuration_ = v2 == 1 ? be64(m) : be32(m);
                        d.number("fragmentDuration", fragmentDuration_);
                    }
                } else if (x.is("trex")) {
                    c_.count();
                    ++trex;
                }
            });
            d.number("trackExtends", trex);
            d.end();
        }
    });
    m_.tracks = tracks_.size();
    for (auto& t : tracks_) writeTrack(t);
    if (hasMvhd_ && mvScale_ && mvDuration_ && !mvUnknown_) {
        c_.duration(mvDuration_, mvScale_, "mvhd");
    } else if (hasMvhd_ && mvScale_ && mehd_ && fragmentDuration_) {
        c_.duration(fragmentDuration_, mvScale_, "mehd");
    } else {
        for (int pass = 0; pass < 2 && !c_.hasDuration; ++pass)
            for (auto& t : tracks_)
                if ((pass == 1 || t.handler == "soun") && t.hasMdhd && t.timescale && t.duration) {
                    c_.duration(t.duration, t.timescale, "mdhd");
                    break;
                }
    }
    // The played duration: every track's edit list read, the longest
    bool all = !tracks_.empty() && hasMvhd_ && mvScale_;
    uint64_t most = 0;
    for (auto& t : tracks_) {
        all = all && t.elstOk;
        most = std::max(most, t.editSum);
    }
    if (all) {
        c_.hasPlayed = true;
        c_.playedNum = most;
        c_.playedDen = mvScale_;
        c_.playedFrom = "elst";
    }
    return m_;
}

} // namespace

const char* codecName(const std::string& f) {
    static const char* const m[][2] = {
        {"mp4a", "MPEG-4 Audio"},
        {"alac", "Apple Lossless"},
        {"Opus", "Opus"},
        {"fLaC", "FLAC"},
        {"ac-3", "AC-3"},
        {"ec-3", "E-AC-3"},
        {"ac-4", "AC-4"},
        {"twos", "PCM"},
        {"sowt", "PCM (little-endian)"},
        {"ipcm", "PCM"},
        {"lpcm", "PCM"},
        {"in24", "PCM"},
        {"in32", "PCM"},
        {"fl32", "32-bit float"},
        {"fl64", "64-bit float"},
        {"raw ", "PCM (unsigned 8-bit)"},
        {"ulaw", "\xC2\xB5-law"},
        {"alaw", "A-law"},
        {"ima4", "IMA 4:1"},
        {".mp3", "MP3"},
        {"samr", "AMR-NB"},
        {"sawb", "AMR-WB"},
        {"sqcp", "QCELP"},
        {"sevc", "EVRC"},
        {"mha1", "MPEG-H 3D Audio"},
        {"mhm1", "MPEG-H 3D Audio"},
        {"avc1", "H.264/AVC"},
        {"avc3", "H.264/AVC"},
        {"hvc1", "H.265/HEVC"},
        {"hev1", "H.265/HEVC"},
        {"dvh1", "Dolby Vision (HEVC)"},
        {"dvhe", "Dolby Vision (HEVC)"},
        {"dva1", "Dolby Vision (AVC)"},
        {"dvav", "Dolby Vision (AVC)"},
        {"av01", "AV1"},
        {"vp08", "VP8"},
        {"vp09", "VP9"},
        {"mp4v", "MPEG-4 Visual"},
        {"s263", "H.263"},
        {"h263", "H.263"},
        {"apch", "Apple ProRes 422 HQ"},
        {"apcn", "Apple ProRes 422"},
        {"apcs", "Apple ProRes 422 LT"},
        {"apco", "Apple ProRes 422 Proxy"},
        {"ap4h", "Apple ProRes 4444"},
        {"ap4x", "Apple ProRes 4444 XQ"},
        {"jpeg", "Photo JPEG"},
        {"mjpa", "Motion JPEG A"},
        {"mjpb", "Motion JPEG B"},
        {"dvc ", "DV (NTSC)"},
        {"dvcp", "DV (PAL)"},
        {"dv5n", "DVCPRO50 (NTSC)"},
        {"dv5p", "DVCPRO50 (PAL)"},
        {"rle ", "Animation"},
        {"png ", "PNG"},
        {"cvid", "Cinepak"},
        {"SVQ1", "Sorenson Video"},
        {"SVQ3", "Sorenson Video 3"},
        {"2vuy", "Uncompressed YUV 4:2:2"},
        {"v210", "Uncompressed 10-bit YUV 4:2:2"},
        {"tx3g", "3GPP Timed Text"},
        {"text", "QuickTime Text"},
        {"c608", "CEA-608 captions"},
        {"c708", "CEA-708 captions"},
        {"wvtt", "WebVTT"},
        {"stpp", "TTML"},
        {"tmcd", "Timecode"},
        {"mebx", "Timed metadata"},
        {"mett", "Timed metadata (text)"},
        {"metx", "Timed metadata (XML)"},
        {"mp4s", "MPEG-4 Systems"},
    };
    for (auto& x : m)
        if (f == x[0]) return x[1];
    return nullptr;
}

Movie readMoov(Ctx& c, const isobmff::Box& b) {
    Moov m(c);
    return m.run(b);
}

} // namespace mp4

int mp4TrackKinds(Bytes& in) {
    using isobmff::Box;
    uint64_t at = 0;
    int boxes = 0;
    while (at + 8 <= in.size() && boxes++ < 4096) {
        Box b;
        if (isobmff::readBox(in, at, in.size(), b) != isobmff::Read::Ok) return 0;
        if (b.is("moov")) {
            int kind = 0;
            uint64_t p = b.data();
            int n = 0;
            while (p + 8 <= b.end() && n++ < 4096) {
                Box t;
                if (isobmff::readBox(in, p, b.end(), t) != isobmff::Read::Ok) break;
                if (t.is("trak")) {
                    // trak → mdia → hdlr
                    uint64_t q = t.data();
                    while (q + 8 <= t.end()) {
                        Box m;
                        if (isobmff::readBox(in, q, t.end(), m) != isobmff::Read::Ok) break;
                        if (m.is("mdia")) {
                            uint64_t r = m.data();
                            while (r + 8 <= m.end()) {
                                Box h;
                                if (isobmff::readBox(in, r, m.end(), h) != isobmff::Read::Ok) break;
                                uint8_t ht[12];
                                if (h.is("hdlr") && h.dataSize() >= 12 &&
                                    in.read(h.data(), 12, ht)) {
                                    if (std::memcmp(ht + 8, "soun", 4) != 0) return 2;
                                    kind = 1;
                                }
                                r = h.end();
                            }
                        }
                        q = m.end();
                    }
                }
                p = t.end();
            }
            return kind;
        }
        if (!b.size) return 0;
        at = b.end();
    }
    return 0;
}

bool hasMoov(Bytes& in) {
    using isobmff::Box;
    uint64_t at = 0;
    for (int boxes = 0; at + 8 <= in.size() && boxes < 4096; ++boxes) {
        Box b;
        if (isobmff::readBox(in, at, in.size(), b) != isobmff::Read::Ok) return false;
        if (b.is("moov")) return true;
        if (b.toEnd) return false;
        at = b.end();
    }
    return false;
}

void parseM4a(Ctx& c) {
    using isobmff::Box;
    Bytes& in = c.in;
    const uint64_t size = in.size();
    // A chosen M4A whose tracks aren't all audio: what moov says (Detect's word already)
    if (c.word == "m4a" && mp4TrackKinds(in) == 2) c.word = "mp4";
    c.mime = c.word == "m4a"   ? "audio/mp4"
             : c.word == "mov" ? "video/quicktime"
             : c.word == "3gp" ? "video/3gpp"
             : c.word == "3g2" ? "video/3gpp2"
                               : "video/mp4";
    isobmff::structure(c, 0, size, 0);
    auto& d = c.details();
    bool moov = false;
    uint64_t at = 0, mdats = 0, moofs = 0, sidxs = 0;
    struct Sidx {
        uint64_t at, size, version, ref, scale, earliest, first, refs;
    };
    std::vector<Sidx> sidx;
    while (at + 8 <= size) {
        Box b;
        if (isobmff::readBox(in, at, size, b) != isobmff::Read::Ok) break;
        if (b.is("ftyp") && b.dataSize() >= 8) {
            std::string f =
                in.str(b.data(), static_cast<size_t>(std::min<uint64_t>(b.dataSize(), 4096)));
            const auto* u = reinterpret_cast<const uint8_t*>(f.data());
            d.string("majorBrand", fourcc(u));
            d.number("minorVersion", be32(u + 4));
            d.beginArray("compatibleBrands");
            for (size_t k = 8; k + 4 <= f.size(); k += 4) d.string("", fourcc(u + k));
            d.end();
        } else if (b.is("moov") && !moov) {
            moov = true;
            mp4::Movie m = mp4::readMoov(c, b);
            d.number("tracks", m.tracks);
        } else if (b.is("mdat")) {
            if (mdats++ == 0) {
                d.number("mdatOffset", b.offset);
                d.number("mdatSize", b.size);
            }
        } else if (b.is("moof")) {
            // A fragment: counted, never read (its samples are the fragment's)
            ++moofs;
        } else if (b.is("sidx")) {
            // A segment index: its header's fields, its references counted, not read
            uint8_t v = 0;
            uint32_t fl = 0;
            uint8_t x[28];
            size_t n = 0;
            if (isobmff::fullBox(in, b, v, fl)) n = v == 0 ? 20 : 28;
            if (n && b.dataSize() >= 4 + n && sidx.size() < kMaxValues &&
                in.read(b.data() + 4, n, x)) {
                Sidx s;
                s.at = b.offset;
                s.size = b.size;
                s.version = v;
                s.ref = be32(x);
                s.scale = be32(x + 4);
                s.earliest = v == 0 ? be32(x + 8) : be64(x + 8);
                s.first = v == 0 ? be32(x + 12) : be64(x + 16);
                s.refs = be16(x + (v == 0 ? 18 : 26));
                sidx.push_back(s);
            }
            ++sidxs;
        }
        if (b.toEnd) break;
        at = b.end();
    }
    if (!sidx.empty()) {
        d.beginArray("sidx");
        for (auto& s : sidx) {
            d.objectAt(s.at, s.size);
            d.number("version", s.version);
            d.number("referenceId", s.ref);
            d.number("timescale", s.scale);
            d.number("earliestPresentationTime", s.earliest);
            d.number("firstOffset", s.first);
            d.number("references", s.refs);
            d.end();
        }
        d.end();
        if (sidxs > sidx.size()) d.number("sidxMore", sidxs - sidx.size());
    }
    if (mdats > 1) d.number("mdats", mdats);
    if (moofs) d.number("fragments", moofs);
    if (!moov) c.say("noMoov", 0, "No moov box: the tracks and tags aren't known");
}

} // namespace bineye::media
