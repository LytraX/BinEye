// Parse media's FLV reader (task 158): Adobe's "Video File Format Specification, Version 10.1"
// (Annex E: the FLV header, the tags, AUDIODATA's and VIDEODATA's first bytes, SCRIPTDATA) and
// Adobe's "Action Message Format -- AMF 0" (2007) for onMetaData's values.
//
// - The header, then the tags from DataOffset, each skipped by its DataSize: the first script tag
//   whose name is onMetaData is read, and the first audio and video tags' codec bytes (with AAC's
//   AudioSpecificConfig and AVC's configuration record when that tag is the sequence header). The
//   walk stops once it has them (as the header's flags say), or after kMaxTags tags: the tags
//   after them are never walked.
// - **The duration** is onMetaData's duration, a double of seconds: the muxer's claim, as stated
//   (durationFrom "onMetaData"), as the exact fraction the double is.
#include "media/internal.h"

namespace bineye::media {

namespace {

// The tags walked at most, looking for the first script, audio and video tags
constexpr int kMaxTags = 64;

const char* soundFormatName(uint32_t f) {
    static const char* const n[] = {"Linear PCM (platform endian)",
                                    "ADPCM",
                                    "MP3",
                                    "Linear PCM (little-endian)",
                                    "Nellymoser (16 kHz mono)",
                                    "Nellymoser (8 kHz mono)",
                                    "Nellymoser",
                                    "G.711 A-law",
                                    "G.711 \xC2\xB5-law",
                                    nullptr,
                                    "AAC",
                                    "Speex",
                                    nullptr,
                                    nullptr,
                                    "MP3 (8 kHz)",
                                    "Device-specific"};
    return f < 16 ? n[f] : nullptr;
}

const char* videoCodecName(uint32_t c) {
    switch (c) {
    case 1:
        return "JPEG";
    case 2:
        return "Sorenson H.263";
    case 3:
        return "Screen video";
    case 4:
        return "On2 VP6";
    case 5:
        return "On2 VP6 with alpha";
    case 6:
        return "Screen video 2";
    case 7:
        return "H.264/AVC";
    }
    return nullptr;
}

class Amf {
public:
    Amf(Ctx& c, uint64_t end) : c_(c), in_(c.in), end_(end) {}
    // A value at `at` into `b` as `name` (b null: read past, not written): where the next starts,
    // or 0 when it can't be read
    uint64_t value(record::TreeBuilder* b, std::string_view name, uint64_t at, int depth);
    // An object's properties at `at` into the open object `b`, to its end marker
    uint64_t members(record::TreeBuilder* b, uint64_t at, int depth, bool top);
    // A UI16-counted string at `at` (UI32 when `longer`): false when it isn't all there
    bool str(uint64_t& at, std::string& out, bool longer = false);
    // The top-level object's duration, when it states one as a number
    bool hasDuration = false;
    double duration = 0;

private:
    Ctx& c_;
    Bytes& in_;
    uint64_t end_;
};

bool Amf::str(uint64_t& at, std::string& out, bool longer) {
    uint8_t l[4];
    size_t n = longer ? 4 : 2;
    if (at + n > end_ || !in_.read(at, n, l)) return false;
    uint64_t len = longer ? be32(l) : be16(l);
    at += n;
    if (len > end_ - at) return false;
    out = in_.str(at, static_cast<size_t>(std::min<uint64_t>(len, kMaxComment)));
    at += len;
    return true;
}

uint64_t Amf::members(record::TreeBuilder* b, uint64_t at, int depth, bool top) {
    std::vector<std::string> names;
    for (;;) {
        std::string key;
        if (!str(at, key)) return 0;
        if (key.empty()) {
            // The end marker, 09
            uint8_t m;
            if (at >= end_ || !in_.read(at, 1, &m) || m != 9) return 0;
            return at + 1;
        }
        c_.count();
        bool dup = std::find(names.begin(), names.end(), key) != names.end();
        bool keep = b && !dup && record::validUtf8(key);
        if (b && !keep)
            // A record's names are UTF-8 and each once: its value is read past, not kept
            c_.say("amfName", at,
                   "onMetaData has a name before {} that's there twice or isn't UTF-8: its value "
                   "isn't kept",
                   {at});
        if (keep) names.push_back(key);
        uint8_t t;
        if (top && keep && key == "duration" && at < end_ && in_.read(at, 1, &t) && t == 0) {
            uint8_t v[8];
            if (at + 9 <= end_ && in_.read(at + 1, 8, v)) {
                uint64_t bits = be64(v);
                std::memcpy(&duration, &bits, 8);
                hasDuration = true;
            }
        }
        uint64_t next = value(keep ? b : nullptr, key, at, depth + 1);
        if (!next) return 0;
        at = next;
    }
}

uint64_t Amf::value(record::TreeBuilder* b, std::string_view name, uint64_t at, int depth) {
    uint8_t t;
    if (at >= end_ || !in_.read(at, 1, &t)) return 0;
    ++at;
    if (depth > kMaxBoxDepth) {
        c_.say("amfDepth", at, "onMetaData nests more than {} deep at {}: it isn't read further",
               {kMaxBoxDepth, at});
        return 0;
    }
    switch (t) {
    case 0: { // number
        uint8_t v[8];
        if (at + 8 > end_ || !in_.read(at, 8, v)) return 0;
        uint64_t bits = be64(v);
        double d;
        std::memcpy(&d, &bits, 8);
        std::string j = jsonDouble(d);
        if (b && j.empty())
            b->null(name);
        else if (b)
            b->numberText(name, j, false);
        return at + 8;
    }
    case 1: { // boolean
        uint8_t v;
        if (at >= end_ || !in_.read(at, 1, &v)) return 0;
        if (b) b->boolean(name, v != 0);
        return at + 1;
    }
    case 2:
    case 12:
    case 15: { // string, long string, XML document
        std::string s;
        if (!str(at, s, t != 2)) return 0;
        if (b && record::validUtf8(s))
            b->string(name, s);
        else if (b)
            b->null(name);
        return at;
    }
    case 3:
    case 16: { // object, typed object (its class name first)
        if (t == 16) {
            std::string cls;
            if (!str(at, cls)) return 0;
        }
        if (b) b->beginObject(name);
        uint64_t next = members(b, at, depth, false);
        if (b) b->end();
        return next;
    }
    case 8: { // ECMA array: a count (approximate, by the specification), then properties
        if (at + 4 > end_) return 0;
        if (b) b->beginObject(name);
        uint64_t next = members(b, at + 4, depth, false);
        if (b) b->end();
        return next;
    }
    case 10: { // strict array
        uint8_t l[4];
        if (at + 4 > end_ || !in_.read(at, 4, l)) return 0;
        uint64_t n = be32(l);
        at += 4;
        if (b) b->beginArray(name);
        for (uint64_t k = 0; k < n && at; ++k) {
            c_.count();
            at = value(b, "", at, depth + 1);
        }
        if (b) b->end();
        return at;
    }
    case 11: { // date: milliseconds since 1970 (a double), a time zone (SI16, reserved)
        uint8_t v[10];
        if (at + 10 > end_ || !in_.read(at, 10, v)) return 0;
        if (!b) return at + 10;
        uint64_t bits = be64(v);
        double ms;
        std::memcpy(&ms, &bits, 8);
        b->beginObject(name);
        std::string j = jsonDouble(ms);
        if (j.empty())
            b->null("milliseconds");
        else
            b->numberText("milliseconds", j, false);
        if (ms == ms && ms > -1e17 && ms < 1e17 &&
            ms == static_cast<double>(static_cast<int64_t>(ms))) {
            int64_t m = static_cast<int64_t>(ms);
            int64_t sec = m >= 0 ? m / 1000 : (m - 999) / 1000;
            std::string iso = isoDate(sec, static_cast<uint32_t>((m - sec * 1000) * 1000000));
            if (!iso.empty()) b->string("date", iso);
        }
        b->integer("timeZone", static_cast<int16_t>(be16(v + 8)));
        b->end();
        return at + 10;
    }
    case 5: // null
    case 6: // undefined
        if (b) b->null(name);
        return at;
    case 7: { // reference
        uint8_t v[2];
        if (at + 2 > end_ || !in_.read(at, 2, v)) return 0;
        if (b) {
            b->beginObject(name);
            b->number("reference", be16(v));
            b->end();
        }
        return at + 2;
    }
    }
    c_.say("amfType", at - 1,
           "onMetaData has a value of type {} at {}, which AMF 0 doesn't define or this reader "
           "doesn't read: what follows isn't read",
           {t, at - 1});
    return 0;
}

} // namespace

void parseFlv(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    auto& d = c.details();
    uint8_t h[9] = {};
    if (!in.read(0, std::min<uint64_t>(size, 9), h) || size < 9) {
        c.say("truncated", 0, "The FLV ends inside its 9-byte header");
        c.node("header", 0, size);
        return;
    }
    uint64_t dataOffset = be32(h + 5);
    bool audio = h[4] & 4, video = h[4] & 1;
    d.beginObject("header");
    d.number("version", h[3]);
    d.boolean("audio", audio);
    d.boolean("video", video);
    d.number("dataOffset", dataOffset);
    d.end();
    c.node("header", 0, std::min<uint64_t>(dataOffset, size));
    if (dataOffset < 9)
        c.say("dataOffset", 5, "The header's DataOffset is {}, less than its 9 bytes",
              {dataOffset});
    uint64_t at = std::max<uint64_t>(dataOffset, 9) + 4; // PreviousTagSize0
    bool script = false, gotAudio = false, gotVideo = false;
    int tags = 0;
    uint64_t walked = 0;
    while (at + 11 <= size && tags < kMaxTags) {
        uint8_t t[11];
        in.read(at, 11, t);
        c.count();
        ++tags;
        uint32_t type = t[0] & 0x1F;
        uint64_t n = (uint64_t{t[1]} << 16) | (uint64_t{t[2]} << 8) | t[3];
        uint32_t ts =
            (uint32_t{t[7]} << 24) | (uint32_t{t[4]} << 16) | (uint32_t{t[5]} << 8) | t[6];
        uint64_t data = at + 11, end = data + n;
        bool cut = end > size;
        if (cut) end = size;
        const char* what = type == 8    ? "audio tag"
                           : type == 9  ? "video tag"
                           : type == 18 ? "script tag"
                                        : "tag";
        c.node(what, at, std::min<uint64_t>(end + 4, size) - at);
        walked = std::min<uint64_t>(end + 4, size);
        if (t[0] & 0x20) {
            // An encrypted (filtered) tag: its data isn't the codec's
        } else if (type == 18 && !script) {
            Amf amf(c, end);
            uint64_t p = data;
            std::string name;
            uint8_t k;
            if (p < end && in.read(p, 1, &k) && k == 2 && (++p, amf.str(p, name)) &&
                name == "onMetaData") {
                script = true;
                auto& m = c.tagMember("flv", "onMetaData", false);
                // Its value: an ECMA array (or an object) of the muxer's properties
                uint8_t vt;
                bool ok = false;
                if (p < end && in.read(p, 1, &vt) && (vt == 8 || vt == 3) &&
                    (vt == 3 || p + 5 <= end))
                    ok = amf.members(&m, vt == 8 ? p + 5 : p + 1, 1, true) != 0;
                if (!ok)
                    c.say("amfCut", data,
                          "The onMetaData tag at {} ends before its values do: what's before the "
                          "end is kept",
                          {at});
                if (amf.hasDuration && amf.duration >= 0) {
                    uint64_t num, den;
                    if (exactRatio(amf.duration, 1, 1, num, den))
                        c.duration(num, den, "onMetaData");
                }
            }
        } else if (type == 8 && !gotAudio && n >= 1) {
            gotAudio = true;
            uint8_t a[4] = {};
            in.read(data, static_cast<size_t>(std::min<uint64_t>(n, 4)), a);
            uint32_t fmt = a[0] >> 4, rate = (a[0] >> 2) & 3, bits = (a[0] >> 1) & 1,
                     stereo = a[0] & 1;
            auto& s = c.streams();
            s.objectAt(at, end - at);
            s.string("kind", "audio");
            s.number("codec", fmt);
            if (const char* nm = soundFormatName(fmt)) s.string("codecName", nm);
            // AAC's sequence header: its AudioSpecificConfig states the rate and channels
            if (fmt == 10 && n >= 4 && a[1] == 0) {
                uint32_t aot = a[2] >> 3, fi = ((a[2] & 7) << 1) | (a[3] >> 7),
                         ch = (a[3] >> 3) & 15;
                static const uint32_t f[] = {96000, 88200, 64000, 48000, 44100, 32000, 24000,
                                             22050, 16000, 12000, 11025, 8000,  7350};
                if (fi < 13) s.number("sampleRate", f[fi]);
                if (ch) s.number("channels", ch);
                s.beginObject("audioSpecificConfig");
                s.number("audioObjectType", aot);
                s.number("samplingFrequencyIndex", fi);
                s.number("channelConfiguration", ch);
                s.end();
            }
            s.beginObject("flv");
            s.number("soundFormat", fmt);
            static const char* rates[] = {"5.5 kHz", "11 kHz", "22 kHz", "44 kHz"};
            s.number("soundRate", rate);
            s.string("soundRateName", rates[rate]);
            s.number("soundSize", bits ? 16 : 8);
            s.string("soundType", stereo ? "stereo" : "mono");
            if (fmt == 10 && n >= 2) s.number("aacPacketType", a[1]);
            s.number("timestamp", ts);
            s.end();
            s.end();
        } else if (type == 9 && !gotVideo && n >= 1) {
            gotVideo = true;
            uint8_t v[9] = {};
            in.read(data, static_cast<size_t>(std::min<uint64_t>(n, 9)), v);
            uint32_t frame = v[0] >> 4, codec = v[0] & 15;
            auto& s = c.streams();
            s.objectAt(at, end - at);
            s.string("kind", "video");
            s.number("codec", codec);
            if (const char* nm = videoCodecName(codec)) s.string("codecName", nm);
            // AVC's sequence header: its AVCDecoderConfigurationRecord's profile and level
            if (codec == 7 && n >= 9 && v[1] == 0 && v[5] == 1) {
                static const char* x = "0123456789ABCDEF";
                std::string cs = "avc1.";
                for (int i = 6; i < 9; ++i) {
                    cs += x[v[i] >> 4];
                    cs += x[v[i] & 15];
                }
                s.string("codecs", cs);
            }
            s.beginObject("flv");
            s.number("codecId", codec);
            s.number("frameType", frame);
            static const char* frames[] = {nullptr,
                                           "key frame",
                                           "inter frame",
                                           "disposable inter frame",
                                           "generated key frame",
                                           "video info/command frame"};
            if (frame < 6 && frames[frame]) s.string("frameTypeName", frames[frame]);
            if (codec == 7 && n >= 2) s.number("avcPacketType", v[1]);
            s.number("timestamp", ts);
            s.end();
            s.end();
        }
        if (cut) {
            c.say("tagCut", at, "The {} at {} is {,} bytes long, past the file's end",
                  {what, at, n});
            break;
        }
        if (script && (gotAudio || !audio) && (gotVideo || !video)) break;
        at = end + 4;
    }
    d.number("tagsWalked", static_cast<uint64_t>(tags));
    if (walked < size) d.number("notWalkedFrom", walked);
    if (!script) c.say("noMetaData", 0, "No onMetaData script tag among the first tags");
}

} // namespace bineye::media
