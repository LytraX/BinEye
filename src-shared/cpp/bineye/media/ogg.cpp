// Parse media's Ogg reader (task 157): RFC 3533 (the Ogg encapsulation, 2003-05) for the pages,
// the Vorbis I specification for Vorbis's identification and comment headers, RFC 7845 (Ogg Opus,
// 2016-04) for OpusHead and OpusTags, and FLAC's Ogg mapping (RFC 9639, 10.1).
//
// - The pages are walked from the start, each read whole and its CRC checked, until every
//   logical stream (by serial number; their first pages come first, RFC 3533 section 4) has its
//   header packets read: a packet over pages is joined in memory, at most kMaxDecoded, its bytes'
//   ranges kept. A codec this reader doesn't read is listed by its first packet's signature.
// - The duration: each stream's last page's granule position, found by searching back from the
//   file's end within one page's greatest size (65,307 bytes), over the stream's rate (Opus: less
//   its pre-skip, at 48 kHz). A last page that isn't whole, or a stream with no page there, has
//   no duration, with a warning. The pages between are never read.
#include "media/internal.h"

#include <algorithm>
#include <cctype>
#include <memory>

namespace bineye::media {

namespace {

uint32_t oggCrc(const uint8_t* p, size_t n) {
    // x^32 + x^26 + ... (0x04C11DB7), not reflected, from 0, the CRC field read as 0
    uint32_t crc = 0;
    for (size_t i = 0; i < n; ++i) {
        uint8_t b = (i >= 22 && i < 26) ? 0 : p[i];
        crc ^= uint32_t{b} << 24;
        for (int k = 0; k < 8; ++k) crc = (crc & 0x80000000u) ? (crc << 1) ^ 0x04C11DB7u : crc << 1;
    }
    return crc;
}

struct Page {
    uint64_t at = 0, size = 0, dataAt = 0;
    uint8_t type = 0;
    uint64_t granule = 0;
    uint32_t serial = 0, seq = 0;
    std::vector<uint8_t> lacing;
};

// A whole page at the start of `p` (n bytes there): false when it isn't one, cut, or its CRC is
// wrong (`why`)
bool pageAt(const uint8_t* p, size_t n, uint64_t at, Page& pg, const char*& why) {
    why = "cut";
    if (n < 27) return false;
    if (std::memcmp(p, "OggS", 4) != 0 || p[4] != 0) {
        why = "header";
        return false;
    }
    size_t segs = p[26];
    if (n < 27 + segs) return false;
    size_t data = 0;
    for (size_t i = 0; i < segs; ++i) data += p[27 + i];
    size_t total = 27 + segs + data;
    if (n < total) return false;
    if (oggCrc(p, total) != le32(p + 22)) {
        why = "crc";
        return false;
    }
    pg.at = at;
    pg.size = total;
    pg.dataAt = at + 27 + segs;
    pg.type = p[5];
    pg.granule = le64(p + 6);
    pg.serial = le32(p + 14);
    pg.seq = le32(p + 18);
    pg.lacing.assign(p + 27, p + 27 + segs);
    return true;
}

enum Codec : uint8_t { Other, Vorbis, Opus, Flac };

struct Stream {
    uint32_t serial = 0;
    uint64_t bosAt = 0, bosSize = 0;
    Codec codec = Other;
    std::string sig, sigHex, kind, name;
    int packets = 0;
    bool done = false, open = false;
    Piece cur;
    // Vorbis
    uint32_t vVersion = 0;
    int32_t brMax = 0, brNom = 0, brMin = 0;
    uint32_t bs0 = 0, bs1 = 0;
    // Opus
    uint32_t oVersion = 0, preSkip = 0, inputRate = 0, family = 0, streamCount = 0, coupled = 0;
    int32_t gain = 0;
    std::vector<uint8_t> mapping;
    bool hasMapping = false;
    // FLAC
    FlacInfo flac;
    uint32_t major = 0, minor = 0, headers = 0;
    std::unique_ptr<record::TreeBuilder> blocks;
    uint64_t channels = 0, rate = 0;
    std::string vendor;
    bool hasGranule = false, eos = false;
    uint64_t granule = 0;
    bool hasDuration = false;
    uint64_t dNum = 0, dDen = 1;
};

// a/b < c/d, exactly (128-bit products)
bool less(uint64_t a, uint64_t b, uint64_t c, uint64_t d) {
    auto mul = [](uint64_t x, uint64_t y, uint64_t& hi, uint64_t& lo) {
        uint64_t xl = x & 0xFFFFFFFF, xh = x >> 32, yl = y & 0xFFFFFFFF, yh = y >> 32;
        uint64_t ll = xl * yl, lh = xl * yh, hl = xh * yl, hh = xh * yh;
        uint64_t mid = (ll >> 32) + (lh & 0xFFFFFFFF) + (hl & 0xFFFFFFFF);
        lo = (mid << 32) | (ll & 0xFFFFFFFF);
        hi = hh + (lh >> 32) + (hl >> 32) + (mid >> 32);
    };
    uint64_t h1, l1, h2, l2;
    mul(a, d, h1, l1);
    mul(c, b, h2, l2);
    return h1 < h2 || (h1 == h2 && l1 < l2);
}

class Ogg {
public:
    explicit Ogg(Ctx& c) : c_(c) {}
    void run();

private:
    Stream* find(uint32_t serial) {
        for (auto& s : streams_)
            if (s->serial == serial) return s.get();
        return nullptr;
    }
    void packet(Stream& s);
    void writeStream(Stream& s);

