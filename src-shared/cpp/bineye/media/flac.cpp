// Parse media's FLAC reader and Vorbis comments (task 157): RFC 9639 (FLAC, 2024-12) for the
// metadata blocks, and the Vorbis I specification's comment header (section 5), which FLAC's
// VORBIS_COMMENT, Ogg Vorbis and Opus's OpusTags (RFC 7845, 5.2) share.
//
// - Every block is listed with its range; STREAMINFO gives the stream and, from its total
//   samples (0: unknown, so absent) and rate, the duration.
// - A picture (PICTURE, or METADATA_BLOCK_PICTURE's base64 in a comment) is a range of the input
//   where its bytes are there plainly; base64 is decoded, at most kMaxDecoded.
// - Comments: every one kept in order, with its range; field names compared case-insensitively
//   as the specification says; the common names are the specification's field names.
#include "media/internal.h"

#include <cctype>
#include <algorithm>
#include <map>

namespace bineye::media {

namespace {

std::string upper(std::string s) {
    for (auto& ch : s) ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
    return s;
}

// Base64 (RFC 4648's alphabet, padding optional): false at a character outside it
bool base64(const std::string& s, uint64_t max, std::string& out) {
    out.clear();
    uint32_t acc = 0;
    int bits = 0;
    for (char ch : s) {
        int v;
        if (ch >= 'A' && ch <= 'Z')
            v = ch - 'A';
        else if (ch >= 'a' && ch <= 'z')
            v = ch - 'a' + 26;
        else if (ch >= '0' && ch <= '9')
            v = ch - '0' + 52;
        else if (ch == '+')
            v = 62;
        else if (ch == '/')
            v = 63;
        else if (ch == '=')
            break;
        else
            return false;
        acc = (acc << 6) | static_cast<uint32_t>(v);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out += static_cast<char>((acc >> bits) & 0xFF);
            if (out.size() > max) return false;
        }
    }
    return true;
}

} // namespace

const char* flacBlockName(int type) {
    static const char* const n[] = {"STREAMINFO",     "PADDING",  "APPLICATION", "SEEKTABLE",
                                    "VORBIS_COMMENT", "CUESHEET", "PICTURE"};
    return type >= 0 && type < 7 ? n[type] : nullptr;
}

FlacInfo flacStreamInfo(const uint8_t* p) {
    FlacInfo f;
    f.minBlock = be16(p);
    f.maxBlock = be16(p + 2);
    f.minFrame = (uint32_t{p[4]} << 16) | (uint32_t{p[5]} << 8) | p[6];
    f.maxFrame = (uint32_t{p[7]} << 16) | (uint32_t{p[8]} << 8) | p[9];
    f.sampleRate = (uint64_t{p[10]} << 12) | (uint64_t{p[11]} << 4) | (p[12] >> 4);
    f.channels = ((p[12] >> 1) & 7) + 1;
    f.bits = (((p[12] & 1) << 4) | (p[13] >> 4)) + 1;
    f.samples = ((uint64_t{p[13]} & 15) << 32) | be32(p + 14);
    f.md5 = hex(p + 18, 16);
    return f;
}

void flacStreamMembers(record::TreeBuilder& b, const FlacInfo& f) {
    b.string("codecName", "FLAC");
    b.number("sampleRate", f.sampleRate);
    b.number("channels", f.channels);
    b.number("bitsPerSample", f.bits);
    b.beginObject("flac");
    b.number("minBlockSize", f.minBlock);
    b.number("maxBlockSize", f.maxBlock);
    b.number("minFrameSize", f.minFrame);
    b.number("maxFrameSize", f.maxFrame);
    b.number("totalSamples", f.samples);
    b.string("md5", f.md5);
    b.end();
}

