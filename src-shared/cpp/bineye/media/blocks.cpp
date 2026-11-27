// Parse media's shared blocks (task 145): Photoshop's image resources (Adobe's Photoshop File
// Formats Specification, "Image Resource Blocks"), IPTC IIM datasets in its 0x0404 resource (IIM
// 4.2, its records 1 and 2 named) and an ICC profile's description (ICC.1:2022 for v4's mluc,
// ICC.1:2001-04 for v2's desc). Each reads only its block's own bytes.
#include "media/internal.h"

#include <algorithm>

namespace bineye::media {
namespace {

struct Dataset {
    uint8_t record, number;
    const char* name;
};

const Dataset kIim[] = {
    {1, 0, "Model Version"},
    {1, 5, "Destination"},
    {1, 20, "File Format"},
    {1, 22, "File Format Version"},
    {1, 30, "Service Identifier"},
    {1, 40, "Envelope Number"},
    {1, 50, "Product I.D."},
    {1, 60, "Envelope Priority"},
    {1, 70, "Date Sent"},
    {1, 80, "Time Sent"},
    {1, 90, "Coded Character Set"},
    {1, 100, "UNO"},
    {1, 120, "ARM Identifier"},
    {1, 122, "ARM Version"},
    {2, 0, "Record Version"},
    {2, 3, "Object Type Reference"},
    {2, 4, "Object Attribute Reference"},
    {2, 5, "Object Name"},
    {2, 7, "Edit Status"},
    {2, 8, "Editorial Update"},
    {2, 10, "Urgency"},
    {2, 12, "Subject Reference"},
    {2, 15, "Category"},
    {2, 20, "Supplemental Category"},
    {2, 22, "Fixture Identifier"},
    {2, 25, "Keywords"},
    {2, 26, "Content Location Code"},
    {2, 27, "Content Location Name"},
    {2, 30, "Release Date"},
    {2, 35, "Release Time"},
    {2, 37, "Expiration Date"},
    {2, 38, "Expiration Time"},
    {2, 40, "Special Instructions"},
    {2, 42, "Action Advised"},
    {2, 45, "Reference Service"},
    {2, 47, "Reference Date"},
    {2, 50, "Reference Number"},
    {2, 55, "Date Created"},
    {2, 60, "Time Created"},
    {2, 62, "Digital Creation Date"},
    {2, 63, "Digital Creation Time"},
    {2, 65, "Originating Program"},
    {2, 70, "Program Version"},
    {2, 75, "Object Cycle"},
    {2, 80, "By-line"},
    {2, 85, "By-line Title"},
    {2, 90, "City"},
    {2, 92, "Sub-location"},
    {2, 95, "Province/State"},
    {2, 100, "Country/Primary Location Code"},
    {2, 101, "Country/Primary Location Name"},
    {2, 103, "Original Transmission Reference"},
    {2, 105, "Headline"},
    {2, 110, "Credit"},
    {2, 115, "Source"},
    {2, 116, "Copyright Notice"},
    {2, 118, "Contact"},
    {2, 120, "Caption/Abstract"},
    {2, 122, "Writer/Editor"},
    {2, 125, "Rasterized Caption"},
    {2, 130, "Image Type"},
    {2, 131, "Image Orientation"},
    {2, 135, "Language Identifier"},
    {2, 150, "Audio Type"},
    {2, 151, "Audio Sampling Rate"},
    {2, 152, "Audio Sampling Resolution"},
    {2, 153, "Audio Duration"},
    {2, 154, "Audio Outcue"},
    {2, 200, "ObjectData Preview File Format"},
    {2, 201, "ObjectData Preview File Format Version"},
    {2, 202, "ObjectData Preview Data"},
};

const char* iimName(uint8_t r, uint8_t n) {
    for (auto& d : kIim)
        if (d.record == r && d.number == n) return d.name;
    return nullptr;
}

// The datasets IIM 4.2 defines as binary numbers (2 bytes), or binary data
bool binaryNumber(uint8_t r, uint8_t n) {
    return (r == 1 && (n == 0 || n == 20 || n == 22)) || (r == 2 && n == 0);
}
bool binaryData(uint8_t r, uint8_t n) {
    return (r == 1 && n == 90) || (r == 2 && (n == 125 || n == 202));
}

} // namespace

void parseIptc(Ctx& c, uint64_t offset, uint64_t size) {
    uint64_t at = offset, end = offset + size;
    bool utf8 = false; // 1:90 says ESC % G
    auto& b = c.iptc();
    while (at + 5 <= end) {
        uint8_t h[5];
        c.in.read(at, 5, h);
        if (h[0] != 0x1C) {
            // Padding after the last dataset is zeros
            bool zeros = true;
            std::string rest = c.in.str(at, static_cast<size_t>(std::min<uint64_t>(end - at, 64)));
            for (char ch : rest)
                if (ch) zeros = false;
            if (!zeros)
                c.say("iptcMarker", at, "An IPTC dataset was due at {}{}{}: the rest isn't read",
                      {at,
                       " (its marker 1C), and it "
                       "starts with ",
                       spacedHex(h, 1)});
            return;
        }
        c.count();
        uint8_t rec = h[1], num = h[2];
        uint64_t len = be16(h + 3), head = 5;
        if (len & 0x8000) {
            // An extended dataset: its length's length, then its length
            uint64_t ll = len & 0x7FFF;
            if (ll == 0 || ll > 8 || at + 5 + ll > end) {
                c.say("iptcLength", at,
                      "The IPTC dataset at {} has an extended length that isn't one", {at});
                return;
            }
            uint8_t lb[8];
            c.in.read(at + 5, static_cast<size_t>(ll), lb);
            len = 0;
            for (uint64_t k = 0; k < ll; ++k) len = (len << 8) | lb[k];
            head += ll;
        }
        uint64_t data = at + head;
        if (len > end - data) {
            c.say("iptcLength", at,
                  "The IPTC dataset {}:{} at {} is {,} bytes long, past its block's end",
                  {rec, num, at, len});
            return;
        }
        const char* name = iimName(rec, num);
        b.objectAt(data, len);
        b.number("record", rec);
        b.number("dataset", num);
        if (name) b.string("name", name);
        std::string v = c.in.str(data, static_cast<size_t>(std::min<uint64_t>(len, kMaxText)));
        if (binaryNumber(rec, num) && len == 2) {
            b.number("value", be16(reinterpret_cast<const uint8_t*>(v.data())));
        } else if (binaryData(rec, num)) {
            b.string("value", hex(v.substr(0, static_cast<size_t>(kMaxHexBytes))));
            if (rec == 1 && num == 90 && v == "\x1B%G") {
                utf8 = true;
                b.string("meaning", "UTF-8");
            }
        } else {
            bool ascii = std::all_of(v.begin(), v.end(),
                                     [](char ch) { return static_cast<unsigned char>(ch) < 0x80; });
            if (ascii || (utf8 && record::validUtf8(cutUtf8(v, v.size())))) {
                std::string t = len > kMaxText ? cutUtf8(v, v.size()) : v;
                b.string("value", t);
                if (rec == 2) {
                    const char* common = num == 5     ? "title"
                                         : num == 80  ? "artist"
                                         : num == 116 ? "copyright"
                                         : num == 120 ? "description"
                                                      : nullptr;
                    if (common && !t.empty()) c.tag("iptc", common, t);
                }
            } else {
                // Past ASCII, and no 1:90 saying UTF-8: its character set isn't stated
                b.null("value");
                b.string("valueHex", hex(v.substr(0, static_cast<size_t>(kMaxHexBytes))));
                b.string("valueError", utf8 ? "notUtf8" : "charset");
            }
            if (len > kMaxText) {
                b.boolean("valueCut", true);
                c.say("textCut", data,
                      "The IPTC dataset {}:{} is {,} bytes long: the record keeps its first {,}",
                      {rec, num, len, kMaxText});
            }
        }
        b.beginObject("range");
        b.number("start", data);
        b.number("end", data + len);
        b.end();
        b.end();
        at = data + len;
    }
}

void parsePhotoshop(Ctx& c, uint64_t offset, uint64_t size) {
    uint64_t at = offset, end = offset + size;
    while (at + 12 <= end) {
        uint8_t h[7];
        c.in.read(at, 7, h);
        std::string sig(reinterpret_cast<char*>(h), 4);
        if (sig != "8BIM") {
            // Zeros pad the block's end
            if (h[0] || h[1] || h[2] || h[3])
                c.say("photoshopResource", at,
                      "A Photoshop image resource was due at {} (8BIM), and it starts with {}: the "
                      "rest isn't read",
                      {at, spacedHex(h, 4)});
            return;
        }
        c.count();
        uint16_t id = be16(h + 4);
        // Its name: a Pascal string, its length byte included, padded to an even size
        uint64_t nameLen = h[6];
        uint64_t nameField = (nameLen + 1 + 1) & ~uint64_t{1};
        uint8_t sb[4];
        if (at + 6 + nameField + 4 > end || !c.in.read(at + 6 + nameField, 4, sb)) {
            c.say("photoshopResource", at, "The Photoshop image resource at {} is cut short", {at});
            return;
        }
        uint64_t len = be32(sb), data = at + 6 + nameField + 4;
        if (len > end - data) {
            c.say("photoshopResource", at,
                  "The Photoshop image resource 0x{} at {} is {,} bytes long, past its block's end",
                  {hex(h + 4, 2), at, len});
            return;
        }
        uint64_t next = data + len + (len & 1);
        if (id == 0x0404) {
            c.openNode("8BIM 0x0404 IPTC-NAA", at, std::min(next, end) - at);
            parseIptc(c, data, len);
            c.closeNode();
        } else {
            c.node("8BIM 0x" + hex(h + 4, 2), at, std::min(next, end) - at);
        }
        at = next;
    }
}

void readIcc(Ctx& c, const std::string& p, uint64_t offset) {
    const auto* u = reinterpret_cast<const uint8_t*>(p.data());
    if (p.size() < 132 || std::memcmp(u + 36, "acsp", 4) != 0) {
        c.say("iccNotProfile", offset,
              "The ICC profile at {} has no 'acsp' signature: it isn't read", {offset});
        return;
    }
    uint64_t declared = be32(u);
    if (declared != p.size())
        c.say("iccSize", offset, "The ICC profile says it's {,} bytes, and it's {,}",
              {declared, p.size()});
    uint64_t n = be32(u + 128);
    if (n > (p.size() - 132) / 12) {
        c.say("iccTags", offset, "The ICC profile's tag table runs past its end");
        return;
    }
    c.count(n);
    for (uint64_t i = 0; i < n; ++i) {
        const uint8_t* e = u + 132 + i * 12;
        if (std::memcmp(e, "desc", 4) != 0) continue;
        uint64_t to = be32(e + 4), ts = be32(e + 8);
        if (to > p.size() || ts > p.size() - to || ts < 12) {
            c.say("iccTags", offset, "The ICC profile's desc tag runs past its end");
            return;
        }
        const uint8_t* t = u + to;
        if (std::memcmp(t, "desc", 4) == 0) {
            // v2's textDescriptionType: an ASCII count (its NUL included), then the text
            uint64_t count = be32(t + 8);
            if (count > ts - 12) count = ts - 12;
            std::string s(reinterpret_cast<const char*>(t + 12), static_cast<size_t>(count));
            while (!s.empty() && s.back() == '\0') s.pop_back();
            if (std::all_of(s.begin(), s.end(),
                            [](char ch) { return static_cast<unsigned char>(ch) < 0x80; })) {
                c.icc.hasDescription = true;
                c.icc.description = cutUtf8(s, 1024);
            }
        } else if (std::memcmp(t, "mluc", 4) == 0 && ts >= 16) {
            // v4's multiLocalizedUnicodeType: its records; the first's UTF-16BE text
            uint64_t records = be32(t + 8), rs = be32(t + 12);
            if (records == 0 || rs < 12 || 16 + rs > ts) return;
            uint64_t len = be32(t + 16 + 4), off = be32(t + 16 + 8);
            if (off > ts || len > ts - off || (len & 1)) return;
            std::string out;
            for (uint64_t k = 0; k + 1 < len; k += 2) {
                uint32_t cu = (uint32_t{t[off + k]} << 8) | t[off + k + 1];
                if (cu >= 0xD800 && cu <= 0xDBFF && k + 3 < len) {
                    uint32_t lo = (uint32_t{t[off + k + 2]} << 8) | t[off + k + 3];
                    if (lo >= 0xDC00 && lo <= 0xDFFF) {
                        cu = 0x10000 + ((cu - 0xD800) << 10) + (lo - 0xDC00);
                        k += 2;
                    } else {
                        return;
                    }
                } else if (cu >= 0xD800 && cu <= 0xDFFF) {
                    return;
                }
                if (cu < 0x80) {
                    out += static_cast<char>(cu);
                } else if (cu < 0x800) {
                    out += static_cast<char>(0xC0 | (cu >> 6));
                    out += static_cast<char>(0x80 | (cu & 0x3F));
                } else if (cu < 0x10000) {
                    out += static_cast<char>(0xE0 | (cu >> 12));
                    out += static_cast<char>(0x80 | ((cu >> 6) & 0x3F));
                    out += static_cast<char>(0x80 | (cu & 0x3F));
                } else {
                    out += static_cast<char>(0xF0 | (cu >> 18));
                    out += static_cast<char>(0x80 | ((cu >> 12) & 0x3F));
                    out += static_cast<char>(0x80 | ((cu >> 6) & 0x3F));
                    out += static_cast<char>(0x80 | (cu & 0x3F));
                }
            }
            while (!out.empty() && out.back() == '\0') out.pop_back();
            c.icc.hasDescription = true;
            c.icc.description = cutUtf8(out, 1024);
        }
        return;
    }
}

} // namespace bineye::media
