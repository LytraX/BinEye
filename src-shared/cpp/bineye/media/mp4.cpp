// Parse media's moov reader and M4A (task 157): mp4.h says the rules. ISO/IEC 14496-12 (2022) for
// the boxes; 14496-1's descriptors (ES_Descriptor, DecoderConfigDescriptor, DecoderSpecificInfo)
// as 14496-14 puts them in esds, and 14496-3's AudioSpecificConfig, from their public summaries
// (the standards aren't free: SOURCES.md says which); Apple's ALAC (its open-source release's
// ALACMagicCookieDescription), "Encapsulation of Opus in ISO-BMFF" (dOps), "Encapsulation of FLAC
// in ISO-BMFF" (dfLa); Apple's QuickTime File Format Specification for meta's well-known data
// types and the user data's ©-items. iTunes' own items (aART, trkn, disk, gnre, covr, ----) and
// Nero's chpl aren't in a public specification: ENGINE.md says how they're read.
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
    case 0x40:
        return "MPEG-4 Audio";
    case 0x66:
        return "MPEG-2 AAC Main";
    case 0x67:
        return "MPEG-2 AAC LC";
    case 0x68:
        return "MPEG-2 AAC SSR";
    case 0x69:
        return "MPEG-2 Audio (13818-3)";
    case 0x6B:
        return "MPEG-1 Audio (11172-3)";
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

struct Esds {
    bool ok = false;
    uint32_t objectType = 0, streamType = 0, bufferSize = 0, maxBitrate = 0, avgBitrate = 0;
    bool hasAsc = false;
    uint32_t aot = 0, freqIndex = 0, freq = 0, channelConfig = 0;
};

struct Track {
    uint64_t at = 0, size = 0;
    uint64_t id = 0;
    bool hasTkhd = false;
    uint64_t tkDuration = 0;
    uint32_t tkFlags = 0;
    std::string handler, handlerName;
    bool hasMdhd = false;
    uint64_t timescale = 0, duration = 0;
    std::string lang;
    uint16_t langCode = 0;
    std::string entry; // the first sample entry's FourCC
    uint64_t entries = 0;
    uint64_t channels = 0, sampleSize = 0, rate = 0; // the audio sample entry's
    bool audioEntry = false;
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
};

class Moov {
public:
    Moov(Ctx& c) : c_(c) {}
    Movie run(const Box& moov);

private:
    void trak(const Box& b);
    void stsd(const Box& b, Track& t);
    void esds(const Box& b, Esds& e);
    void meta(const Box& b);
    void ilst(const Box& b);
    void chpl(const Box& b);
    void writeTrack(const Track& t);

