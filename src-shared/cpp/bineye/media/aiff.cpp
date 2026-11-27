// Parse media's AIFF and AIFF-C reader (task 157): Apple's "Audio Interchange File Format: AIFF,
// Version 1.3" (1989-01) and its AIFF-C draft (1991-08), IFF chunks on riff.h's reader with
// big-endian sizes.
//
// - COMM gives the stream: its sample rate is an 80-bit IEEE 754 extended number, read exactly as
//   a rational (its mantissa over a power of two); the duration is its sample frames over it.
// - SSND's sound data is never read. NAME, AUTH, "(c) ", ANNO and COMT are text (ASCII, else its
//   hex with the reason, or in the Text encoding chosen: task 159, MARK's names too); MARK and
//   INST are listed; an ID3 chunk is read by the ID3 reader.
#include "media/internal.h"
#include "media/riff.h"

namespace bineye::media {

namespace {

// An 80-bit extended as num / den exactly; false when it's negative, not finite, or past 64 bits
bool extended(const uint8_t* b, uint64_t& num, uint64_t& den) {
    int exp = ((b[0] & 0x7F) << 8) | b[1];
    uint64_t mant = be64(b + 2);
    if (b[0] & 0x80) return false;
    if (exp == 0x7FFF) return false;
    if (mant == 0) {
        num = 0;
        den = 1;
        return true;
    }
    int e = exp - 16383 - 63;
    while (!(mant & 1) && e < 0) {
        mant >>= 1;
        ++e;
    }
    if (e >= 0) {
        if (e >= 64 || mant > (UINT64_MAX >> e)) return false;
        num = mant << e;
        den = 1;
    } else {
        if (-e > 63) return false;
        num = mant;
        den = uint64_t{1} << -e;
    }
    return true;
}

const char* compressionName(const std::string& t) {
    static const char* const m[][2] = {{"NONE", "PCM"},          {"sowt", "PCM (little-endian)"},
                                       {"twos", "PCM"},          {"fl32", "32-bit float"},
                                       {"FL32", "32-bit float"}, {"fl64", "64-bit float"},
                                       {"FL64", "64-bit float"}, {"alaw", "A-law"},
                                       {"ALAW", "A-law"},        {"ulaw", "µ-law"},
                                       {"ULAW", "µ-law"},        {"ima4", "IMA 4:1"}};
    for (auto& x : m)
        if (t == x[0]) return x[1];
    return nullptr;
}

} // namespace

void parseAiff(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    uint8_t h[12];
    in.read(0, 12, h);
    bool aifc = std::memcmp(h + 8, "AIFC", 4) == 0;
    uint64_t formSize = be32(h + 4);
    auto& d = c.details();
    d.string("formType", aifc ? "AIFC" : "AIFF");
    d.number("formSize", formSize);
    uint64_t end = std::min<uint64_t>(size, formSize + 8);
    if (formSize + 8 > size)
        c.say("truncated", 4,
              "The FORM header says the file is {,} bytes, and it's {,}: it's cut short",
              {formSize + 8, size});
    else if (formSize + 8 < size)
        c.say("trailing", formSize + 8, "{,} bytes after the FORM data, from {}",
              {size - formSize - 8, formSize + 8});
    c.openNode("FORM", 0, end);
    c.node("header", 0, 12);
    const std::string src = "aiff";
    bool comm = false, rateOk = false;
    uint64_t channels = 0, frames = 0, bits = 0, rn = 0, rd = 1, commAt = 0, commSize = 0;
    std::string ctype, cname;
    uint64_t at = 12;
    while (at + 8 <= end) {
        riff::Chunk ch;
        if (!riff::readChunk(in, at, end, true, ch)) break;
        c.count();
        if (ch.cut)
            c.say("chunkCut", at, "The chunk {} at {} is {,} bytes long, past the FORM's end ({})",
                  {ch.name, at, ch.size, end});
        uint64_t avail = ch.cut ? end - ch.data() : ch.size;
        c.node(ch.name, at, ch.span(end));
        if (ch.is("COMM") && !comm) {
            uint8_t f[23];
            if (avail < 18 ||
                !in.read(ch.data(), static_cast<size_t>(std::min<uint64_t>(avail, 23)), f)) {
                c.say("comm", at, "The COMM chunk at {} is too short", {at});
            } else {
                comm = true;
                commAt = at;
                commSize = ch.span(end);
                channels = be16(f);
                frames = be32(f + 2);
                bits = be16(f + 6);
                rateOk = extended(f + 8, rn, rd);
                d.beginObject("comm");
                d.number("channels", channels);
                d.number("sampleFrames", frames);
                d.number("sampleSize", bits);
                d.string("sampleRateHex", hex(f + 8, 10));
                if (rateOk) rateMember(d, "sampleRate", rn, rd);
                if (aifc && avail >= 23) {
                    ctype = fourcc(f + 18);
                    d.string("compressionType", ctype);
                    std::string pn = in.str(
                        ch.data() + 22, static_cast<size_t>(std::min<uint64_t>(avail - 22, 256)));
                    if (!pn.empty()) {
                        size_t len = static_cast<uint8_t>(pn[0]);
                        cname = pn.substr(1, len);
                        asciiMember(d, "compressionName", cname);
                    }
                }
                d.end();
                if (!rateOk)
                    c.say("sampleRate", ch.data() + 8,
                          "The COMM chunk's sample rate at {} isn't a finite positive number "
                          "within 64 bits: the rate and duration aren't given",
                          {ch.data() + 8});
            }
        } else if (ch.is("SSND") && avail >= 8) {
            uint8_t s[8];
            in.read(ch.data(), 8, s);
            d.beginObject("ssnd");
            d.number("offset", be32(s));
            d.number("blockSize", be32(s + 4));
            d.number("dataOffset", ch.data() + 8 + be32(s));
            d.number("dataSize", avail - 8);
            d.end();
        } else if (ch.is("FVER") && avail >= 4) {
            uint8_t v[4];
            in.read(ch.data(), 4, v);
            d.number("formatVersion", be32(v));
        } else if (ch.is("NAME") || ch.is("AUTH") || ch.is("(c) ") || ch.is("ANNO")) {
            std::string v = trimEnd(
                in.str(ch.data(), static_cast<size_t>(std::min<uint64_t>(avail, kMaxComment))),
                false);
            auto& b = c.tagMember(src, "chunks", true);
            b.objectAt(at, ch.span(end));
            b.string("id", ch.name);
            b.number("offset", at);
            b.number("size", ch.span(end));
            // ASCII, or the Text encoding chosen (task 159)
            std::string tv = legacyMember(c, b, "value", v, ch.data(), ch.name + " chunk");
            b.end();
            const char* common = ch.is("NAME")   ? "title"
                                 : ch.is("AUTH") ? "artist"
                                 : ch.is("(c) ") ? "copyright"
                                                 : "comment";
            if (!tv.empty()) c.tag(src, common, tv);
        } else if (ch.is("COMT") && avail >= 2) {
            uint8_t n2[2];
            in.read(ch.data(), 2, n2);
            uint64_t n = be16(n2), p = ch.data() + 2, e = ch.data() + avail;
            auto& b = c.tagMember(src, "comments", true);
            for (uint64_t k = 0; k < n; ++k) {
                uint8_t ct[8];
                if (p + 8 > e || !in.read(p, 8, ct)) break;
                c.count();
                uint64_t len = be16(ct + 6);
                if (len > e - p - 8) {
                    c.say("comt", p, "The COMT comment at {} runs past its chunk", {p});
                    break;
                }
                std::string v =
                    in.str(p + 8, static_cast<size_t>(std::min<uint64_t>(len, kMaxComment)));
                b.objectAt(p, 8 + len);
                b.number("timestamp", be32(ct));
                b.number("marker", be16(ct + 4));
                legacyMember(c, b, "text", v, p + 8, "COMT comment");
                b.end();
                p += 8 + len + (len & 1);
            }
        } else if (ch.is("MARK") && avail >= 2) {
            uint8_t n2[2];
            in.read(ch.data(), 2, n2);
            uint64_t n = be16(n2), p = ch.data() + 2, e = ch.data() + avail;
            d.beginArray("markers");
            for (uint64_t k = 0; k < n; ++k) {
                uint8_t m[7];
                if (p + 7 > e || !in.read(p, 7, m)) break;
                c.count();
                uint64_t len = m[6];
                if (len > e - p - 7) break;
                d.objectAt(p, 7 + len);
                d.number("id", be16(m));
                d.number("position", be32(m + 2));
                legacyMember(c, d, "name", in.str(p + 7, static_cast<size_t>(len)), p + 7,
                             "MARK marker");
                d.end();
                // A pstring is padded to an even length, its count byte included
                p += 7 + len + ((len + 1) & 1);
            }
            d.end();
        } else if (ch.is("INST") && avail >= 20) {
            uint8_t s[20];
            in.read(ch.data(), 20, s);
            d.beginObject("instrument");
            d.integer("baseNote", static_cast<int8_t>(s[0]));
            d.integer("detune", static_cast<int8_t>(s[1]));
            d.integer("lowNote", static_cast<int8_t>(s[2]));
            d.integer("highNote", static_cast<int8_t>(s[3]));
            d.integer("lowVelocity", static_cast<int8_t>(s[4]));
            d.integer("highVelocity", static_cast<int8_t>(s[5]));
            d.integer("gain", static_cast<int16_t>(be16(s + 6)));
            d.end();
        } else if (ch.is("ID3 ") || ch.is("id3 ")) {
            readId3v2(c, ch.data(), ch.data() + avail, c.freshSource("id3v2"));
        }
        if (ch.cut) break;
        at = ch.next();
    }
    c.closeNode();
    if (!comm) {
        c.say("noComm", 12, "No COMM chunk: the stream isn't known");
        return;
    }
    auto& s = c.streams();
    s.objectAt(commAt, commSize);
    s.string("kind", "audio");
    if (aifc) {
        s.string("codec", ctype);
        if (const char* nm = compressionName(ctype)) s.string("codecName", nm);
    } else {
        s.string("codecName", "PCM");
    }
    if (rateOk) rateMember(s, "sampleRate", rn, rd);
    s.number("channels", channels);
    s.number("bitsPerSample", bits);
    s.end();
    // frames / (rn / rd) = frames * rd / rn. A compressed AIFF-C has none (task 158): Apple's
    // writers put packets where the specification says sample frames (an ima4 file's COMM counts
    // its 34-byte packets of 64 frames), so numSampleFrames can't be read as frames exactly. It's
    // kept as stated in comm.sampleFrames
    static const char* const plain[] = {"NONE", "sowt", "twos", "fl32", "FL32",
                                        "fl64", "FL64", "in24", "in32", "raw "};
    bool uncompressed = !aifc;
    for (const char* p : plain) uncompressed = uncompressed || ctype == p;
    uint64_t num;
    if (uncompressed && rateOk && rn && mul64(frames, rd, num)) {
        uint64_t den = rn;
        if (rd != 1) reduce(num, den);
        c.duration(num, den, "samples");
    }
}

} // namespace bineye::media
