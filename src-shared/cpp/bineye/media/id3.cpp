// Parse media's ID3 and APE tags (task 157): ID3v2.2, 2.3 and 2.4 (id3.org's "ID3 tag version 2"
// of 1998-03-26, "ID3 tag version 2.3.0" of 1999-02-03, "ID3 tag version 2.4.0 - Main Structure"
// and "- Native Frames" of 2000-11-01), ID3v1 and v1.1, and APEv2 (and v1) at a file's end.
//
// - Every frame is kept, with its range in the input, beside the common names the specifications
//   map; a frame this reader doesn't read is kept as its range.
// - An unsynchronised tag (2.2, 2.3: the whole tag; 2.4: frame by frame) is decoded in memory, at
//   most kMaxDecoded; a frame's range is its encoded bytes in the input. A compressed frame (2.3,
//   2.4) is inflated, at most kMaxDecoded. A picture whose bytes aren't plain in the input is
//   decoded, and says how.
// - Text is decoded by its encoding byte (ISO-8859-1, UTF-16 with its BOM, UTF-16BE, UTF-8);
//   2.4's NUL-separated values are each kept; 2.2's and 2.3's text after a NUL is ignored, as
//   their specifications say.
#include "media/internal.h"

#include <algorithm>
#include <cctype>

namespace bineye::media {

namespace {

uint32_t syncsafe(const uint8_t* p) {
    return (uint32_t{p[0]} << 21) | (uint32_t{p[1]} << 14) | (uint32_t{p[2]} << 7) | p[3];
}
bool isSyncsafe(const uint8_t* p) {
    return !((p[0] | p[1] | p[2] | p[3]) & 0x80);
}

// Removes the 00 after each FF (unsynchronisation), into `out` from position `outAt` of a piece
// whose input offset for raw[0] is `base`: a new run after each removal
void unsync(const std::string& raw, uint64_t base, Piece& out) {
    out.runs.push_back({out.bytes.size(), base});
    for (size_t i = 0; i < raw.size(); ++i) {
        out.bytes += raw[i];
        if (static_cast<uint8_t>(raw[i]) == 0xFF && i + 1 < raw.size() && raw[i + 1] == 0) {
            ++i;
            out.runs.push_back({out.bytes.size(), base + i + 1});
        }
    }
}

std::string deunsync(const std::string& raw) {
    std::string out;
    out.reserve(raw.size());
    for (size_t i = 0; i < raw.size(); ++i) {
        out += raw[i];
        if (static_cast<uint8_t>(raw[i]) == 0xFF && i + 1 < raw.size() && raw[i + 1] == 0) ++i;
    }
    return out;
}

const char* encodingName(int e) {
    static const char* const n[] = {"ISO-8859-1", "UTF-16", "UTF-16BE", "UTF-8"};
    return e >= 0 && e < 4 ? n[e] : nullptr;
}

// The end of a string from `pos` in `d` by its encoding's terminator (one NUL, or two on an even
// boundary for UTF-16), npos when there's none
size_t terminator(int enc, const std::string& d, size_t pos) {
    if (enc == 1 || enc == 2) {
        for (size_t i = pos; i + 1 < d.size(); i += 2)
            if (d[i] == 0 && d[i + 1] == 0) return i;
        return std::string::npos;
    }
    size_t z = d.find('\0', pos);
    return z;
}
size_t termWidth(int enc) {
    return enc == 1 || enc == 2 ? 2 : 1;
}

// Task 159: where an encoding-0 string's bytes are (the frame's Src and its text `d`, which the
// string views), for the chosen Text encoding's warnings
struct Legacy {
    Ctx* c = nullptr;
    const Src* src = nullptr;
    const std::string* d = nullptr;
    std::string field;
};

// One string in an encoding to UTF-8; `order` keeps a UTF-16 BOM's byte order for the strings
// after it (2.4: all strings of a frame have one byte order). False with `why`. Encoding 0 is
// ISO-8859-1, or the Text encoding chosen (task 159) when `lg` says where its bytes are
bool decode(int enc, std::string_view s, std::string& out, int& order, std::string& why,
            const Legacy* lg = nullptr) {
    switch (enc) {
    case 0:
        if (lg && lg->c && lg->c->legacyOn() && lg->d) {
            uint64_t pos = static_cast<uint64_t>(s.data() - lg->d->data());
            out = lg->c->legacy(s, lg->src ? lg->src->at(pos) : 0, lg->field, lg->src, pos);
        } else {
            out = latin1(s);
        }
        return true;
    case 3:
        if (!record::validUtf8(s)) {
            why = "notUtf8";
            return false;
        }
        out = std::string(s);
        return true;
    case 2:
        if (!utf16(s, true, out)) {
            why = "notUtf16";
            return false;
        }
        return true;
    case 1: {
        if (s.size() >= 2) {
            auto a = static_cast<uint8_t>(s[0]), b = static_cast<uint8_t>(s[1]);
            if (a == 0xFF && b == 0xFE) {
                order = 1;
                s.remove_prefix(2);
            } else if (a == 0xFE && b == 0xFF) {
                order = 2;
                s.remove_prefix(2);
            }
        }
        if (s.empty()) {
            out.clear();
            return true;
        }
        if (order == 0) {
            why = "noBom";
            return false;
        }
        if (!utf16(s, order == 2, out)) {
            why = "notUtf16";
            return false;
        }
        return true;
    }
    }
    why = "encoding";
    return false;
}

// The common names the specifications map: 2.3's and 2.4's frame ids (2.2's are mapped to them)
const char* commonName(const std::string& id, int version) {
    static const char* const map[][2] = {
        {"TIT2", "title"},    {"TPE1", "artist"},  {"TALB", "album"},
        {"TRCK", "track"},    {"TPOS", "disc"},    {"TCON", "genre"},
        {"TCOM", "composer"}, {"TSSE", "encoder"}, {"TCOP", "copyright"}};
    for (auto& m : map)
        if (id == m[0]) return m[1];
    if (id == (version == 4 ? "TDRC" : "TYER")) return "date";
    return nullptr;
}

// 2.2's three-letter ids for the frames read here, as 2.3's
const char* v22(const std::string& id) {
    static const char* const map[][2] = {
        {"TT2", "TIT2"}, {"TP1", "TPE1"}, {"TP2", "TPE2"}, {"TAL", "TALB"}, {"TYE", "TYER"},
        {"TRK", "TRCK"}, {"TPA", "TPOS"}, {"TCO", "TCON"}, {"TCM", "TCOM"}, {"TSS", "TSSE"},
        {"TEN", "TENC"}, {"TCR", "TCOP"}, {"TLE", "TLEN"}, {"TXX", "TXXX"}, {"WXX", "WXXX"},
        {"COM", "COMM"}, {"ULT", "USLT"}, {"PIC", "APIC"}, {"UFI", "UFID"}, {"GEO", "GEOB"}};
    for (auto& m : map)
        if (id == m[0]) return m[1];
    return nullptr;
}

class Id3 {
public:
    Id3(Ctx& c, std::string source) : c_(c), source_(std::move(source)) {}