std::string readVorbisComments(Ctx& c, Src s, const std::string& source) {
    uint8_t n4[4];
    if (!s.read(0, 4, n4)) {
        c.say("vorbisComments", s.at(0), "The Vorbis comments at {} are cut short", {s.at(0)});
        return "";
    }
    uint64_t vlen = le32(n4);
    if (vlen > s.size() - 4) {
        c.say("vorbisComments", s.at(0),
              "The Vorbis comments' vendor string at {} runs past their end", {s.at(0)});
        return "";
    }
    std::string vendor = s.str(4, static_cast<size_t>(vlen));
    if (!record::validUtf8(vendor))
        vendor.clear();
    else
        c.tag(source, "vendor", vendor);
    uint64_t pos = 4 + vlen;
    if (!s.read(pos, 4, n4)) {
        c.say("vorbisComments", s.at(pos), "The Vorbis comments at {} have no count", {s.at(pos)});
        return vendor;
    }
    uint64_t count = le32(n4);
    pos += 4;
    static const char* const common[][2] = {{"TITLE", "title"},         {"ARTIST", "artist"},
                                            {"ALBUM", "album"},         {"DATE", "date"},
                                            {"TRACKNUMBER", "track"},   {"GENRE", "genre"},
                                            {"DESCRIPTION", "comment"}, {"COPYRIGHT", "copyright"}};
    auto& b = c.tagMember(source, "comments", true);
    struct Chapter {
        uint64_t at = 0, size = 0;
        std::string start, title;
        bool hasStart = false, hasTitle = false;
    };
    std::map<std::string, Chapter> chapters;
    for (uint64_t i = 0; i < count; ++i) {
        if (!s.read(pos, 4, n4)) {
            c.say("vorbisComments", s.at(pos), "The Vorbis comment {} of {} at {} is cut short",
                  {i + 1, count, s.at(pos)});
            break;
        }
        c.count();
        uint64_t len = le32(n4);
        if (len > s.size() - pos - 4) {
            c.say("vorbisComments", s.at(pos),
                  "The Vorbis comment {} at {} is {,} bytes long, past the comments' end",
                  {i + 1, s.at(pos), len});
            break;
        }
        uint64_t a = s.at(pos), e = s.at(pos + 4 + len - 1) + 1;
        if (len == 0) e = s.at(pos + 3) + 1;
        // The name is before "=": at most 256 bytes of it are looked at, then the value
        std::string head = s.str(pos + 4, static_cast<size_t>(std::min<uint64_t>(len, 256)));
        size_t eq = head.find('=');
        b.objectAt(a, e - a);
        if (eq == std::string::npos || !isAscii(head.substr(0, eq))) {
            b.null("name");
            b.number("offset", a);
            b.number("size", e - a);
            b.end();
            c.say("vorbisComment", a, "The Vorbis comment at {} has no field name and \"=\"", {a});
            pos += 4 + len;
            continue;
        }
        std::string name = head.substr(0, eq), key = upper(name);
        uint64_t vat = pos + 4 + eq + 1, vlen2 = len - eq - 1;
        b.string("name", name);
        b.number("offset", a);
        b.number("size", e - a);
        if (key == "METADATA_BLOCK_PICTURE") {
            if (vlen2 > (kMaxDecoded / 3 + 1) * 4) {
                b.end();
                c.say("pictureLarge", a,
                      "The picture in the Vorbis comment at {} is {,} bytes of base64: past {,} "
                      "decoded, it isn't kept",
                      {a, vlen2, kMaxDecoded});
            } else {
                std::string text = s.str(vat, static_cast<size_t>(vlen2)), bin;
                b.number("valueSize", vlen2);
                b.end();
                if (!base64(text, kMaxDecoded + 64, bin)) {
                    c.say("base64", a,
                          "The Vorbis comment METADATA_BLOCK_PICTURE at {} isn't base64", {a});
                } else {
                    Piece p;
                    p.bytes = std::move(bin);
                    uint64_t va = s.at(vat);
                    readFlacPicture(c, Src(c.in, p), source, "base64", va,
                                    s.at(vat + vlen2 - 1) + 1 - va);
                }
            }
            pos += 4 + len;
            continue;
        }
        std::string v = s.str(vat, static_cast<size_t>(std::min<uint64_t>(vlen2, kMaxComment)));
        if (vlen2 > kMaxComment)
            c.say("textCut", a,
                  "The Vorbis comment {} is {,} bytes long: the record keeps its first {,}",
                  {name, vlen2, kMaxComment});
        if (record::validUtf8(v)) {
            b.string("value", v);
            for (auto& m : common)
                if (key == m[0] && !v.empty()) c.tagJoin(source, m[1], v);
            // CHAPTERxxx and CHAPTERxxxNAME
            if (key.rfind("CHAPTER", 0) == 0 && key.size() >= 10) {
                std::string num = key.substr(7, 3);
                if (std::all_of(num.begin(), num.end(), ::isdigit)) {
                    std::string rest = key.substr(10);
                    Chapter& ch = chapters[num];
                    if (rest.empty()) {
                        ch.start = v;
                        ch.hasStart = true;
                        ch.at = a;
                        ch.size = e - a;
                    } else if (rest == "NAME") {
                        ch.title = v;
                        ch.hasTitle = true;
                    }
                }
            }
        } else {
            b.null("value");
            b.string("valueHex", hex(v.substr(0, static_cast<size_t>(kMaxHexBytes))));
            b.string("valueError", "notUtf8");
        }
        b.end();
        pos += 4 + len;
    }
    for (auto& [num, ch] : chapters) {
        if (!ch.hasStart) continue;
        auto& cb = c.chapters();
        cb.objectAt(ch.at, ch.size);
        cb.string("source", source + ":CHAPTER");
        cb.string("id", num);
        cb.string("start", ch.start);
        cb.string("unit", "hh:mm:ss.sss");
        if (ch.hasTitle) cb.string("title", ch.title);
        cb.end();
    }
    return vendor;
}

