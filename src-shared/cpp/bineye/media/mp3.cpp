// Parse media's MP3 reader (task 157): an ID3v2 tag at the start, the MPEG audio frames, and the
// tags at the end (an appended ID3v2.4 with its footer, APEv2, ID3v1), from these public
// documents (ISO/IEC 11172-3 and 13818-3 aren't free; SOURCES.md names them): the frame header's
// fields and tables, Xing's and Info's header, Fraunhofer's VBRI, and LAME's Info tag (rev 1).
//
// - The first frame's header gives the stream; its Xing, Info or VBRI header the frame count and
//   so the duration. Without one, the frames are walked to the audio's end, their 4-byte headers
//   only (frame to frame by each header's size): a header that isn't the stream's, or a frame
//   that runs past the end, loses sync, and the duration is absent with a warning. Never the
//   file's size over a bitrate.
// - The bitrate is the frame header's where every frame states the same; else computed exactly
//   from a byte count and a duration that are both exact; else absent.
#include "media/internal.h"

namespace bineye::media {

bool mpegHeader(const uint8_t* p, MpegHeader& h) {
    if (p[0] != 0xFF || (p[1] & 0xE0) != 0xE0) return false;
    int v = (p[1] >> 3) & 3, l = (p[1] >> 1) & 3;
    int br = p[2] >> 4, sr = (p[2] >> 2) & 3;
    if (v == 1 || l == 0 || br == 15 || sr == 3 || (p[3] & 3) == 2) return false;
    h.version = v == 3 ? 1 : v == 2 ? 2 : 25;
    h.layer = 4 - l;
    static const uint16_t rates[3][3] = {
        {44100, 48000, 32000}, {22050, 24000, 16000}, {11025, 12000, 8000}};
    h.sampleRate = rates[h.version == 1 ? 0 : h.version == 2 ? 1 : 2][sr];
    // kbit/s by version (1, else 2 and 2.5) and layer
    static const uint16_t v1[3][15] = {
        {0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448},
        {0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384},
        {0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320}};
    static const uint16_t v2[2][15] = {
        {0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256},
        {0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160}};
    h.bitrateIndex = br;
    h.bitrate =
        uint32_t{h.version == 1 ? v1[h.layer - 1][br] : v2[h.layer == 1 ? 0 : 1][br]} * 1000;
    h.crc = !(p[1] & 1);
    h.padding = (p[2] >> 1) & 1;
    h.privateBit = p[2] & 1;
    h.mode = p[3] >> 6;
    h.modeExtension = (p[3] >> 4) & 3;
    h.copyright = (p[3] >> 3) & 1;
    h.original = (p[3] >> 2) & 1;
    h.emphasis = p[3] & 3;
    h.samples = h.layer == 1 ? 384 : (h.layer == 3 && h.version != 1) ? 576 : 1152;
    h.frameSize = 0;
    if (h.bitrate) {
        if (h.layer == 1)
            h.frameSize = (12 * h.bitrate / h.sampleRate + h.padding) * 4;
        else
            h.frameSize = h.samples / 8 * h.bitrate / h.sampleRate + h.padding;
    }
    return true;
}

namespace {

const char* modeName(int m) {
    static const char* const n[] = {"stereo", "joint stereo", "dual channel", "single channel"};
    return n[m & 3];
}

std::string codecOf(const MpegHeader& h) {
    std::string v = h.version == 1 ? "MPEG-1" : h.version == 2 ? "MPEG-2" : "MPEG-2.5";
    return v + " Layer " + (h.layer == 1 ? "I" : h.layer == 2 ? "II" : "III");
}

// CRC-16 (x^16 + x^15 + x^2 + 1, reflected, from 0): LAME's tag CRC
uint16_t crc16(const uint8_t* p, size_t n) {
    uint16_t crc = 0;
    for (size_t i = 0; i < n; ++i) {
        crc ^= p[i];
        for (int k = 0; k < 8; ++k)
            crc = (crc & 1) ? static_cast<uint16_t>((crc >> 1) ^ 0xA001)
                            : static_cast<uint16_t>(crc >> 1);
    }
    return crc;
}

void replayGain(record::TreeBuilder& d, const char* name, uint16_t v) {
    d.beginObject(name);
    d.number("name", (v >> 13) & 7);
    d.number("originator", (v >> 10) & 7);
    int64_t adj = v & 0x1FF;
    d.integer("adjustment", (v & 0x200) ? -adj : adj);
    d.end();
}

} // namespace

void parseMp3(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    uint64_t start = 0;
    uint8_t h4[10];
    if (in.read(0, 3, h4) && std::memcmp(h4, "ID3", 3) == 0) start = readId3v2(c, 0, size, "id3v2");
    // The tags at the end, found by their signatures as their specifications place them: ID3v1's
    // 128 bytes last; before it, an APEv2's footer or an ID3v2.4's footer, in either order
    uint64_t end = size;
    bool v1 = false;
    if (size >= start + 128 && in.read(size - 128, 3, h4) && std::memcmp(h4, "TAG", 3) == 0) {
        v1 = true;
        end = size - 128;
    }
    struct Tail {
        bool ape;
        uint64_t footer;
    };
    std::vector<Tail> tails;
    for (int k = 0; k < 4; ++k) {
        uint8_t f[32];
        if (end >= start + 32 && in.read(end - 32, 32, f) && std::memcmp(f, "APETAGEX", 8) == 0) {
            uint64_t sz = le32(f + 12);
            bool hdr = (le32(f + 20) >> 31) & 1;
            uint64_t whole = sz + (hdr ? 32 : 0);
            if (sz < 32 || whole > end - start) break;
            tails.push_back({true, end - 32});
            end -= whole;
        } else if (end >= start + 10 && in.read(end - 10, 10, f) && std::memcmp(f, "3DI", 3) == 0 &&
                   f[3] == 4 && !((f[6] | f[7] | f[8] | f[9]) & 0x80)) {
            uint64_t sz = 20 + ((uint64_t{f[6]} << 21) | (uint64_t{f[7]} << 14) |
                                (uint64_t{f[8]} << 7) | f[9]);
            if (sz > end - start) break;
            tails.push_back({false, end - 10});
            end -= sz;
        } else {
            break;
        }
    }
    auto& d = c.details();
    d.number("audioStart", start);
    d.number("audioEnd", end);
    uint8_t fh[4];
    MpegHeader first;
    if (start + 4 > end || !in.read(start, 4, fh) || !mpegHeader(fh, first)) {
        c.say("noFrame", start,
              "No MPEG audio frame header at {}, where the audio starts: the stream isn't read",
              {start});
    } else {
        d.string("version", first.version == 1 ? "1" : first.version == 2 ? "2" : "2.5");
        d.number("layer", static_cast<uint64_t>(first.layer));
        d.number("firstFrame", start);
        d.number("frameSize", first.frameSize);
        d.string("channelMode", modeName(first.mode));
        if (first.mode == 1) d.number("modeExtension", static_cast<uint64_t>(first.modeExtension));
        d.boolean("crc", first.crc);
        d.boolean("padding", first.padding);
        d.boolean("private", first.privateBit);
        d.boolean("copyright", first.copyright);
        d.boolean("original", first.original);
        static const char* const emph[] = {"none", "50/15 ms", "reserved", "CCIT J.17"};
        d.string("emphasis", emph[first.emphasis]);
        const uint64_t spf = first.samples, sr = first.sampleRate;
        // The frames' node, with Xing's, LAME's or VBRI's inside it
        c.openNode("MPEG audio frames", start, end - start);
        // Xing or Info after the side information (layer III), else VBRI at 32 bytes after the
        // header; a frame of the free format holds neither as far as can be told
        uint64_t side =
            first.version == 1 ? (first.mode == 3 ? 17 : 32) : (first.mode == 3 ? 9 : 17);
        uint64_t frameEnd = first.frameSize ? start + first.frameSize : end;
        std::string encoder;
        bool xing = false, info = false, vbri = false;
        uint64_t tagFrames = 0, tagBytes = 0;
        bool hasFrames = false, hasBytes = false;
        uint8_t x[120];
        uint64_t xa = start + 4 + side;
        if (first.layer == 3 && xa + 8 <= frameEnd && in.read(xa, 8, x) &&
            (std::memcmp(x, "Xing", 4) == 0 || std::memcmp(x, "Info", 4) == 0)) {
            info = x[0] == 'I';
            xing = !info;
            uint32_t flags = be32(x + 4);
            uint64_t p = xa + 8;
            d.beginObject("xing");
            d.string("tag", info ? "Info" : "Xing");
            d.number("offset", xa);
            d.number("flags", flags);
            uint8_t v[4];
            if ((flags & 1) && p + 4 <= frameEnd && in.read(p, 4, v)) {
                tagFrames = be32(v);
                hasFrames = true;
                d.number("frames", tagFrames);
                p += 4;
            }
            if ((flags & 2) && p + 4 <= frameEnd && in.read(p, 4, v)) {
                tagBytes = be32(v);
                hasBytes = true;
                d.number("bytes", tagBytes);
                p += 4;
            }
            if (flags & 4) {
                d.boolean("toc", true);
                p += 100;
            }
            if ((flags & 8) && p + 4 <= frameEnd && in.read(p, 4, v)) {
                d.number("quality", be32(v));
                p += 4;
            }
            d.end();
            c.node(info ? "Info" : "Xing", xa, p - xa);
            // LAME's tag after it: its 36 bytes, its CRC over the frame's first bytes to it
            uint8_t l[36];
            if (p + 36 <= frameEnd && in.read(p, 36, l) &&
                isAscii(std::string(reinterpret_cast<char*>(l), 9)) &&
                ((l[0] >= 'A' && l[0] <= 'Z') || (l[0] >= 'a' && l[0] <= 'z'))) {
                d.beginObject("lame");
                encoder = trimEnd(std::string(reinterpret_cast<char*>(l), 9), true);
                d.string("encoder", encoder);
                d.number("offset", p);
                d.number("revision", l[9] >> 4);
                d.number("vbrMethod", l[9] & 15);
                d.number("lowpass", uint64_t{l[10]} * 100);
                d.number("peak", be32(l + 11));
                replayGain(d, "radioReplayGain", be16(l + 15));
                replayGain(d, "audiophileReplayGain", be16(l + 17));
                d.number("encodingFlags", l[19] >> 4);
                d.number("athType", l[19] & 15);
                d.number("bitrate", l[20]);
                d.number("encoderDelay", (uint64_t{l[21]} << 4) | (l[22] >> 4));
                d.number("encoderPadding", ((uint64_t{l[22]} & 15) << 8) | l[23]);
                d.number("noiseShaping", l[24] & 3);
                d.number("stereoMode", (l[24] >> 2) & 7);
                d.boolean("unwise", (l[24] >> 5) & 1);
                d.number("sourceRate", l[24] >> 6);
                d.integer("mp3Gain", static_cast<int8_t>(l[25]));
                d.number("surround", (be16(l + 26) >> 11) & 7);
                d.number("preset", be16(l + 26) & 0x7FF);
                d.number("musicLength", be32(l + 28));
                d.string("musicCrc", hex(l + 32, 2));
                d.string("tagCrc", hex(l + 34, 2));
                uint64_t n = p + 34 - start;
                std::string head = in.str(start, static_cast<size_t>(n));
                bool ok = head.size() == n && crc16(reinterpret_cast<const uint8_t*>(head.data()),
                                                    head.size()) == be16(l + 34);
                d.boolean("tagCrcValid", ok);
                d.end();
                if (!ok)
                    c.say("lameCrc", p + 34,
                          "The LAME tag's CRC at {} isn't the CRC of the frame's first {} bytes",
                          {p + 34, n});
                c.node("LAME", p, 36);
            }
        } else if (first.layer == 3 && start + 36 + 26 <= frameEnd && in.read(start + 36, 26, x) &&
                   std::memcmp(x, "VBRI", 4) == 0) {
            vbri = true;
            d.beginObject("vbri");
            d.number("offset", start + 36);
            d.number("version", be16(x + 4));
            d.number("delay", be16(x + 6));
            d.number("quality", be16(x + 8));
            tagBytes = be32(x + 10);
            tagFrames = be32(x + 14);
            hasBytes = hasFrames = true;
            d.number("bytes", tagBytes);
            d.number("frames", tagFrames);
            d.number("tocEntries", be16(x + 18));
            d.number("tocScale", be16(x + 20));
            d.number("tocEntrySize", be16(x + 22));
            d.number("tocFramesPerEntry", be16(x + 24));
            d.end();
            c.node("VBRI", start + 36, 26 + uint64_t{be16(x + 18)} * be16(x + 22));
        }
        // The duration and the bitrate
        bool hasRate = false;
        uint64_t rateNum = 0, rateDen = 1;
        if ((xing || info || vbri) && hasFrames) {
            uint64_t samples;
            if (mul64(tagFrames, spf, samples)) c.duration(samples, sr, vbri ? "vbri" : "xing");
            if (info) {
                hasRate = first.bitrate != 0;
                rateNum = first.bitrate;
            } else if (hasBytes && samples) {
                // bytes * 8 / (samples / sr)
                rateNum = tagBytes * 8 * sr;
                rateDen = tagFrames * spf;
                reduce(rateNum, rateDen);
                hasRate = rateDen != 0;
            }
            d.number("frames", tagFrames);
        } else if (!first.frameSize) {
            c.say("freeFormat", start,
                  "The first frame at {} is of the free format, with no Xing or VBRI header: "
                  "its frames can't be walked by their headers, so the duration isn't known",
                  {start});
        } else {
            // The walk: each header only, frame to frame
            uint64_t p = start, frames = 0, bytes = 0;
            bool same = true, lost = false;
            uint32_t br = first.bitrate;
            while (p < end) {
                MpegHeader h;
                uint8_t b[4];
                if (end - p < 4 || !in.read(p, 4, b) || !mpegHeader(b, h) ||
                    !sameStream(h, first) || !h.frameSize) {
                    c.say("sync", p,
                          "Lost sync at {}: no frame header of the stream there, so the duration "
                          "isn't known ({,} frames before it)",
                          {p, frames});
                    lost = true;
                    break;
                }
                if (h.frameSize > end - p) {
                    c.say("frameCut", p,
                          "The frame at {} is {,} bytes long, past the audio's end ({}): it's cut "
                          "short, so the duration isn't known",
                          {p, h.frameSize, end});
                    lost = true;
                    break;
                }
                c.count();
                if (h.bitrate != br) same = false;
                ++frames;
                bytes += h.frameSize;
                p += h.frameSize;
            }
            d.number("frames", frames);
            if (!lost) {
                c.duration(frames * spf, sr, "frames");
                if (same) {
                    hasRate = true;
                    rateNum = br;
                } else if (frames) {
                    rateNum = bytes * 8 * sr;
                    rateDen = frames * spf;
                    reduce(rateNum, rateDen);
                    hasRate = true;
                }
            }
        }
        c.closeNode();
        auto& s = c.streams();
        s.objectAt(start, first.frameSize ? std::min<uint64_t>(first.frameSize, end - start) : 4);
        s.string("kind", "audio");
        s.string("codec", codecOf(first));
        s.string("codecName", first.layer == 3 ? "MP3" : first.layer == 2 ? "MP2" : "MP1");
        s.number("sampleRate", sr);
        s.number("channels", first.mode == 3 ? 1 : 2);
        if (hasRate) rateMember(s, "bitrate", rateNum, rateDen);
        if (!encoder.empty()) s.string("encoder", encoder);
        s.end();
    }
    // The tags at the end, in the file's order
    for (size_t k = tails.size(); k-- > 0;) {
        if (tails[k].ape)
            readApe(c, tails[k].footer, start);
        else
            readId3v2Footer(c, tails[k].footer, start);
    }
    if (v1) readId3v1(c, size - 128);
}

} // namespace bineye::media