    uint64_t read(uint64_t at, uint64_t limit);

private:
    struct Frame {
        std::string id;   // as stored
        std::string kind; // 2.3's id it's read as (2.2's mapped), or id
        uint64_t start = 0, end = 0;
        uint32_t flags = 0;
    };
    // Frames in `s` from `pos`; `depth` 1 inside CHAP and CTOC
    void frames(Src s, uint64_t pos, record::TreeBuilder& b, int depth, std::string* title);
    void content(const Frame& f, Src s, const std::string& decodedHow, record::TreeBuilder& b,
                 int depth, std::string* title);
    // The values of a text frame: true when they decode
    bool texts(int enc, const std::string& d, size_t pos, std::vector<std::string>& out,
               std::string& why);
    void textMembers(record::TreeBuilder& b, int enc, const std::string& d, size_t pos,
                     std::vector<std::string>* keep);

    Ctx& c_;
    std::string source_;
    Legacy lg_; // the frame being read (task 159)
    int version_ = 3;
    uint64_t tagAt_ = 0;
    bool tagUnsync_ = false, tagUnsyncV4_ = false;
};

bool Id3::texts(int enc, const std::string& d, size_t pos, std::vector<std::string>& out,
                std::string& why) {
    out.clear();
    int order = enc == 2 ? 2 : 0;
    while (pos <= d.size()) {
        size_t t = terminator(enc, d, pos);
        size_t end = t == std::string::npos ? d.size() : t;
        std::string v;
        lg_.d = &d;
        if (!decode(enc, std::string_view(d).substr(pos, end - pos), v, order, why, &lg_))
            return false;
        out.push_back(std::move(v));
        if (t == std::string::npos) break;
        pos = t + termWidth(enc);
        // 2.2 and 2.3: what follows a NUL is ignored; 2.4: a trailing NUL ends the last value
        if (version_ < 4 || pos >= d.size()) break;
    }
    return true;
}

void Id3::textMembers(record::TreeBuilder& b, int enc, const std::string& d, size_t pos,
                      std::vector<std::string>* keep) {
    std::vector<std::string> v;
    std::string why;
    if (texts(enc, d, pos, v, why)) {
        b.beginArray("values");
        for (auto& x : v) b.string("", x);
        b.end();
        if (keep) *keep = std::move(v);
    } else {
        b.null("values");
        b.string("valueHex", hex(d.substr(pos, static_cast<size_t>(kMaxHexBytes))));
        b.string("valueError", why);
    }
}

uint64_t Id3::read(uint64_t at, uint64_t limit) {
    Bytes& in = c_.in;
    tagAt_ = at;
    uint8_t h[10];
    if (limit < at + 10 || !in.read(at, 10, h) || std::memcmp(h, "ID3", 3) != 0 || h[3] < 2 ||
        h[3] > 4 || h[4] == 0xFF || !isSyncsafe(h + 6)) {
        c_.say("id3Header", at, "No ID3v2 header at {}: the tag isn't read", {at});
        return 0;
    }
    version_ = h[3];
    uint8_t flags = h[5];
    uint64_t size = syncsafe(h + 6);
    bool footer = version_ == 4 && (flags & 0x10);
    uint64_t whole = 10 + size + (footer ? 10 : 0);
    uint64_t avail = size;
    if (at + whole > limit) {
        c_.say("id3Size", at,
               "The ID3v2 tag at {} says it's {,} bytes long, past the end ({}): read to there",
               {at, whole, limit});
        avail = limit - at - 10;
        whole = limit - at;
        footer = false;
    }
    auto& hd = c_.tagMember(source_, "header", false);
    hd.string("version", "2." + std::to_string(version_) + "." + std::to_string(h[4]));
    hd.number("offset", at);
    hd.number("size", 10 + size + (version_ == 4 && (flags & 0x10) ? 10 : 0));
    hd.boolean("unsynchronisation", flags & 0x80);
    if (version_ == 2) {
        hd.boolean("compression", flags & 0x40);
    } else {
        hd.boolean("extendedHeader", flags & 0x40);
        hd.boolean("experimental", flags & 0x20);
    }
    if (version_ == 4) hd.boolean("footer", flags & 0x10);
    if (flags & (version_ == 2 ? 0x3F : version_ == 3 ? 0x1F : 0x0F))
        c_.say("id3Flags", at + 5, "The ID3v2 tag at {} sets flags its version doesn't define ({})",
               {at, hex(&flags, 1)});
    c_.openNode("ID3v2", at, whole);
    c_.node("header", at, 10);
    tagUnsync_ = (flags & 0x80) && version_ < 4;
    tagUnsyncV4_ = (flags & 0x80) && version_ == 4;
    Piece piece;
    Src body(in, at + 10, avail);
    if (tagUnsync_) {
        if (avail > kMaxDecoded) {
            c_.say("id3Large", at,
                   "The ID3v2 tag at {} is unsynchronised and {,} bytes long: past {,}, it isn't "
                   "decoded, so its frames aren't read",
                   {at, avail, kMaxDecoded});
            hd.end();
            c_.closeNode();
            return whole;
        }
        unsync(in.str(at + 10, static_cast<size_t>(avail)), at + 10, piece);
        body = Src(in, piece);
    }
    if (version_ == 2 && (flags & 0x40)) {
        c_.say("id3Compressed", at,
               "The ID3v2.2 tag at {} is compressed, and ID3v2.2 defines no compression: its "
               "frames aren't read",
               {at});
        hd.end();
        c_.closeNode();
        return whole;
    }
    uint64_t pos = 0;
    if (version_ >= 3 && (flags & 0x40)) {
        uint8_t e[10];
        if (!body.read(0, 6, e)) {
            c_.say("id3Extended", at + 10, "The ID3v2 tag's extended header at {} is cut short",
                   {at + 10});
            hd.end();
            c_.closeNode();
            return whole;
        }
        hd.beginObject("extended");
        uint64_t esize = 0;
        if (version_ == 3) {
            esize = be32(e) + 4;
            uint16_t ef = be16(e + 4);
            uint8_t pad[4];
            if (body.read(6, 4, pad)) hd.number("paddingSize", be32(pad));
            hd.boolean("crc", ef & 0x8000);
            uint8_t crc[4];
            if ((ef & 0x8000) && body.read(10, 4, crc)) hd.string("crcValue", hex(crc, 4));
        } else {
            esize = syncsafe(e);
            uint8_t ef = e[5];
            hd.boolean("update", ef & 0x40);
            hd.boolean("crc", ef & 0x20);
            hd.boolean("restrictions", ef & 0x10);
            // The flags' data, in their order: update (0 bytes), CRC (5), restrictions (1)
            uint64_t p = 6;
            uint8_t d[6];
            if (ef & 0x40) p += 1;
            if ((ef & 0x20) && body.read(p, 6, d)) {
                uint64_t v = (uint64_t{d[1]} << 28) | (uint64_t{d[2]} << 21) |
                             (uint64_t{d[3]} << 14) | (uint64_t{d[4]} << 7) | d[5];
                hd.number("crcValue", v);
                p += 6;
            }
            if ((ef & 0x10) && body.read(p, 2, d)) hd.number("restrictionsValue", d[1]);
        }
        hd.number("size", esize);
        hd.end();
        if (esize > body.size()) {
            c_.say("id3Extended", at + 10,
                   "The ID3v2 tag's extended header at {} is {,} bytes long, past the tag's end",
                   {at + 10, esize});
            hd.end();
            c_.closeNode();
            return whole;
        }
        c_.node("extended header", body.at(0), body.at(esize - 1) + 1 - body.at(0));
        pos = esize;
    }
    auto& fb = c_.tagMember(source_, "frames", true);
    frames(body, pos, fb, 0, nullptr);
    hd.end();
    if (footer) c_.node("footer", at + 10 + size, 10);
    c_.closeNode();
    return whole;
}

void Id3::frames(Src s, uint64_t pos, record::TreeBuilder& b, int depth, std::string* title) {
    const uint64_t head = version_ == 2 ? 6 : 10;
    const size_t idLen = version_ == 2 ? 3 : 4;
    while (pos + head <= s.size()) {
        uint8_t h[10];
        s.read(pos, static_cast<size_t>(head), h);
        if (h[0] == 0) {
            // Padding to the tag's end (only at the top)
            if (depth == 0) {
                uint64_t a = s.at(pos), e = s.at(s.size() - 1) + 1;
                c_.node("padding", a, e - a);
                c_.tagMember(source_, "header", false).number("padding", s.size() - pos);
            }
            return;
        }
        Frame f;
        f.id.assign(reinterpret_cast<const char*>(h), idLen);
        bool okId = std::all_of(f.id.begin(), f.id.end(), [](char ch) {
            return (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');
        });
        uint64_t size;
        if (version_ == 2) {
            size = (uint64_t{h[3]} << 16) | (uint64_t{h[4]} << 8) | h[5];
        } else if (version_ == 3) {
            size = be32(h + 4);
        } else {
            if (!isSyncsafe(h + 4)) okId = false;
            size = syncsafe(h + 4);
        }
        if (!okId) {
            c_.say("id3Frame", s.at(pos),
                   "No ID3v2 frame at {}: its id or size isn't one (\"{}\"): the frames after it "
                   "aren't read",
                   {s.at(pos), hex(h, static_cast<size_t>(head))});
            return;
        }
        c_.count();
        if (size > s.size() - pos - head) {
            c_.say("id3FrameSize", s.at(pos),
                   "The ID3v2 frame {} at {} is {,} bytes long, past the tag's end: it isn't read",
                   {f.id, s.at(pos), size});
            return;
        }
        f.kind = version_ == 2 ? (v22(f.id) ? v22(f.id) : f.id) : f.id;
        f.flags = version_ == 2 ? 0 : be16(h + 8);
        f.start = s.at(pos);
        f.end = s.at(pos + head + size - 1) + 1;
        if (size == 0) f.end = s.at(pos + head - 1) + 1;
        if (depth == 0) c_.node(f.id, f.start, f.end - f.start);
        b.objectAt(f.start, f.end - f.start);
        b.string("id", f.id);
        b.number("offset", f.start);
        b.number("size", f.end - f.start);
        if (version_ > 2) b.number("flags", f.flags);
        // The frame's flags' extra bytes, then its data
        uint64_t data = pos + head, n = size;
        bool zlib = false, funsync = false, encrypted = false;
        uint64_t inflated = 0;
        auto take = [&](uint64_t k) {
            if (n < k) return false;
            data += k;
            n -= k;
            return true;
        };
        bool okFlags = true;
        if (version_ == 3) {
            uint8_t f2 = static_cast<uint8_t>(f.flags);
            if (f2 & 0x80) {
                uint8_t d[4];
                okFlags = s.read(data, 4, d) && take(4);
                inflated = okFlags ? be32(d) : 0;
                zlib = true;
            }
            if (okFlags && (f2 & 0x40)) {
                uint8_t m = 0;
                okFlags = s.read(data, 1, &m) && take(1);
                b.number("encryption", m);
                encrypted = true;
            }
            if (okFlags && (f2 & 0x20)) {
                uint8_t g = 0;
                okFlags = s.read(data, 1, &g) && take(1);
                b.number("group", g);
            }
        } else if (version_ == 4) {
            uint8_t f2 = static_cast<uint8_t>(f.flags);
            if (f2 & 0x40) {
                uint8_t g = 0;
                okFlags = s.read(data, 1, &g) && take(1);
                b.number("group", g);
            }
            if (okFlags && (f2 & 0x04)) {
                uint8_t m = 0;
                okFlags = s.read(data, 1, &m) && take(1);
                b.number("encryption", m);
                encrypted = true;
            }
            if (okFlags && (f2 & 0x01)) {
                uint8_t d[4];
                okFlags = s.read(data, 4, d) && take(4);
                if (okFlags) b.number("dataLength", syncsafe(d));
            }
            zlib = f2 & 0x08;
            funsync = (f2 & 0x02) || tagUnsyncV4_;
        }
        if (!okFlags) {
            c_.say("id3FrameFlags", f.start,
                   "The ID3v2 frame {} at {} is too short for what its flags add", {f.id, f.start});
        } else if (encrypted) {
            // Its method is the writer's (registered by ENCR): never decrypted
        } else if (zlib || funsync) {
            if (n > kMaxDecoded) {
                c_.say("id3Large", f.start,
                       "The ID3v2 frame {} at {} is {,} bytes long: past {,}, it isn't decoded",
                       {f.id, f.start, n, kMaxDecoded});
            } else {
                Piece p;
                p.bytes = s.str(data, static_cast<size_t>(n));
                std::string how = "unsync";
                if (funsync) p.bytes = deunsync(p.bytes);
                bool ok = true;
                if (zlib) {
                    std::string out, why;
                    if (!inflateZlib(p.bytes, kMaxDecoded, out, why)) {
                        ok = false;
                        c_.say("id3Zlib", f.start,
                               "The ID3v2 frame {} at {} is compressed, and it doesn't inflate "
                               "({})",
                               {f.id, f.start, why});
                    } else {
                        if (version_ == 3 && out.size() != inflated)
                            c_.say("id3ZlibSize", f.start,
                                   "The ID3v2 frame {} at {} inflates to {,} bytes, not the {,} "
                                   "it states",
                                   {f.id, f.start, out.size(), inflated});
                        p.bytes = std::move(out);
                        how = "zlib";
                    }
                }
                if (ok) {
                    b.string("decoded", how);
                    content(f, Src(c_.in, p), how, b, depth, title);
                }
            }
        } else {
            content(f, s.sub(data, n), tagUnsync_ ? "unsync" : "", b, depth, title);
        }
        b.end();
        pos += head + size;
    }
}

void Id3::content(const Frame& f, Src s, const std::string& decodedHow, record::TreeBuilder& b,
                  int depth, std::string* title) {
    const std::string& k = f.kind;
    const uint64_t n = s.size();
    // A CHAP's or CTOC's sub-frames read their own: this frame's comes back after them
    struct Keep {
        Legacy& at;
        Legacy saved;
        ~Keep() { at = saved; }
    } keep{lg_, lg_};
    lg_ = {&c_, &s, nullptr, "ID3v2 frame " + f.id};
    // Text is read up to its cap; a picture's, an object's or PRIV's data never
    auto text = [&](uint64_t cap) {
        uint64_t m = std::min<uint64_t>(n, cap);
        if (n > cap)
            c_.say("textCut", f.start,
                   "The ID3v2 frame {} at {} is {,} bytes long: the record keeps its first {,}",
                   {f.id, f.start, n, cap});
        return s.str(0, static_cast<size_t>(m));
    };
    auto encoding = [&](const std::string& d) {
        int enc = d.empty() ? -1 : static_cast<uint8_t>(d[0]);
        if (const char* w = encodingName(enc)) b.string("encoding", w);
        return enc;
    };
    // A terminated string at `pos` in `d`, decoded; its end (past the terminator) in `next`
    auto field = [&](int enc, const std::string& d, size_t pos, std::string& out, size_t& next,
                     int& order) {
        size_t t = terminator(enc, d, pos);
        if (t == std::string::npos) return false;
        std::string why;
        next = t + termWidth(enc);
        lg_.d = &d;
        return decode(enc, std::string_view(d).substr(pos, t - pos), out, order, why, &lg_);
    };
    auto bad = [&](const char* what) {
        c_.say("id3Content", f.start, "The ID3v2 frame {} at {} {}", {f.id, f.start, what});
    };
    const char* common = depth == 0 ? commonName(k, version_) : nullptr;
    if (k.size() == 4 && k[0] == 'T' && k != "TXXX") {
        std::string d = text(kMaxText);
        int enc = encoding(d);
        if (enc < 0 || !encodingName(enc)) {
            bad("has no text encoding it defines");
            return;
        }
        std::vector<std::string> v;
        textMembers(b, enc, d, 1, &v);
        if (k == "TCON" && !v.empty()) {
            // Genres: 2.4's numbers ("17"), 2.3's references ("(17)", then a refinement)
            b.beginArray("genres");
            std::string words;
            auto add = [&](const std::string& w) {
                if (w.empty()) return;
                if (!words.empty()) words += "; ";
                words += w;
            };
            for (auto& x : v) {
                size_t p = 0;
                bool any = false;
                while (version_ < 4 && p < x.size() && x[p] == '(' &&
                       !(p + 1 < x.size() && x[p + 1] == '(')) {
                    size_t q = x.find(')', p);
                    if (q == std::string::npos) break;
                    std::string ref = x.substr(p + 1, q - p - 1);
                    b.beginObject("");
                    if (!ref.empty() && std::all_of(ref.begin(), ref.end(), ::isdigit) &&
                        ref.size() < 4) {
                        uint64_t g = std::stoul(ref);
                        b.number("number", g);
                        if (const char* nm = genreName(g)) {
                            b.string("name", nm);
                            add(nm);
                        } else {
                            add(ref);
                        }
                    } else {
                        b.string("reference", ref);
                        add(ref == "RX" ? "Remix" : ref == "CR" ? "Cover" : ref);
                    }
                    b.end();
                    any = true;
                    p = q + 1;
                }
                std::string rest = x.substr(p);
                if (version_ < 4 && rest.rfind("((", 0) == 0) rest.erase(0, 1);
                if (rest.empty()) continue;
                b.beginObject("");
                if (version_ == 4 && std::all_of(rest.begin(), rest.end(), ::isdigit) &&
                    rest.size() < 4) {
                    uint64_t g = std::stoul(rest);
                    b.number("number", g);
                    const char* nm = genreName(g);
                    if (nm) b.string("name", nm);
                    add(nm ? nm : rest);
                } else if (version_ == 4 && (rest == "RX" || rest == "CR")) {
                    b.string("reference", rest);
                    add(rest == "RX" ? "Remix" : "Cover");
                } else {
                    b.string("text", rest);
                    add(rest);
                }
                b.end();
                (void)any;
            }
            b.end();
            if (common && !words.empty()) c_.tag(source_, common, words);
        } else if (common && !v.empty()) {
            std::string joined;
            for (auto& x : v) {
                if (!joined.empty()) joined += "; ";
                joined += x;
            }
            if (!joined.empty()) c_.tag(source_, common, joined);
        }
        if (k == "TIT2" && title && !v.empty()) *title = v[0];
        return;
    }
    if (k == "TXXX" || k == "WXXX") {
        std::string d = text(kMaxText);
        int enc = encoding(d);
        std::string desc;
        size_t next = 0;
        int order = enc == 2 ? 2 : 0;
        if (enc < 0 || !encodingName(enc) || !field(enc, d, 1, desc, next, order)) {
            bad("has no description it can read");
            return;
        }
        b.string("description", desc);
        if (k == "TXXX") {
            textMembers(b, enc, d, next, nullptr);
        } else {
            std::string url = d.substr(next);
            url = url.substr(0, url.find('\0'));
            b.string("url", latin1(url));
        }
        return;
    }
    if (k.size() == 4 && k[0] == 'W') {
        std::string d = text(kMaxText);
        b.string("url", latin1(d.substr(0, d.find('\0'))));
        return;
    }
    if (k == "COMM" || k == "USLT") {
        std::string d = text(kMaxComment);
        int enc = encoding(d);
        std::string desc, body;
        size_t next = 0;
        int order = enc == 2 ? 2 : 0;
        if (enc < 0 || !encodingName(enc) || d.size() < 4) {
            bad("is too short, or has no text encoding it defines");
            return;
        }
        std::string lang = d.substr(1, 3);
        asciiMember(b, "language", lang);
        if (!field(enc, d, 4, desc, next, order)) {
            bad("has no description it can read");
            return;
        }
        b.string("description", desc);
        std::string why;
        size_t t = terminator(enc, d, next);
        std::string_view rest =
            std::string_view(d).substr(next, t == std::string::npos ? std::string::npos : t - next);
        lg_.d = &d;
        if (decode(enc, rest, body, order, why, &lg_)) {
            b.string("text", body);
            if (depth == 0 && !body.empty()) {
                if (k == "USLT")
                    c_.tag(source_, "lyrics", body);
                else if (desc.empty())
                    c_.tag(source_, "comment", body);
            }
        } else {
            b.null("text");
            b.string("textHex",
                     hex(std::string(rest.substr(0, static_cast<size_t>(kMaxHexBytes)))));
            b.string("textError", why);
        }
        return;
    }
    if (k == "APIC") {
        // Its fields before the picture: at most 64 KiB of them are read
        std::string d = s.str(0, static_cast<size_t>(std::min<uint64_t>(n, kMaxText)));
        int enc = encoding(d);
        if (enc < 0 || !encodingName(enc)) {
            bad("has no text encoding it defines");
            return;
        }
        std::string mime;
        size_t p = 1;
        if (version_ == 2) {
            if (d.size() < 5) {
                bad("is too short");
                return;
            }
            std::string fmt = d.substr(1, 3);
            asciiMember(b, "imageFormat", fmt);
            mime = fmt == "JPG" ? "image/jpeg" : fmt == "PNG" ? "image/png" : "";
            p = 4;
        } else {
            size_t z = d.find('\0', 1);
            if (z == std::string::npos) {
                bad("has no MIME type it can read");
                return;
            }
            mime = latin1(d.substr(1, z - 1));
            b.string("mime", mime);
            p = z + 1;
        }
        if (p >= d.size()) {
            bad("is too short");
            return;
        }
        uint8_t type = static_cast<uint8_t>(d[p]);
        b.number("pictureType", type);
        std::string desc;
        size_t next = 0;
        int order = enc == 2 ? 2 : 0;
        if (!field(enc, d, p + 1, desc, next, order)) {
            bad("has no description it can read");
            return;
        }
        b.string("description", desc);
        uint64_t at = next, len = n - next;
        b.number("dataOffset", s.plain(at, len) ? s.at(at) : f.start);
        b.number("dataSize", len);
        bool plain = s.plain(at, len);
        Ctx::AudioPic* pic = nullptr;
        if (plain) {
            pic = c_.audioPicture(s.at(at), len, source_ + ":" + f.id, mime);
        } else if (len > kMaxDecoded) {
            c_.say("pictureLarge", f.start,
                   "The picture in the ID3v2 frame {} at {} is {,} bytes decoded: past {,}, it "
                   "isn't kept",
                   {f.id, f.start, len, kMaxDecoded});
        } else {
            pic = c_.audioPicture(f.start, f.end - f.start, source_ + ":" + f.id, mime);
            if (pic) {
                pic->decoded = decodedHow.empty() ? "unsync" : decodedHow;
                pic->bytes = s.str(at, static_cast<size_t>(len));
            }
        }
        if (pic) {
            pic->type = type;
            pic->description = desc;
            pic->hasDescription = true;
        }
        return;
    }
    if (k == "PRIV" || k == "UFID") {
        std::string d = s.str(0, static_cast<size_t>(std::min<uint64_t>(n, kMaxText)));
        size_t z = d.find('\0');
        if (z == std::string::npos) {
            bad("has no owner it can read");
            return;
        }
        b.string("owner", latin1(d.substr(0, z)));
        if (k == "UFID") {
            b.string("identifier", hex(d.substr(z + 1, 64)));
        } else {
            b.number("dataOffset", s.at(z + 1));
            b.number("dataSize", n - z - 1);
        }
        return;
    }
    if (k == "GEOB") {
        std::string d = s.str(0, static_cast<size_t>(std::min<uint64_t>(n, kMaxText)));
        int enc = encoding(d);
        size_t z = d.find('\0', 1);
        std::string file, desc;
        size_t next = 0, next2 = 0;
        int order = enc == 2 ? 2 : 0;
        if (enc < 0 || !encodingName(enc) || z == std::string::npos ||
            !field(enc, d, z + 1, file, next, order) || !field(enc, d, next, desc, next2, order)) {
            bad("has fields it can't read");
            return;
        }
        b.string("mime", latin1(d.substr(1, z - 1)));
        b.string("filename", file);
        b.string("description", desc);
        b.number("dataOffset", s.plain(next2, n - next2) ? s.at(next2) : f.start);
        b.number("dataSize", n - next2);
        return;
    }
    if ((k == "CHAP" || k == "CTOC") && depth == 0) {
        std::string d = s.str(0, static_cast<size_t>(std::min<uint64_t>(n, 4096)));
        size_t z = d.find('\0');
        if (z == std::string::npos) {
            bad("has no element id it can read");
            return;
        }
        std::string eid = latin1(d.substr(0, z));
        b.string("elementId", eid);
        uint64_t p = z + 1;
        if (k == "CHAP") {
            uint8_t t[16];
            if (!s.read(p, 16, t)) {
                bad("is too short");
                return;
            }
            uint32_t st = be32(t), en = be32(t + 4), so = be32(t + 8), eo = be32(t + 12);
            b.number("startTime", st);
            b.number("endTime", en);
            if (so != 0xFFFFFFFF) b.number("startOffset", so);
            if (eo != 0xFFFFFFFF) b.number("endOffset", eo);
            p += 16;
            std::string chTitle;
            b.beginArray("frames");
            frames(s, p, b, 1, &chTitle);
            b.end();
            auto& ch = c_.chapters();
            ch.objectAt(f.start, f.end - f.start);
            ch.string("source", source_ + ":CHAP");
            ch.string("id", eid);
            ch.number("start", st);
            ch.number("end", en);
            ch.string("unit", "ms");
            if (!chTitle.empty()) ch.string("title", chTitle);
            ch.end();
        } else {
            uint8_t t[2];
            if (!s.read(p, 2, t)) {
                bad("is too short");
                return;
            }
            b.boolean("topLevel", t[0] & 2);
            b.boolean("ordered", t[0] & 1);
            p += 2;
            b.beginArray("children");
            for (int i = 0; i < t[1]; ++i) {
                std::string e = s.str(p, static_cast<size_t>(std::min<uint64_t>(n - p, 256)));
                size_t q = e.find('\0');
                if (q == std::string::npos) {
                    bad("has a child element id it can't read");
                    break;
                }
                b.string("", latin1(e.substr(0, q)));
                p += q + 1;
            }
            b.end();
            b.beginArray("frames");
            frames(s, p, b, 1, nullptr);
            b.end();
        }
        return;
    }
    // Any other frame: its range only
}

} // namespace

uint64_t readId3v2(Ctx& c, uint64_t at, uint64_t limit, const std::string& source) {
    Id3 t(c, source);
    return t.read(at, limit);
}

uint64_t readId3v2Footer(Ctx& c, uint64_t footer, uint64_t floor) {
    uint8_t h[10];
    if (!c.in.read(footer, 10, h) || std::memcmp(h, "3DI", 3) != 0 || h[3] != 4 ||
        !isSyncsafe(h + 6))
        return footer + 10;
    uint64_t size = syncsafe(h + 6);
    if (footer < floor + 10 + size) {
        c.say("id3Footer", footer,
              "The ID3v2 footer at {} says its tag is {,} bytes long, before the audio's start: "
              "it isn't read",
              {footer, size + 20});
        return footer + 10;
    }
    uint64_t start = footer - 10 - size;
    readId3v2(c, start, footer + 10, c.freshSource("id3v2"));
    return start;
}

void readId3v1(Ctx& c, uint64_t at) {
    uint8_t t[128];
    if (!c.in.read(at, 128, t)) return;
    c.node("ID3v1", at, 128);
    const std::string src = "id3v1";
    bool v11 = t[125] == 0 && t[126] != 0;
    auto& f = c.tagMember(src, "fields", true);
    auto field = [&](const char* name, size_t off, size_t len, const char* common) {
        std::string raw = trimEnd(std::string(reinterpret_cast<const char*>(t + off), len), true);
        // ISO-8859-1, or the Text encoding chosen (task 159)
        std::string v =
            c.legacyOn() ? c.legacy(raw, at + off, std::string("ID3v1 ") + name) : latin1(raw);
        f.objectAt(at + off, len);
        f.string("name", name);
        f.number("offset", at + off);
        f.number("size", len);
        f.string("value", v);
        f.end();
        if (common && !v.empty()) c.tag(src, common, v);
    };
    field("title", 3, 30, "title");
    field("artist", 33, 30, "artist");
    field("album", 63, 30, "album");
    field("year", 93, 4, "date");
    field("comment", 97, v11 ? 28 : 30, "comment");
    if (v11) {
        f.objectAt(at + 126, 1);
        f.string("name", "track");
        f.number("offset", at + 126);
        f.number("size", 1);
        f.number("value", t[126]);
        f.end();
        c.tagNumber(src, "track", t[126]);
    }
    f.objectAt(at + 127, 1);
    f.string("name", "genre");
    f.number("offset", at + 127);
    f.number("size", 1);
    f.number("value", t[127]);
    if (const char* g = genreName(t[127])) f.string("genreName", g);
    f.end();
    if (const char* g = genreName(t[127])) c.tag(src, "genre", g);
    auto& h = c.tagMember(src, "header", false);
    h.string("version", v11 ? "1.1" : "1.0");
    h.number("offset", at);
    h.number("size", 128);
    h.end();
}

uint64_t readApe(Ctx& c, uint64_t footer, uint64_t floor) {
    Bytes& in = c.in;
    uint8_t ft[32];
    if (!in.read(footer, 32, ft) || std::memcmp(ft, "APETAGEX", 8) != 0) return footer + 32;
    uint32_t version = le32(ft + 8), size = le32(ft + 12), count = le32(ft + 16),
             flags = le32(ft + 20);
    bool header = (flags >> 31) & 1;
    if (size < 32 || footer + 32 < floor + size + (header ? 32 : 0)) {
        c.say("apeSize", footer,
              "The APE tag's footer at {} says its tag is {,} bytes long, which doesn't fit "
              "before it: it isn't read",
              {footer, size});
        return footer + 32;
    }
    uint64_t items = footer + 32 - size;
    uint64_t start = items - (header ? 32 : 0);
    const std::string src = "ape";
    c.openNode("APEv2", start, footer + 32 - start);
    if (header) c.node("header", start, 32);
    auto& h = c.tagMember(src, "header", false);
    h.number("version", version);
    h.number("offset", start);
    h.number("size", footer + 32 - start);
    h.number("items", count);
    h.boolean("hasHeader", header);
    h.boolean("readOnly", flags & 1);
    h.end();
    auto& b = c.tagMember(src, "items", true);
    uint64_t at = items;
    static const char* const common[][2] = {
        {"title", "title"},     {"artist", "artist"},     {"album", "album"},
        {"year", "date"},       {"track", "track"},       {"genre", "genre"},
        {"comment", "comment"}, {"composer", "composer"}, {"copyright", "copyright"}};
    for (uint32_t i = 0; i < count; ++i) {
        uint8_t ih[8];
        if (at + 8 > footer || !in.read(at, 8, ih)) {
            c.say("apeItem", at, "The APE tag's item {} at {} runs past its footer", {i + 1, at});
            break;
        }
        c.count();
        uint32_t len = le32(ih), iflags = le32(ih + 4);
        std::string key =
            in.str(at + 8, static_cast<size_t>(std::min<uint64_t>(256, footer - at - 8)));
        size_t z = key.find('\0');
        if (z == std::string::npos || z < 1 || !isAscii(key.substr(0, z))) {
            c.say("apeItem", at, "The APE tag's item {} at {} has no key it can read", {i + 1, at});
            break;
        }
        key.resize(z);
        uint64_t value = at + 8 + z + 1;
        if (len > footer - value) {
            c.say("apeItem", at, "The APE tag's item {} at {} runs past its footer", {i + 1, at});
            break;
        }
        uint64_t end = value + len;
        c.node(key, at, end - at);
        b.objectAt(at, end - at);
        b.string("key", key);
        b.number("offset", at);
        b.number("size", end - at);
        int type = (iflags >> 1) & 3;
        static const char* const types[] = {"text", "binary", "locator", "reserved"};
        b.string("type", types[type]);
        if (version >= 2000 && (iflags & 1)) b.boolean("readOnly", true);
        if (type == 0 || type == 2 || version < 2000) {
            std::string v =
                in.str(value, static_cast<size_t>(std::min<uint64_t>(len, kMaxComment)));
            if (len > kMaxComment)
                c.say("textCut", at,
                      "The APE item {} is {,} bytes long: the record keeps its first {,}",
                      {key, len, kMaxComment});
            if (record::validUtf8(v)) {
                b.beginArray("values");
                std::vector<std::string> vs;
                size_t p = 0;
                for (;;) {
                    size_t q = v.find('\0', p);
                    vs.push_back(v.substr(p, q == std::string::npos ? std::string::npos : q - p));
                    if (q == std::string::npos) break;
                    p = q + 1;
                }
                for (auto& x : vs) b.string("", x);
                b.end();
                std::string lower = key;
                for (auto& ch : lower)
                    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
                for (auto& m : common)
                    if (lower == m[0])
                        for (auto& x : vs)
                            if (!x.empty()) c.tagJoin(src, m[1], x);
            } else {
                b.null("values");
                b.string("valueHex", hex(v.substr(0, static_cast<size_t>(kMaxHexBytes))));
                b.string("valueError", "notUtf8");
            }
        } else {
            b.number("dataOffset", value);
            b.number("dataSize", len);
        }
        b.end();
        at = end;
    }
    c.node("footer", footer, 32);
    c.closeNode();
    return start;
}

} // namespace bineye::media