void readFlacPicture(Ctx& c, Src s, const std::string& source, const std::string& decoded,
                     uint64_t encodedAt, uint64_t encodedSize) {
    uint64_t where = decoded.empty() ? s.at(0) : encodedAt;
    auto bad = [&]() {
        c.say("flacPicture", where, "The FLAC picture at {} is cut short or its lengths don't fit",
              {where});
    };
    uint8_t h[8];
    if (!s.read(0, 8, h)) return bad();
    uint64_t type = be32(h), mlen = be32(h + 4);
    if (mlen > s.size() - 8) return bad();
    std::string mime = s.str(8, static_cast<size_t>(std::min<uint64_t>(mlen, kMaxText)));
    uint64_t p = 8 + mlen;
    if (!s.read(p, 4, h)) return bad();
    uint64_t dlen = be32(h);
    if (dlen > s.size() - p - 4) return bad();
    std::string desc = s.str(p + 4, static_cast<size_t>(std::min<uint64_t>(dlen, kMaxText)));
    p += 4 + dlen;
    uint8_t f[20];
    if (!s.read(p, 20, f)) return bad();
    uint64_t len = be32(f + 16);
    p += 20;
    if (len > s.size() - p) return bad();
    std::string how = decoded;
    if (how.empty() && !s.plain(p, len)) how = "pages";
    Ctx::AudioPic* pic;
    if (how.empty()) {
        pic = c.audioPicture(s.at(p), len, source == "flac" ? "flac:PICTURE" : source + ":PICTURE",
                             isAscii(mime) ? mime : "");
    } else {
        if (len > kMaxDecoded) {
            c.say("pictureLarge", where,
                  "The picture at {} is {,} bytes decoded: past {,}, it isn't kept",
                  {where, len, kMaxDecoded});
            return;
        }
        if (how == "pages") {
            encodedAt = s.at(p);
            encodedSize = s.at(p + len - 1) + 1 - encodedAt;
        }
        pic = c.audioPicture(
            encodedAt, encodedSize,
            how == "base64" ? source + ":METADATA_BLOCK_PICTURE" : source + ":PICTURE",
            isAscii(mime) ? mime : "");
        if (pic) {
            pic->decoded = how;
            pic->bytes = s.str(p, static_cast<size_t>(len));
        }
    }
    if (!pic) return;
    pic->type = static_cast<int64_t>(type);
    if (record::validUtf8(desc)) {
        pic->description = desc;
        pic->hasDescription = true;
    }
    pic->hasDims = true;
    pic->width = be32(f);
    pic->height = be32(f + 4);
    pic->depth = be32(f + 8);
    pic->colors = be32(f + 12);
}

void flacBlock(Ctx& c, record::TreeBuilder& b, int type, Src s, uint64_t at,
               const std::string& source) {
    const uint64_t n = s.size();
    switch (type) {
    case 1:
        break;
    case 2: {
        uint8_t id[4];
        if (s.read(0, 4, id)) b.string("application", fourcc(id));
        break;
    }
    case 3:
        b.number("seekPoints", n / 18);
        if (n % 18)
            c.say("seekTable", at, "The SEEKTABLE at {} is {,} bytes long, not a multiple of 18",
                  {at, n});
        break;
    case 4:
        readVorbisComments(c, s, c.freshSource(source));
        break;
    case 5: {
        uint8_t h[396];
        if (!s.read(0, 396, h)) {
            c.say("cuesheet", at, "The CUESHEET at {} is cut short", {at});
            break;
        }
        std::string cat = trimEnd(std::string(reinterpret_cast<char*>(h), 128), false);
        asciiMember(b, "catalog", cat);
        b.number("leadIn", be64(h + 128));
        b.boolean("cd", h[136] & 0x80);
        uint64_t tracks = h[395], p = 396;
        b.beginArray("tracks");
        for (uint64_t t = 0; t < tracks; ++t) {
            uint8_t tr[36];
            if (!s.read(p, 36, tr)) {
                c.say("cuesheet", at, "The CUESHEET at {} is cut short in its track {}",
                      {at, t + 1});
                break;
            }
            c.count();
            uint64_t idx = tr[35], tsize = 36 + idx * 12;
            if (tsize > n - p) {
                c.say("cuesheet", at, "The CUESHEET at {} is cut short in its track {}",
                      {at, t + 1});
                break;
            }
            uint64_t off = be64(tr);
            b.beginObject("");
            b.number("number", tr[8]);
            b.number("offset", off);
            std::string isrc = trimEnd(std::string(reinterpret_cast<char*>(tr + 9), 12), false);
            if (!isrc.empty()) asciiMember(b, "isrc", isrc);
            b.boolean("audio", !(tr[21] & 0x80));
            b.boolean("preEmphasis", tr[21] & 0x40);
            b.beginArray("indices");
            for (uint64_t k = 0; k < idx; ++k) {
                uint8_t ix[12];
                s.read(p + 36 + k * 12, 12, ix);
                b.beginObject("");
                b.number("number", ix[8]);
                b.number("offset", be64(ix));
                b.end();
            }
            b.end();
            b.end();
            // Its tracks as chapters, the lead-out (170 on a CD, 255 else) aside
            if (tr[8] != (h[136] & 0x80 ? 170 : 255)) {
                auto& ch = c.chapters();
                if (s.plain(p, tsize))
                    ch.objectAt(s.at(p), tsize);
                else
                    ch.beginObject("");
                ch.string("source", "flac:CUESHEET");
                ch.number("id", tr[8]);
                ch.number("start", off);
                ch.string("unit", "samples");
                ch.end();
            }
            p += tsize;
        }
        b.end();
        break;
    }
    case 6:
        readFlacPicture(c, s, source == "vorbis" ? "flac" : source, "", 0, 0);
        break;
    default:
        break;
    }
}