    Ctx& c_;
    std::vector<std::unique_ptr<Stream>> streams_;
};

void Ogg::packet(Stream& s) {
    const std::string& p = s.cur.bytes;
    Src src(c_.in, s.cur);
    uint64_t at = s.cur.at(0);
    int k = s.packets++;
    if (k == 0) {
        s.sigHex = hex(reinterpret_cast<const uint8_t*>(p.data()), std::min<size_t>(p.size(), 8));
        size_t i = 0;
        if (!p.empty() && !std::isalnum(static_cast<unsigned char>(p[0]))) i = 1;
        while (i < p.size() && s.sig.size() < 8 && std::isalnum(static_cast<unsigned char>(p[i])))
            s.sig += p[i++];
        auto u8 = [&](size_t o) { return static_cast<uint8_t>(p[o]); };
        auto l32 = [&](size_t o) { return le32(reinterpret_cast<const uint8_t*>(p.data()) + o); };
        auto l16 = [&](size_t o) { return le16(reinterpret_cast<const uint8_t*>(p.data()) + o); };
        if (p.size() >= 30 && p.compare(0, 7, "\x01vorbis") == 0) {
            s.codec = Vorbis;
            s.kind = "audio";
            s.name = "Vorbis";
            s.vVersion = l32(7);
            s.channels = u8(11);
            s.rate = l32(12);
            s.brMax = static_cast<int32_t>(l32(16));
            s.brNom = static_cast<int32_t>(l32(20));
            s.brMin = static_cast<int32_t>(l32(24));
            s.bs0 = 1u << (u8(28) & 15);
            s.bs1 = 1u << (u8(28) >> 4);
        } else if (p.size() >= 19 && p.compare(0, 8, "OpusHead") == 0) {
            s.codec = Opus;
            s.kind = "audio";
            s.name = "Opus";
            s.oVersion = u8(8);
            s.channels = u8(9);
            s.preSkip = l16(10);
            s.inputRate = l32(12);
            s.gain = static_cast<int16_t>(l16(16));
            s.family = u8(18);
            s.rate = 48000;
            if (s.family != 0 && p.size() >= 21 + s.channels) {
                s.hasMapping = true;
                s.streamCount = u8(19);
                s.coupled = u8(20);
                s.mapping.assign(p.begin() + 21,
                                 p.begin() + 21 + static_cast<std::ptrdiff_t>(s.channels));
            }
            s.done = false;
        } else if (p.size() >= 51 &&
                   p.compare(0, 5,
                             "\x7F"
                             "FLAC") == 0 &&
                   p.compare(9, 4, "fLaC") == 0 && (u8(13) & 0x7F) == 0) {
            s.codec = Flac;
            s.kind = "audio";
            s.name = "FLAC";
            s.major = u8(5);
            s.minor = u8(6);
            s.headers = be16(reinterpret_cast<const uint8_t*>(p.data()) + 7);
            s.flac = flacStreamInfo(reinterpret_cast<const uint8_t*>(p.data()) + 17);
            s.rate = s.flac.sampleRate;
            s.channels = s.flac.channels;
            s.blocks = std::make_unique<record::TreeBuilder>(c_.rec);
            s.blocks->beginDetached("blocks", true);
            if (s.headers == 0 && (u8(13) & 0x80)) s.done = true;
        } else {
            // Named by its signature only, never read
            static const char* const known[][3] = {
                {"theora", "Theora", "video"},   {"Speex", "Speex", "audio"},
                {"fishead", "Ogg Skeleton", ""}, {"kate", "Kate", "text"},
                {"OVP80", "VP8", "video"},       {"CELT", "CELT", "audio"}};
            for (auto& kn : known)
                if (s.sig == kn[0]) {
                    s.name = kn[1];
                    s.kind = kn[2];
                }
            s.done = true;
        }
        return;
    }
    if (s.codec == Vorbis) {
        if (p.size() >= 7 && p.compare(0, 7, "\x03vorbis") == 0) {
            s.vendor = readVorbisComments(c_, src.sub(7, p.size() - 7), c_.freshSource("vorbis"));
        } else {
            c_.say("oggHeader", at,
                   "The Vorbis stream's second packet at {} isn't its comment header", {at});
        }
        s.done = true;
    } else if (s.codec == Opus) {
        if (p.size() >= 8 && p.compare(0, 8, "OpusTags") == 0) {
            s.vendor = readVorbisComments(c_, src.sub(8, p.size() - 8), c_.freshSource("vorbis"));
        } else {
            c_.say("oggHeader", at, "The Opus stream's second packet at {} isn't OpusTags", {at});
        }
        s.done = true;
    } else if (s.codec == Flac) {
        uint8_t h[4];
        if (!src.read(0, 4, h)) {
            s.done = true;
            return;
        }
        int type = h[0] & 0x7F;
        uint64_t len = (uint64_t{h[1]} << 16) | (uint64_t{h[2]} << 8) | h[3];
        if (len > p.size() - 4) {
            c_.say("flacBlock", at, "The FLAC metadata block at {} is longer than its packet",
                   {at});
            s.done = true;
            return;
        }
        auto& b = *s.blocks;
        b.objectAt(at, src.at(3 + len) + 1 - at);
        b.number("type", static_cast<uint64_t>(type));
        if (const char* nm = flacBlockName(type)) b.string("name", nm);
        b.number("offset", at);
        b.number("size", len + 4);
        flacBlock(c_, b, type, src.sub(4, len), at, "vorbis");
        b.end();
        if ((h[0] & 0x80) || (s.headers && static_cast<uint32_t>(k) >= s.headers)) s.done = true;
    }
}

void Ogg::run() {
    Bytes& in = c_.in;
    const uint64_t size = in.size();
    uint64_t at = 0;
    bool firstPage = true, bosOver = false;
    uint64_t pages = 0;
    std::vector<uint8_t> buf;
    while (at < size) {
        // A page: its header, its lacing values, then all of it (for the CRC and its packets)
        uint8_t h[27];
        size_t n = static_cast<size_t>(std::min<uint64_t>(size - at, 27));
        Page pg;
        const char* why = "cut";
        bool ok = false;
        if (in.read(at, n, h) && n == 27 && std::memcmp(h, "OggS", 4) == 0 && h[4] == 0) {
            uint64_t want = 27 + uint64_t{h[26]};
            buf.resize(static_cast<size_t>(std::min<uint64_t>(want, size - at)));
            std::memcpy(buf.data(), h, 27);
            if (buf.size() > 27) in.read(at + 27, buf.size() - 27, buf.data() + 27);
            if (buf.size() == want) {
                uint64_t data = 0;
                for (size_t i = 0; i < h[26]; ++i) data += buf[27 + i];
                uint64_t total = std::min<uint64_t>(want + data, size - at);
                buf.resize(static_cast<size_t>(total));
                if (total > want)
                    in.read(at + want, static_cast<size_t>(total - want), buf.data() + want);
            }
            ok = pageAt(buf.data(), buf.size(), at, pg, why);
        } else {
            why = n < 27 ? "cut" : "header";
        }
        if (!ok) {
            if (firstPage) throw MediaError("oggPage");
            c_.say("oggPage", at, "No whole Ogg page at {} ({}): the pages after it aren't read",
                   {at, std::string(why) == "crc"   ? "its CRC is wrong"
                        : std::string(why) == "cut" ? "it's cut short"
                                                    : "no OggS, version 0"});
            break;
        }
        c_.count();
        ++pages;
        firstPage = false;
        c_.node("page", at, pg.size);
        Stream* s = find(pg.serial);
        if (pg.type & 2) {
            if (bosOver || s) {
                c_.say("oggBos", at,
                       "A first page (stream {}) at {} after other streams' pages: a chained "
                       "stream, not read",
                       {pg.serial, at});
                at += pg.size;
                break;
            }
            streams_.push_back(std::make_unique<Stream>());
            s = streams_.back().get();
            s->serial = pg.serial;
            s->bosAt = at;
            s->bosSize = pg.size;
        } else {
            bosOver = true;
        }
        if (s && !s->done) {
            if ((pg.type & 1) && !s->open && !pg.lacing.empty())
                c_.say("oggContinued", at,
                       "The page at {} continues a packet whose start wasn't read", {at});
            uint64_t off = 27 + pg.lacing.size();
            bool skipFirst = (pg.type & 1) && !s->open;
            for (size_t i = 0; i < pg.lacing.size() && !s->done;) {
                // A run of segments to the packet's end on this page (a value under 255)
                size_t j = i;
                uint64_t len = 0;
                while (j < pg.lacing.size()) {
                    len += pg.lacing[j];
                    if (pg.lacing[j++] < 255) break;
                }
                bool ends = pg.lacing[j - 1] < 255;
                if (!skipFirst) {
                    if (s->cur.bytes.size() + len > kMaxDecoded) {
                        c_.say("oggPacketLarge", at,
                               "A header packet of stream {} is over {,} bytes: it isn't read",
                               {pg.serial, kMaxDecoded});
                        s->done = true;
                        break;
                    }
                    size_t was = s->cur.bytes.size();
                    s->cur.bytes.append(reinterpret_cast<const char*>(buf.data() + off),
                                        static_cast<size_t>(len));
                    if (len) s->cur.runs.push_back({was, at + off});
                    s->open = true;
                    if (ends) {
                        packet(*s);
                        s->cur = Piece();
                        s->open = false;
                    }
                }
                if (ends) skipFirst = false;
                off += len;
                i = j;
            }
        }
        at += pg.size;
        if (bosOver &&
            std::all_of(streams_.begin(), streams_.end(), [](auto& x) { return x->done; }))
            break;
    }
    const uint64_t headerEnd = at;
    if (headerEnd < size) c_.node("pages", headerEnd, size - headerEnd);
    // The last pages: searched back from the end within one page's greatest size
    uint64_t w = std::min<uint64_t>(size, kMaxOggPage);
    std::vector<uint8_t> tail(static_cast<size_t>(w));
    in.read(size - w, tail.size(), tail.data());
    std::vector<Page> last;
    for (size_t i = tail.size(); i-- > 0;) {
        if (i + 4 > tail.size() || tail[i] != 'O' || std::memcmp(&tail[i], "OggS", 4) != 0)
            continue;
        Page pg;
        const char* why;
        if (pageAt(tail.data() + i, tail.size() - i, size - w + i, pg, why)) last.push_back(pg);
    }
    bool whole = !last.empty() && last.front().at + last.front().size == size;
    if (!whole)
        c_.say("oggEnd", size,
               "The file doesn't end with a whole Ogg page: it's cut short, so the durations "
               "aren't known");
    bool chained = false;
    for (auto& pg : last)
        if (!find(pg.serial)) chained = true;
    if (chained)
        c_.say("oggChained", size - w,
               "A page near the end belongs to a stream that doesn't start at the file's start: "
               "a chained file, whose later streams aren't read");
    for (auto& sp : streams_) {
        Stream& s = *sp;
        if (!whole) break;
        for (auto& pg : last) {
            if (pg.serial != s.serial || pg.granule == UINT64_MAX) continue;
            s.hasGranule = true;
            s.granule = pg.granule;
            s.eos = pg.type & 4;
            break;
        }
        if (!s.hasGranule) {
            if (s.codec != Other)
                c_.say("oggGranule", size - w,
                       "No page of stream {} with a granule position in the last {,} bytes: its "
                       "duration isn't known",
                       {s.serial, w});
            continue;
        }
        if (s.codec == Opus) {
            if (s.granule >= s.preSkip) {
                s.hasDuration = true;
                s.dNum = s.granule - s.preSkip;
                s.dDen = 48000;
            } else {
                c_.say("opusGranule", size - w,
                       "The Opus stream {}'s last granule position is less than its pre-skip",
                       {s.serial});
            }
        } else if ((s.codec == Vorbis || s.codec == Flac) && s.rate) {
            s.hasDuration = true;
            s.dNum = s.granule;
            s.dDen = s.rate;
        }
    }
    // The file's duration: its longest stream's, when every stream of a known codec has one
    bool all = true, any = false;
    uint64_t bn = 0, bd = 1;
    for (auto& s : streams_) {
        if (s->codec == Other) continue;
        if (!s->hasDuration) {
            all = false;
            continue;
        }
        if (!any || less(bn, bd, s->dNum, s->dDen)) {
            bn = s->dNum;
            bd = s->dDen;
        }
        any = true;
    }
    if (all && any) c_.duration(bn, bd, "granule");
    auto& d = c_.details();
    d.number("streams", streams_.size());
    d.number("pagesRead", pages);
    d.number("headerEnd", headerEnd);
    for (auto& s : streams_) writeStream(*s);
}

void Ogg::writeStream(Stream& s) {
    auto& b = c_.streams();
    b.objectAt(s.bosAt, s.bosSize);
    if (!s.kind.empty()) b.string("kind", s.kind);
    b.string("codec", s.sig);
    if (s.codec == Flac) {
        flacStreamMembers(b, s.flac);
    } else {
        if (!s.name.empty()) b.string("codecName", s.name);
        if (s.rate) b.number("sampleRate", s.rate);
        if (s.codec != Other) b.number("channels", s.channels);
    }
    if (!s.vendor.empty()) b.string("encoder", s.vendor);
    b.number("serial", s.serial);
    b.string("signatureHex", s.sigHex);
    if (s.hasDuration) rationalMember(b, "duration", s.dNum, s.dDen);
    if (s.hasGranule) {
        b.number("lastGranule", s.granule);
        b.boolean("lastPageEos", s.eos);
    }
    if (s.codec == Vorbis) {
        b.beginObject("vorbis");
        b.number("version", s.vVersion);
        if (s.brMax > 0) b.integer("bitrateMaximum", s.brMax);
        if (s.brNom > 0) b.integer("bitrateNominal", s.brNom);
        if (s.brMin > 0) b.integer("bitrateMinimum", s.brMin);
        b.number("blocksize0", s.bs0);
        b.number("blocksize1", s.bs1);
        b.end();
    } else if (s.codec == Opus) {
        b.beginObject("opus");
        b.number("version", s.oVersion);
        b.number("preSkip", s.preSkip);
        b.number("inputSampleRate", s.inputRate);
        b.integer("outputGain", s.gain);
        b.number("mappingFamily", s.family);
        if (s.hasMapping) {
            b.number("streamCount", s.streamCount);
            b.number("coupledCount", s.coupled);
            b.beginArray("channelMapping");
            for (uint8_t m : s.mapping) b.number("", m);
            b.end();
        }
        b.end();
    } else if (s.codec == Flac) {
        b.beginObject("oggMapping");
        b.number("major", s.major);
        b.number("minor", s.minor);
        b.number("headerPackets", s.headers);
        b.end();
        s.blocks->end();
        b.attach(s.blocks->item());
    }
    b.end();
}

} // namespace

void parseOgg(Ctx& c) {
    Ogg o(c);
    o.run();
}

} // namespace bineye::media
