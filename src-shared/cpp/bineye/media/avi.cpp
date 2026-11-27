// Parse media's AVI reader (task 158): Microsoft's "AVI RIFF File Reference" (the main and stream
// headers, BITMAPINFOHEADER, WAVEFORMATEX), OpenDML's "AVI File Format Extensions" 1.02 (odml's
// dmlh, the indx super-indexes, the AVIX RIFFs, vprp), on riff.h's chunk reader.
//
// - hdrl is read: avih, each strl (strh, strf, strn, vprp, indx), and odml's dmlh. LIST INFO's
//   chunks go to tags["riff"] as in WAV. INFO's text and strn's name are in the Text encoding
//   chosen, when one is (task 159).
// - **movi and idx1 are skipped by their sizes, never read**, and so are the AVIX RIFFs after the
//   first (each listed by its offset and size): a 1 GiB AVI is a few hundred bytes read.
// - **The duration** is the total frames times avih's dwMicroSecPerFrame, exactly: dmlh's total
//   frames (OpenDML's, the whole file's) when there's one, else avih's (the first RIFF's).
// - **A stream's rate** is strh's dwRate / dwScale (reduced), its length dwLength in those units,
//   so its duration dwLength × dwScale / dwRate: all as stated.
#include "media/internal.h"
#include "media/riff.h"