void parseFlac(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    uint64_t at = 0;
    uint8_t h[4];
    if (in.read(0, 3, h) && std::memcmp(h, "ID3", 3) == 0) {
        at = readId3v2(c, 0, size, "id3v2");
        c.say("id3Before", 0,
              "An ID3v2 tag before \"fLaC\", which RFC 9639 doesn't have: read, and the FLAC "
              "after it at {}",
              {at});
    }
    if (!in.read(at, 4, h) || std::memcmp(h, "fLaC", 4) != 0) throw MediaError("flacStreamInfo");
    c.node("fLaC", at, 4);
    auto& d = c.details();
    d.number("signature", at);
    d.beginArray("blocks");
    uint64_t p = at + 4;
    bool first = true, last = false;
    FlacInfo info;
    uint64_t infoAt = 0;
    while (!last) {
        if (!in.read(p, 4, h)) {
            if (first) throw MediaError("flacStreamInfo");
            c.say("flacBlock", p, "The FLAC ends at {}, before its last metadata block", {p});
            break;
        }
        c.count();
        last = h[0] & 0x80;
        int type = h[0] & 0x7F;
        uint64_t len = (uint64_t{h[1]} << 16) | (uint64_t{h[2]} << 8) | h[3];
        if (first && (type != 0 || len != 34 || p + 38 > size)) throw MediaError("flacStreamInfo");
        if (type == 127) {
            c.say("flacBlock", p,
                  "The FLAC metadata block at {} has the invalid type 127: the blocks after it "
                  "aren't read",
                  {p});
            break;
        }
        if (len > size - p - 4) {
            c.say("flacBlock", p,
                  "The FLAC metadata block at {} is {,} bytes long, past the file's end", {p, len});
            c.node(flacBlockName(type) ? flacBlockName(type) : "block", p, size - p);
            p = size;
            break;
        }
        const char* name = flacBlockName(type);
        c.node(name ? name : "block", p, len + 4);
        d.objectAt(p, len + 4);
        d.number("type", static_cast<uint64_t>(type));
        if (name) d.string("name", name);
        d.number("offset", p);
        d.number("size", len + 4);
        if (type == 0 && first) {
            uint8_t si[34];
            in.read(p + 4, 34, si);
            info = flacStreamInfo(si);
            infoAt = p;
        } else if (type == 0) {
            c.say("flacBlock", p, "A second STREAMINFO at {}: RFC 9639 allows one", {p});
        } else if (type == 4) {
            Piece pc;
            pc.add(in, p + 4, static_cast<size_t>(len));
            flacBlock(c, d, type, Src(in, pc), p, "vorbis");
        } else {
            flacBlock(c, d, type, Src(in, p + 4, len), p, "vorbis");
        }
        d.end();
        first = false;
        p += 4 + len;
    }
    d.end();
    d.number("audioStart", p);
    if (p < size) {
        uint8_t f[2];
        if (!in.read(p, 2, f) || f[0] != 0xFF || (f[1] & 0xFE) != 0xF8)
            c.say("noFrame", p, "No FLAC frame's sync code at {}, after the metadata blocks", {p});
        c.node("frames", p, size - p);
    }
    auto& s = c.streams();
    s.objectAt(infoAt, 38);
    s.string("kind", "audio");
    s.string("codec", "fLaC");
    flacStreamMembers(s, info);
    s.end();
    if (info.samples && info.sampleRate) c.duration(info.samples, info.sampleRate, "samples");
}

} // namespace bineye::media