    Ctx& c_;
    Movie m_;
    std::vector<Track> tracks_;
    bool hasMvhd_ = false;
    uint64_t mvScale_ = 0, mvDuration_ = 0;
    bool mvUnknown_ = false;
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
            while (p < dend && descriptor(in, p, dend, t2, l2)) {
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
        if (t.handler != "soun") return;
        uint8_t a[28];
        if (e.dataSize() < 28 || !in.read(e.data(), 28, a)) return;
        t.audioEntry = true;
        uint16_t version = be16(a + 8);
        t.channels = be16(a + 16);
        t.sampleSize = be16(a + 18);
        t.rate = be32(a + 24) >> 16;
        uint64_t kids = e.data() + 28 + (version == 1 ? 16 : version == 2 ? 36 : 0);
        children(c_, kids, e.end(), [&](const Box& k) {
            if (k.is("esds")) {
                esds(k, t.esds);
            } else if (k.is("alac")) {
                uint8_t f[28];
                if (k.dataSize() >= 28 && in.read(k.data(), 28, f)) {
                    t.alac = true;
                    t.alacFrame = be32(f + 4);
                    t.alacBits = f[9];
                    t.alacChannels = f[13];
                    t.alacMax = be32(f + 16);
                    t.alacAvg = be32(f + 20);
                    t.alacRate = be32(f + 24);
                }
            } else if (k.is("dOps")) {
                uint8_t f[11];
                if (k.dataSize() >= 11 && in.read(k.data(), 11, f)) {
                    t.dops = true;
                    t.dopsVersion = f[0];
                    t.dopsChannels = f[1];
                    t.dopsPreSkip = be16(f + 2);
                    t.dopsRate = be32(f + 4);
                    t.dopsGain = static_cast<int16_t>(be16(f + 8));
                    t.dopsFamily = f[10];
                }
            } else if (k.is("dfLa")) {
                // A full box, then FLAC's metadata blocks: STREAMINFO first
                uint8_t f[42];
                if (k.dataSize() >= 42 && in.read(k.data(), 42, f) && (f[4] & 0x7F) == 0) {
                    t.dfla = true;
                    t.flac = flacStreamInfo(f + 8);
                }
            } else if (k.is("btrt")) {
                uint8_t f[12];
                if (k.dataSize() >= 12 && in.read(k.data(), 12, f)) {
                    t.btrt = true;
                    t.btrtBuffer = be32(f);
                    t.btrtMax = be32(f + 4);
                    t.btrtAvg = be32(f + 8);
                }
            }
        });
    });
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
            uint8_t d[32];
            size_t n = v == 1 ? 32 : 20;
            if (b.dataSize() >= 4 + n && in.read(b.data() + 4, n, d)) {
                t.hasTkhd = true;
                t.tkFlags = fl;
                t.id = v == 1 ? be32(d + 16) : be32(d + 8);
                t.tkDuration = v == 1 ? be64(d + 24) : be32(d + 16);
            }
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
                            if (x.is("stsd")) stsd(x, t);
                        });
                    });
                }
            });
        }
    });
    if (t.handler != "soun") m_.audioOnly = false;
    tracks_.push_back(std::move(t));
}

void Moov::writeTrack(const Track& t) {
    auto& s = c_.streams();
    s.objectAt(t.at, t.size);
    const std::string& h = t.handler;
    s.string("kind", h == "soun"                                 ? "audio"
                     : h == "vide"                               ? "video"
                     : h == "text" || h == "sbtl" || h == "subt" ? "text"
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
            if (rate) s.number("sampleRate", rate);
            s.number("channels", t.alac && t.alacChannels ? t.alacChannels : t.channels);
            if (t.alac)
                s.number("bitsPerSample", t.alacBits);
            else if (t.entry == "twos" || t.entry == "sowt" || t.entry == "ipcm" ||
                     t.entry == "lpcm")
                s.number("bitsPerSample", t.sampleSize);
        }
    }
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
    if (t.entries > 1) s.number("sampleEntries", t.entries);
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
    s.end();
}