namespace bineye::media {

const char* videoCodecName(const std::string& f) {
    static const char* const m[][2] = {
        {"H264", "H.264/AVC"},
        {"h264", "H.264/AVC"},
        {"X264", "H.264/AVC"},
        {"x264", "H.264/AVC"},
        {"avc1", "H.264/AVC"},
        {"AVC1", "H.264/AVC"},
        {"HEVC", "H.265/HEVC"},
        {"hev1", "H.265/HEVC"},
        {"XVID", "MPEG-4 Visual (Xvid)"},
        {"xvid", "MPEG-4 Visual (Xvid)"},
        {"DIVX", "MPEG-4 Visual (DivX)"},
        {"divx", "MPEG-4 Visual (DivX)"},
        {"DX50", "MPEG-4 Visual (DivX 5)"},
        {"FMP4", "MPEG-4 Visual"},
        {"MP4V", "MPEG-4 Visual"},
        {"mp4v", "MPEG-4 Visual"},
        {"DIV3", "Microsoft MPEG-4 v3"},
        {"MP43", "Microsoft MPEG-4 v3"},
        {"MJPG", "Motion JPEG"},
        {"mjpg", "Motion JPEG"},
        {"dvsd", "DV"},
        {"DVSD", "DV"},
        {"MPG2", "MPEG-2 Video"},
        {"mpg2", "MPEG-2 Video"},
        {"VP80", "VP8"},
        {"VP90", "VP9"},
        {"AV01", "AV1"},
        {"FFV1", "FFV1"},
        {"HFYU", "HuffYUV"},
        {"cvid", "Cinepak"},
        {"CVID", "Cinepak"},
        {"IV50", "Indeo 5"},
        {"MSVC", "Microsoft Video 1"},
        {"WMV1", "Windows Media Video 7"},
        {"WMV2", "Windows Media Video 8"},
        {"WMV3", "Windows Media Video 9"},
        // Task 161: ASF's
        {"WVC1", "VC-1"},
        {"WMVA", "VC-1 (WMVA)"},
        {"MP42", "Microsoft MPEG-4 v2"},
        {"MP4S", "Microsoft MPEG-4 (ISO)"},
        {"M4S2", "Microsoft MPEG-4 (ISO)"},
        {"UYVY", "Uncompressed YUV 4:2:2"},
        {"YUY2", "Uncompressed YUV 4:2:2"},
        {"NV12", "Uncompressed YUV 4:2:0"},
        {"I420", "Uncompressed YUV 4:2:0"},
        {"YV12", "Uncompressed YUV 4:2:0"},
        {"0x00000000", "Uncompressed RGB"},
    };
    for (auto& x : m)
        if (f == x[0]) return x[1];
    return nullptr;
}

namespace {

const char* streamKind(const std::string& t) {
    if (t == "vids") return "video";
    if (t == "auds") return "audio";
    if (t == "txts") return "text";
    if (t == "mids") return "midi";
    return nullptr;
}

struct Strl {
    uint64_t at = 0, size = 0;
    bool strh = false;
    std::string type, handler;
    uint32_t flags = 0, priority = 0, language = 0, initial = 0, scale = 0, rate = 0, start = 0,
             length = 0, buffer = 0, quality = 0, sampleSize = 0;
    int16_t frame[4] = {};
    bool bih = false;
    int32_t width = 0, height = 0;
    uint32_t bihSize = 0, planes = 0, bits = 0, sizeImage = 0;
    std::string compression;
    bool wfx = false;
    uint32_t tag = 0, channels = 0, rateHz = 0, avgBytes = 0, align = 0, wbits = 0;
    bool name = false;
    std::string nameText;
    bool vprp = false;
    uint32_t vFormat = 0, vStandard = 0, vRefresh = 0, vHTotal = 0, vVTotal = 0, vAspect = 0,
             vWidth = 0, vHeight = 0, vFields = 0;
    bool indx = false;
    uint32_t ixLongs = 0, ixSub = 0, ixType = 0, ixEntries = 0;
    std::string ixChunk;
};

} // namespace

void parseAvi(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    auto& d = c.details();
    uint8_t h[12];
    in.read(0, 12, h);
    uint64_t riffSize = le32(h + 4);
    uint64_t end = std::min<uint64_t>(size, riffSize + 8);
    if (riffSize + 8 > size)
        c.say("truncated", 4,
              "The RIFF header says the file is {,} bytes, and it's {,}: it's cut "
              "short",
              {riffSize + 8, size});
    c.openNode("RIFF AVI ", 0, end);
    c.node("header", 0, 12);
    bool avih = false, dmlh = false;
    uint32_t usPerFrame = 0, totalFrames = 0, dmlFrames = 0;
    std::vector<Strl> strls;
    const std::string src = "riff";
    // Walks chunks in [from, to), `list` the LIST's type they're in
    auto walk = [&](auto& self, uint64_t from, uint64_t to, const std::string& list,
                    int depth) -> void {
        uint64_t at = from;
        while (at + 8 <= to) {
            riff::Chunk ch;
            if (!riff::readChunk(in, at, to, false, ch)) break;
            c.count();
            if (ch.cut)
                c.say("chunkCut", at,
                      "The chunk {} at {} is {,} bytes long, past the end of what holds it ({})",
                      {ch.name, at, ch.size, to});
            uint64_t avail = ch.cut ? to - ch.data() : ch.size;
            if (ch.is("LIST") && avail >= 4) {
                uint8_t t[4];
                in.read(ch.data(), 4, t);
                std::string type = fourcc(t);
                if (type == "movi") {
                    // The media data: its size, never its chunks
                    c.node("LIST movi", at, ch.span(to));
                    if (list.empty()) {
                        d.beginObject("movi");
                        d.number("offset", at);
                        d.number("size", ch.span(to));
                        d.end();
                    }
                } else {
                    c.openNode("LIST " + type, at, ch.span(to));
                    if (type == "strl") {
                        strls.emplace_back();
                        strls.back().at = at;
                        strls.back().size = ch.span(to);
                    }
                    if (depth < 4) self(self, ch.data() + 4, ch.data() + avail, type, depth + 1);
                    c.closeNode();
                }
            } else {
                c.node(ch.name, at, ch.span(to));
            }
            auto bytes = [&](size_t n, uint8_t* b) {
                return avail >= n && in.read(ch.data(), n, b);
            };
            if (list == "hdrl" && ch.is("avih")) {
                uint8_t b[40];
                if (bytes(40, b)) {
                    avih = true;
                    usPerFrame = le32(b);
                    totalFrames = le32(b + 16);
                    d.beginObject("avih");
                    d.number("microSecPerFrame", usPerFrame);
                    d.number("maxBytesPerSec", le32(b + 4));
                    d.number("paddingGranularity", le32(b + 8));
                    d.number("flags", le32(b + 12));
                    d.boolean("hasIndex", le32(b + 12) & 0x10);
                    d.boolean("interleaved", le32(b + 12) & 0x100);
                    d.number("totalFrames", totalFrames);
                    d.number("initialFrames", le32(b + 20));
                    d.number("streams", le32(b + 24));
                    d.number("suggestedBufferSize", le32(b + 28));
                    d.number("width", le32(b + 32));
                    d.number("height", le32(b + 36));
                    d.end();
                }
            } else if (list == "strl" && !strls.empty()) {
                Strl& s = strls.back();
                if (ch.is("strh") && !s.strh) {
                    uint8_t b[56] = {};
                    if (avail >= 48 &&
                        in.read(ch.data(), static_cast<size_t>(std::min<uint64_t>(avail, 56)), b)) {
                        s.strh = true;
                        s.type = fourcc(b);
                        s.handler = fourcc(b + 4);
                        s.flags = le32(b + 8);
                        s.priority = le16(b + 12);
                        s.language = le16(b + 14);
                        s.initial = le32(b + 16);
                        s.scale = le32(b + 20);
                        s.rate = le32(b + 24);
                        s.start = le32(b + 28);
                        s.length = le32(b + 32);
                        s.buffer = le32(b + 36);
                        s.quality = le32(b + 40);
                        s.sampleSize = le32(b + 44);
                        for (int k = 0; k < 4; ++k)
                            s.frame[k] = static_cast<int16_t>(le16(b + 48 + 2 * k));
                    }
                } else if (ch.is("strf") && s.strh) {
                    if (s.type == "vids") {
                        uint8_t b[40];
                        if (bytes(40, b)) {
                            s.bih = true;
                            s.bihSize = le32(b);
                            s.width = static_cast<int32_t>(le32(b + 4));
                            s.height = static_cast<int32_t>(le32(b + 8));
                            s.planes = le16(b + 12);
                            s.bits = le16(b + 14);
                            s.compression = fourcc(b + 16);
                            s.sizeImage = le32(b + 20);
                        }
                    } else if (s.type == "auds") {
                        uint8_t b[16];
                        if (bytes(16, b)) {
                            s.wfx = true;
                            s.tag = le16(b);
                            s.channels = le16(b + 2);
                            s.rateHz = le32(b + 4);
                            s.avgBytes = le32(b + 8);
                            s.align = le16(b + 12);
                            s.wbits = le16(b + 14);
                        }
                    }
                } else if (ch.is("strn")) {
                    std::string v = trimEnd(
                        in.str(ch.data(), static_cast<size_t>(std::min<uint64_t>(avail, kMaxText))),
                        false);
                    s.name = true;
                    // Its encoding isn't stated: UTF-8 when it's valid, or the Text encoding
                    // chosen (task 159)
                    s.nameText = c.legacyOn() ? c.legacy(v, ch.data(), "strn chunk") : v;
                } else if (ch.is("vprp")) {
                    uint8_t b[36];
                    if (bytes(36, b)) {
                        s.vprp = true;
                        s.vFormat = le32(b);
                        s.vStandard = le32(b + 4);
                        s.vRefresh = le32(b + 8);
                        s.vHTotal = le32(b + 12);
                        s.vVTotal = le32(b + 16);
                        s.vAspect = le32(b + 20);
                        s.vWidth = le32(b + 24);
                        s.vHeight = le32(b + 28);
                        s.vFields = le32(b + 32);
                    }
                } else if (ch.is("indx")) {
                    uint8_t b[12];
                    if (bytes(12, b)) {
                        s.indx = true;
                        s.ixLongs = le16(b);
                        s.ixSub = b[2];
                        s.ixType = b[3];
                        s.ixEntries = le32(b + 4);
                        s.ixChunk = fourcc(b + 8);
                    }
                }
            } else if (list == "odml" && ch.is("dmlh")) {
                uint8_t b[4];
                if (bytes(4, b)) {
                    dmlh = true;
                    dmlFrames = le32(b);
                    d.beginObject("odml");
                    d.number("totalFrames", dmlFrames);
                    d.end();
                }
            } else if (list == "INFO") {
                std::string v = trimEnd(
                    in.str(ch.data(), static_cast<size_t>(std::min<uint64_t>(avail, kMaxText))),
                    false);
                auto& b = c.tagMember(src, "chunks", true);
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
                    if (ch.name == m[0] && !tv.empty()) c.tag(src, m[1], tv);
            } else if (list.empty() && ch.is("idx1")) {
                d.beginObject("idx1");
                d.number("offset", at);
                d.number("size", ch.span(to));
                // Its entries are 16 bytes each, as stated by its size (never read)
                d.number("entries", ch.size / 16);
                d.end();
            }
            if (ch.cut) break;
            at = ch.next();
        }
    };
    walk(walk, 12, end, "", 0);
    c.closeNode();
    // The OpenDML extension RIFFs after the first: listed by their offset and size, skipped
    uint64_t at = (riffSize + 8 + (riffSize & 1));
    std::vector<std::pair<uint64_t, uint64_t>> avix;
    while (at + 12 <= size) {
        riff::Chunk ch;
        if (!riff::readChunk(in, at, size, false, ch)) break;
        c.count();
        uint8_t t[4];
        in.read(ch.data(), 4, t);
        if (!ch.is("RIFF") || std::memcmp(t, "AVIX", 4) != 0) {
            c.say("trailing", at, "{,} bytes after the RIFF data, from {}, aren't an AVIX RIFF",
                  {size - at, at});
            break;
        }
        c.node("RIFF AVIX", at, ch.span(size));
        avix.push_back({at, ch.span(size)});
        if (ch.cut) {
            c.say("chunkCut", at, "The AVIX RIFF at {} is {,} bytes long, past the file's end",
                  {at, ch.size});
            break;
        }
        at = ch.next();
    }
    if (!avix.empty()) {
        d.beginArray("avix");
        for (auto& x : avix) {
            d.objectAt(x.first, x.second);
            d.number("offset", x.first);
            d.number("size", x.second);
            d.end();
        }
        d.end();
    }
    if (!avih) c.say("noAvih", 12, "No avih header: the file's frames aren't known");
    // The streams
    for (auto& s : strls) {
        auto& b = c.streams();
        b.objectAt(s.at, s.size);
        if (s.strh) {
            if (const char* k = streamKind(s.type))
                b.string("kind", k);
            else
                b.string("kind", s.type);
        }
        if (s.bih) {
            b.string("codec", s.compression);
            if (const char* n = videoCodecName(s.compression)) b.string("codecName", n);
            b.number("width", static_cast<uint64_t>(s.width < 0 ? -int64_t{s.width} : s.width));
            b.number("height", static_cast<uint64_t>(s.height < 0 ? -int64_t{s.height} : s.height));
            b.number("bitsPerPixel", s.bits);
        } else if (s.wfx) {
            b.string("codec", "0x" + hex(std::string{static_cast<char>(s.tag >> 8),
                                                     static_cast<char>(s.tag & 0xFF)}));
            if (const char* n = waveFormatName(s.tag)) b.string("codecName", n);
            b.number("sampleRate", s.rateHz);
            b.number("channels", s.channels);
            if (s.wbits) b.number("bitsPerSample", s.wbits);
            if (s.avgBytes) b.number("bitrate", uint64_t{s.avgBytes} * 8);
        }
        if (s.strh && s.scale && s.rate) {
            uint64_t num = s.rate, den = s.scale;
            reduce(num, den);
            rateMember(b, s.type == "vids" ? "frameRate" : "rate", num, den);
            if (s.type == "vids") b.number("frameCount", s.length);
            uint64_t dn;
            if (mul64(s.length, s.scale, dn)) rationalMember(b, "duration", dn, s.rate);
        }
        if (s.name && record::validUtf8(s.nameText)) b.string("name", s.nameText);
        if (s.strh) {
            b.beginObject("strh");
            b.string("type", s.type);
            b.string("handler", s.handler);
            b.number("flags", s.flags);
            b.number("priority", s.priority);
            b.number("language", s.language);
            b.number("initialFrames", s.initial);
            b.number("scale", s.scale);
            b.number("rate", s.rate);
            b.number("start", s.start);
            b.number("length", s.length);
            b.number("suggestedBufferSize", s.buffer);
            b.number("quality", s.quality);
            b.number("sampleSize", s.sampleSize);
            b.beginArray("frame");
            for (int k = 0; k < 4; ++k) b.integer("", s.frame[k]);
            b.end();
            b.end();
        }
        if (s.bih) {
            b.beginObject("bitmapInfoHeader");
            b.number("size", s.bihSize);
            b.integer("width", s.width);
            b.integer("height", s.height);
            b.number("planes", s.planes);
            b.number("bitCount", s.bits);
            b.string("compression", s.compression);
            b.number("sizeImage", s.sizeImage);
            b.end();
        }
        if (s.wfx) {
            b.beginObject("waveFormatEx");
            b.number("formatTag", s.tag);
            b.number("channels", s.channels);
            b.number("samplesPerSec", s.rateHz);
            b.number("avgBytesPerSec", s.avgBytes);
            b.number("blockAlign", s.align);
            b.number("bitsPerSample", s.wbits);
            b.end();
        }
        if (s.vprp) {
            b.beginObject("vprp");
            b.number("videoFormatToken", s.vFormat);
            b.number("videoStandard", s.vStandard);
            b.number("verticalRefreshRate", s.vRefresh);
            b.number("hTotalInT", s.vHTotal);
            b.number("vTotalInLines", s.vVTotal);
            b.number("frameAspectX", s.vAspect >> 16);
            b.number("frameAspectY", s.vAspect & 0xFFFF);
            b.number("frameWidthInPixels", s.vWidth);
            b.number("frameHeightInLines", s.vHeight);
            b.number("fieldsPerFrame", s.vFields);
            b.end();
        }
        if (s.indx) {
            b.beginObject("indx");
            b.number("longsPerEntry", s.ixLongs);
            b.number("indexSubType", s.ixSub);
            b.number("indexType", s.ixType);
            b.number("entriesInUse", s.ixEntries);
            b.string("chunkId", s.ixChunk);
            b.end();
        }
        b.end();
    }
    // The duration: total frames × µs a frame, exactly
    uint32_t frames = dmlh ? dmlFrames : totalFrames;
    uint64_t num;
    if (avih && usPerFrame && frames && mul64(frames, usPerFrame, num))
        c.duration(num, 1000000, dmlh ? "dmlh" : "avih");
}

} // namespace bineye::media
