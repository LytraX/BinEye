// Parse media's WAV reader (task 157): Microsoft's RIFF specification (1991) and its WAVE form
// with WAVEFORMATEX and WAVEFORMATEXTENSIBLE (Microsoft's "Multiple Channel Audio Data and WAVE
// Files", 2007), RFC 2361's format tags, EBU Tech 3285 (bext, version 2, 2011) and EBU Tech 3306
// (RF64, 2009; BW64 is ITU-R BS.2088's name for it), read on riff.h's chunk reader.
//
// - fmt gives the stream; the duration is the data chunk's size over the block align for PCM,
//   float, A-law and µ-law (and WAVEFORMATEXTENSIBLE with those as its subformat), else fact's
//   sample count, over the sample rate. RF64's sizes come from ds64.
// - data is never read. LIST/INFO, bext, cue (with LIST/adtl's labels as the chapters' titles),
//   smpl and an id3 chunk (the ID3 reader) are; INFO's, adtl's and bext's text is ASCII, or its
//   hex with the reason, as their encoding isn't stated, or in the Text encoding chosen (task
//   159).
#include "media/internal.h"
#include "media/riff.h"

#include <map>

namespace bineye::media {

const char* waveFormatName(uint32_t tag) {
    switch (tag) {
    case 0x0001:
        return "PCM";
    case 0x0002:
        return "Microsoft ADPCM";
    case 0x0003:
        return "IEEE float";
    case 0x0006:
        return "A-law";
    case 0x0007:
        return "µ-law";
    case 0x0011:
        return "IMA ADPCM";
    case 0x0031:
        return "GSM 6.10";
    case 0x0050:
        return "MPEG audio";
    case 0x0055:
        return "MP3";
    // Task 158: the tags AVI files carry (Microsoft's registered format tags, mmreg.h's list)
    case 0x00FF:
        return "AAC";
    case 0x0160:
        return "Windows Media Audio 1";
    case 0x0161:
        return "Windows Media Audio 2";
    case 0x0162:
        return "Windows Media Audio Pro";
    case 0x0163:
        return "Windows Media Audio Lossless";
    case 0x1610:
        return "AAC (ADTS)";
    case 0x2000:
        return "AC-3";
    case 0x2001:
        return "DTS";
    }
    return nullptr;
}

namespace {

bool sampled(uint32_t tag) {
    return tag == 1 || tag == 3 || tag == 6 || tag == 7;
}

std::string guid(const uint8_t* g) {
    char s[40];
    std::snprintf(s, sizeof s, "%08X-%04X-%04X-%02X%02X-%02X%02X%02X%02X%02X%02X", le32(g),
                  le16(g + 4), le16(g + 6), g[8], g[9], g[10], g[11], g[12], g[13], g[14], g[15]);
    return s;
}

// KSDATAFORMAT_SUBTYPE_*: a format tag in the base GUID {xxxxxxxx-0000-0010-8000-00AA00389B71}
bool subtypeTag(const uint8_t* g, uint32_t& tag) {
    static const uint8_t base[12] = {0x00, 0x00, 0x10, 0x00, 0x80, 0x00,
                                     0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71};
    if (std::memcmp(g + 4, base, 12) != 0 || le16(g + 2) != 0) return false;
    tag = le16(g);
    return true;
}

} // namespace

void parseWav(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    uint8_t h[12];
    in.read(0, 12, h);
    std::string form(reinterpret_cast<char*>(h), 4);
    bool rf64 = form != "RIFF";
    uint64_t riffSize = le32(h + 4);
    // RF64's size is ds64's (0 until it's read)
    const bool riffFF = rf64 && riffSize == 0xFFFFFFFF;
    if (riffFF) riffSize = 0;
    auto& d = c.details();
    d.string("form", form);
    c.openNode(form, 0, size);
    c.node("header", 0, 12);
    // ds64's sizes (RF64, BW64), and its table's for other chunks
    bool ds64 = false;
    uint64_t dsRiff = 0, dsData = 0, dsSamples = 0;
    std::map<std::string, uint64_t> dsTable;
    uint64_t end = size;
    bool fmt = false;
    uint32_t tag = 0, subTag = 0, avg = 0;
    uint64_t channels = 0, rate = 0, block = 0, bits = 0, fmtAt = 0, fmtSize = 0;
    bool hasFact = false, hasData = false, dataCut = false;
    uint64_t factSamples = 0, dataSize = 0;
    struct Cue {
        uint32_t id = 0, position = 0, sample = 0;
        std::string chunk;
        uint64_t at = 0;
    };
    std::vector<Cue> cues;
    std::map<uint32_t, std::string> labels;
    const std::string riffSrc = "riff";
    // The chunks of [from, to) (LIST's sub-chunks with `list`, its type)
    auto walk = [&](auto& self, uint64_t from, uint64_t to, const std::string& list) -> void {
        uint64_t at = from;
        while (at + 8 <= to) {
            riff::Chunk ch;
            if (!riff::readChunk(in, at, to, false, ch)) break;
            c.count();
            if (ch.size == 0xFFFFFFFF && rf64) {
                if (ch.is("data") && ds64) {
                    ch.size = dsData;
                } else if (dsTable.count(ch.name)) {
                    ch.size = dsTable[ch.name];
                }
                ch.cut = ch.size > to - at - 8;
            }
            if (ch.cut)
                c.say("chunkCut", at,
                      "The chunk {} at {} is {,} bytes long, past the end of what holds it ({})",
                      {ch.name, at, ch.size, to});
            uint64_t avail = ch.cut ? to - ch.data() : ch.size;
            if (ch.is("LIST") && avail >= 4) {
                std::string type =
                    fourcc(reinterpret_cast<const uint8_t*>(in.str(ch.data(), 4).data()));
                c.openNode("LIST " + type, at, ch.span(to));
                self(self, ch.data() + 4, ch.data() + avail, type);
                c.closeNode();
            } else {
                c.node(ch.name, at, ch.span(to));
            }
            if (list == "INFO") {
                std::string v = trimEnd(
                    in.str(ch.data(), static_cast<size_t>(std::min<uint64_t>(avail, kMaxText))),
                    false);
                auto& b = c.tagMember(riffSrc, "chunks", true);
                b.objectAt(at, ch.span(to));
                b.string("id", ch.name);
                b.number("offset", at);
                b.number("size", ch.span(to));
                // ASCII, or the Text encoding chosen (task 159)
                std::string tv = legacyMember(c, b, "value", v, ch.data(), "INFO chunk " + ch.name);
                b.end();
                static const char* const common[][2] = {{"INAM", "title"},     {"IART", "artist"},
                                                        {"IPRD", "album"},     {"ICRD", "date"},
                                                        {"IGNR", "genre"},     {"ICMT", "comment"},
                                                        {"ICOP", "copyright"}, {"ISFT", "encoder"}};
                for (auto& m : common)
                    if (ch.name == m[0] && !tv.empty()) c.tag(riffSrc, m[1], tv);
            } else if (list == "adtl" && (ch.is("labl") || ch.is("note")) && avail >= 4) {
                std::string v =
                    in.str(ch.data(), static_cast<size_t>(std::min<uint64_t>(avail, kMaxText)));
                uint32_t id = le32(reinterpret_cast<const uint8_t*>(v.data()));
                std::string text = trimEnd(v.substr(4), false);
                // ASCII, or the Text encoding chosen (task 159)
                if (c.legacyOn())
                    text = c.legacy(text, ch.data() + 4, "adtl chunk " + ch.name);
                else if (!isAscii(text))
                    text.clear();
                if (ch.is("labl") && !text.empty()) labels[id] = text;
            } else if (!list.empty()) {
                // another list's chunks: their nodes only
            } else if (ch.is("ds64")) {
                uint8_t b[28];
                if (avail >= 28 && in.read(ch.data(), 28, b)) {
                    ds64 = true;
                    dsRiff = le64(b);
                    dsData = le64(b + 8);
                    dsSamples = le64(b + 16);
                    uint64_t n = le32(b + 24);
                    d.beginObject("ds64");
                    d.number("riffSize", dsRiff);
                    d.number("dataSize", dsData);
                    d.number("sampleCount", dsSamples);
                    d.beginArray("table");
                    for (uint64_t k = 0; k < n && 28 + (k + 1) * 12 <= avail; ++k) {
                        uint8_t e[12];
                        in.read(ch.data() + 28 + k * 12, 12, e);
                        c.count();
                        d.beginObject("");
                        d.string("id", fourcc(e));
                        d.number("size", le64(e + 4));
                        d.end();
                        dsTable[fourcc(e)] = le64(e + 4);
                    }
                    d.end();
                    d.end();
                    if (riffFF) riffSize = dsRiff;
                } else {
                    c.say("ds64", at, "The ds64 chunk at {} is too short", {at});
                }
            } else if (ch.is("fmt ") && !fmt) {
                uint8_t f[40] = {};
                uint64_t n = std::min<uint64_t>(avail, 40);
                if (n < 14 || !in.read(ch.data(), static_cast<size_t>(n), f)) {
                    c.say("fmt", at, "The fmt chunk at {} is too short", {at});
                } else {
                    fmt = true;
                    fmtAt = at;
                    fmtSize = ch.span(to);
                    tag = le16(f);
                    channels = le16(f + 2);
                    rate = le32(f + 4);
                    avg = le32(f + 8);
                    block = le16(f + 12);
                    d.beginObject("fmt");
                    d.number("formatTag", tag);
                    d.number("channels", channels);
                    d.number("samplesPerSec", rate);
                    d.number("avgBytesPerSec", avg);
                    d.number("blockAlign", block);
                    if (n >= 16) {
                        bits = le16(f + 14);
                        d.number("bitsPerSample", bits);
                    }
                    if (n >= 18) d.number("cbSize", le16(f + 16));
                    subTag = tag;
                    if (tag == 0xFFFE && n >= 40 && le16(f + 16) >= 22) {
                        d.number("validBitsPerSample", le16(f + 18));
                        d.number("channelMask", le32(f + 20));
                        d.string("subFormat", guid(f + 24));
                        if (!subtypeTag(f + 24, subTag)) subTag = 0;
                    }
                    d.end();
                }
            } else if (ch.is("fact") && avail >= 4) {
                uint8_t f[4];
                in.read(ch.data(), 4, f);
                hasFact = true;
                factSamples = le32(f);
                if (factSamples == 0xFFFFFFFF && ds64) factSamples = dsSamples;
                d.number("factSamples", factSamples);
            } else if (ch.is("data") && !hasData) {
                hasData = true;
                dataSize = ch.size;
                dataCut = ch.cut;
                d.number("dataOffset", ch.data());
                d.number("dataSize", ch.size);
            } else if (ch.is("bext")) {
                std::string v = in.str(
                    ch.data(), static_cast<size_t>(std::min<uint64_t>(avail, 602 + kMaxText)));
                if (v.size() < 602) {
                    c.say("bext", at, "The bext chunk at {} is shorter than its 602 bytes", {at});
                } else {
                    const std::string src = "bext";
                    auto& b = c.tagMember(src, "fields", true);
                    auto text = [&](const char* name, size_t off, size_t len) {
                        std::string t = trimEnd(v.substr(off, len), false);
                        b.objectAt(ch.data() + off, len);
                        b.string("name", name);
                        b.number("offset", ch.data() + off);
                        b.number("size", len);
                        // ASCII, or the Text encoding chosen (task 159)
                        std::string tv = legacyMember(c, b, "value", t, ch.data() + off,
                                                      std::string("bext ") + name);
                        b.end();
                        if (!tv.empty()) c.tag(src, name, tv);
                    };
                    auto num = [&](const char* name, size_t off, size_t len, uint64_t val,
                                   bool sgn) {
                        b.objectAt(ch.data() + off, len);
                        b.string("name", name);
                        b.number("offset", ch.data() + off);
                        b.number("size", len);
                        if (sgn)
                            b.integer("value", static_cast<int16_t>(val));
                        else
                            b.number("value", val);
                        b.end();
                    };
                    const auto* u = reinterpret_cast<const uint8_t*>(v.data());
                    text("description", 0, 256);
                    text("originator", 256, 32);
                    text("originatorReference", 288, 32);
                    text("originationDate", 320, 10);
                    text("originationTime", 330, 8);
                    num("timeReference", 338, 8, le64(u + 338), false);
                    uint64_t ver = le16(u + 346);
                    num("version", 346, 2, ver, false);
                    b.objectAt(ch.data() + 348, 64);
                    b.string("name", "umid");
                    b.number("offset", ch.data() + 348);
                    b.number("size", 64);
                    b.string("value", hex(u + 348, 64));
                    b.end();
                    if (ver >= 2) {
                        num("loudnessValue", 412, 2, le16(u + 412), true);
                        num("loudnessRange", 414, 2, le16(u + 414), true);
                        num("maxTruePeakLevel", 416, 2, le16(u + 416), true);
                        num("maxMomentaryLoudness", 418, 2, le16(u + 418), true);
                        num("maxShortTermLoudness", 420, 2, le16(u + 420), true);
                    }
                    if (v.size() > 602) {
                        std::string hist = trimEnd(v.substr(602), false);
                        b.objectAt(ch.data() + 602, avail - 602);
                        b.string("name", "codingHistory");
                        b.number("offset", ch.data() + 602);
                        b.number("size", avail - 602);
                        std::string tv = legacyMember(c, b, "value", hist, ch.data() + 602,
                                                      "bext codingHistory");
                        b.end();
                        if (!tv.empty()) c.tag(src, "codingHistory", tv);
                    }
                }
            } else if (ch.is("cue ") && avail >= 4) {
                uint8_t n4[4];
                in.read(ch.data(), 4, n4);
                uint64_t n = le32(n4);
                for (uint64_t k = 0; k < n; ++k) {
                    uint8_t p[24];
                    uint64_t pa = ch.data() + 4 + k * 24;
                    if (4 + (k + 1) * 24 > avail || !in.read(pa, 24, p)) {
                        c.say("cue", at, "The cue chunk at {} is cut short in its point {}",
                              {at, k + 1});
                        break;
                    }
                    c.count();
                    cues.push_back({le32(p), le32(p + 4), le32(p + 20), fourcc(p + 8), pa});
                }
            } else if (ch.is("smpl") && avail >= 36) {
                uint8_t s[36];
                in.read(ch.data(), 36, s);
                d.beginObject("sampler");
                d.number("manufacturer", le32(s));
                d.number("product", le32(s + 4));
                d.number("samplePeriod", le32(s + 8));
                d.number("midiUnityNote", le32(s + 12));
                d.number("midiPitchFraction", le32(s + 16));
                d.number("smpteFormat", le32(s + 20));
                d.number("smpteOffset", le32(s + 24));
                uint64_t loops = le32(s + 28);
                d.number("samplerData", le32(s + 32));
                d.beginArray("loops");
                for (uint64_t k = 0; k < loops && 36 + (k + 1) * 24 <= avail; ++k) {
                    uint8_t l[24];
                    in.read(ch.data() + 36 + k * 24, 24, l);
                    c.count();
                    d.beginObject("");
                    d.number("id", le32(l));
                    d.number("type", le32(l + 4));
                    d.number("start", le32(l + 8));
                    d.number("end", le32(l + 12));
                    d.number("fraction", le32(l + 16));
                    d.number("playCount", le32(l + 20));
                    d.end();
                }
                d.end();
                d.end();
            } else if (ch.is("id3 ") || ch.is("ID3 ")) {
                readId3v2(c, ch.data(), ch.data() + avail, c.freshSource("id3v2"));
            }
            if (ch.cut) break;
            at = ch.next();
        }
    };
    walk(walk, 12, end, "");
    if (riffSize && riffSize + 8 != size) {
        if (riffSize + 8 > size)
            c.say("truncated", 4,
                  "The {} header says the file is {,} bytes, and it's {,}: it's cut short",
                  {form, riffSize + 8, size});
        else
            c.say("trailing", riffSize + 8, "{,} bytes after the {} data, from {}",
                  {size - riffSize - 8, form, riffSize + 8});
    }
    c.closeNode();
    d.number("riffSize", riffSize);
    if (!fmt) {
        c.say("noFmt", 12, "No fmt chunk: the stream isn't known");
    } else {
        auto& s = c.streams();
        s.objectAt(fmtAt, fmtSize);
        s.string("kind", "audio");
        if (tag == 0xFFFE) {
            uint8_t g[16];
            in.read(fmtAt + 8 + 24, 16, g);
            s.string("codec", guid(g));
        } else {
            char t[8];
            std::snprintf(t, sizeof t, "0x%04X", tag);
            s.string("codec", t);
        }
        if (const char* nm = waveFormatName(subTag)) s.string("codecName", nm);
        s.number("sampleRate", rate);
        s.number("channels", channels);
        if (tag == 0xFFFE && fmtSize >= 8 + 28) {
            uint8_t m[4];
            in.read(fmtAt + 8 + 20, 4, m);
            s.number("channelMask", le32(m));
        }
        if (bits) s.number("bitsPerSample", bits);
        if (avg) s.number("bitrate", uint64_t{avg} * 8);
        s.end();
        if (!hasData) {
            c.say("noData", 12, "No data chunk: the duration isn't known");
        } else if (dataCut) {
            // The stated size isn't all there: no duration from it
        } else if (sampled(subTag) && block && rate) {
            if (dataSize % block)
                c.say("dataAlign", 0,
                      "The data chunk's {,} bytes aren't a whole number of blocks of {}: the "
                      "duration isn't known",
                      {dataSize, block});
            else
                c.duration(dataSize / block, rate, "samples");
        } else if (hasFact && rate) {
            c.duration(factSamples, rate, "samples");
        }
    }
    // The cue points as chapters, titled by their labels
    for (auto& q : cues) {
        auto& ch = c.chapters();
        ch.objectAt(q.at, 24);
        ch.string("source", "wav:cue");
        ch.number("id", q.id);
        ch.number("start", q.sample);
        ch.string("unit", "samples");
        ch.number("position", q.position);
        ch.string("chunk", q.chunk);
        auto l = labels.find(q.id);
        if (l != labels.end()) ch.string("title", l->second);
        ch.end();
    }
}

} // namespace bineye::media