void Moov::meta(const Box& b) {
    Bytes& in = c_.in;
    // ISO's meta is a full box; QuickTime's isn't: a box's header after 4 bytes tells
    uint64_t from = b.data() + 4;
    uint8_t h[8];
    if (in.read(b.data(), 8, h) && be32(h) >= 8 && std::memcmp(h + 4, "hdlr", 4) == 0)
        from = b.data();
    children(c_, from, b.end(), [&](const Box& k) {
        if (k.is("ilst")) ilst(k);
    });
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
        std::string mean, name;
        items.beginArray("data");
        bool firstText = true;
        children(c_, it.data(), it.end(), [&](const Box& d) {
            if ((d.is("mean") || d.is("name")) && d.dataSize() >= 4) {
                std::string v =
                    in.str(d.data() + 4,
                           static_cast<size_t>(std::min<uint64_t>(d.dataSize() - 4, kMaxText)));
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
            auto common = [&](const char* nm, const std::string& v) {
                if (nm && firstText && !v.empty()) c_.tag(src, nm, v);
            };
            if (type == 1 || type == 2 || type == 4 || type == 5) {
                std::string raw =
                    in.str(va, static_cast<size_t>(std::min<uint64_t>(vn, kMaxComment)));
                std::string v;
                bool ok = type == 1 || type == 4 ? record::validUtf8(raw) : utf16(raw, true, v);
                if (type == 1 || type == 4) v = raw;
                if (ok) {
                    items.string("value", v);
                    static const char* const m[][2] = {{"\xC2\xA9nam", "title"},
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
                    for (auto& x : m)
                        if (key == x[0]) common(x[1], v);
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
            } else if ((type == 13 || type == 14 || type == 27 || (type == 0 && key == "covr"))) {
                const char* mime = type == 13   ? "image/jpeg"
                                   : type == 14 ? "image/png"
                                   : type == 27 ? "image/bmp"
                                                : "";
                items.number("dataOffset", va);
                items.number("dataSize", vn);
                if (key == "covr") c_.audioPicture(va, vn, "itunes:covr", mime);
            } else {
                // Implicit (0) or another type: its bytes as hex, and iTunes' track and disc
                // numbers and genre as real files lay them out (no public specification)
                std::string raw =
                    in.str(va, static_cast<size_t>(std::min<uint64_t>(vn, kMaxHexBytes)));
                items.string("valueHex", hex(raw));
                const auto* u = reinterpret_cast<const uint8_t*>(raw.data());
                if ((key == "trkn" || key == "disk") && type == 0 && vn >= 6) {
                    items.number("number", be16(u + 2));
                    items.number("total", be16(u + 4));
                    const char* nm = key == "trkn" ? "track" : "disc";
                    if (firstText) {
                        c_.tagNumber(src, nm, be16(u + 2));
                        c_.tagNumber(src, std::string(nm) + "Total", be16(u + 4));
                    }
                } else if (key == "gnre" && type == 0 && vn == 2) {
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
        items.end();
        at = it.end();
    }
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
                d.number("modificationTime", modified);
                d.number("timescale", mvScale_);
                d.number("duration", mvDuration_);
                d.end();
            }
        } else if (b.is("trak")) {
            c_.count();
            trak(b);
        } else if (b.is("udta")) {
            children(c_, b.data(), b.end(), [&](const Box& u) {
                if (u.is("meta"))
                    meta(u);
                else if (u.is("chpl"))
                    chpl(u);
            });
        } else if (b.is("meta")) {
            meta(b);
        }
    });
    m_.tracks = tracks_.size();
    for (auto& t : tracks_) writeTrack(t);
    if (hasMvhd_ && mvScale_ && mvDuration_ && !mvUnknown_) {
        c_.duration(mvDuration_, mvScale_, "mvhd");
    } else {
        for (auto& t : tracks_)
            if (t.handler == "soun" && t.hasMdhd && t.timescale && t.duration) {
                c_.duration(t.duration, t.timescale, "mdhd");
                break;
            }
    }
    return m_;
}

} // namespace

const char* codecName(const std::string& f) {
    static const char* const m[][2] = {{"mp4a", "MPEG-4 Audio"},  {"alac", "Apple Lossless"},
                                       {"Opus", "Opus"},          {"fLaC", "FLAC"},
                                       {"ac-3", "AC-3"},          {"ec-3", "E-AC-3"},
                                       {"twos", "PCM"},           {"sowt", "PCM (little-endian)"},
                                       {"ipcm", "PCM"},           {"lpcm", "PCM"},
                                       {"avc1", "H.264/AVC"},     {"avc3", "H.264/AVC"},
                                       {"hvc1", "H.265/HEVC"},    {"hev1", "H.265/HEVC"},
                                       {"av01", "AV1"},           {"vp09", "VP9"},
                                       {"mp4v", "MPEG-4 Visual"}, {"tx3g", "3GPP Timed Text"},
                                       {"mp4s", "MPEG-4 Systems"}};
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

void parseM4a(Ctx& c) {
    using isobmff::Box;
    Bytes& in = c.in;
    const uint64_t size = in.size();
    // A chosen M4A whose tracks aren't all audio: what moov says (Detect's word already)
    if (c.word == "m4a" && mp4TrackKinds(in) == 2) c.word = "mp4";
    c.mime = c.word == "mp4" ? "video/mp4" : "audio/mp4";
    isobmff::structure(c, 0, size, 0);
    auto& d = c.details();
    bool moov = false;
    uint64_t at = 0;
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
            d.number("mdatOffset", b.offset);
            d.number("mdatSize", b.size);
        }
        if (!b.size) break;
        at = b.end();
    }
    if (!moov) c.say("noMoov", 0, "No moov box: the tracks and tags aren't known");
}

} // namespace bineye::media
