// Parse media's JPEG reader: the markers to the first scan (ITU-T T.81 B.1, JFIF 1.02,
// Exif's APP1 (CIPA DC-008), XMP part 3's APP1 and its extended parts, ICC.1's APP2 parts, Adobe's
// APP14 (its Technical Note 5116) and APP13 (Photoshop's image resources, IPTC), COM), and MPF's
// index (CIPA DC-007). After SOS nothing is read: with an MPF index, the first image ends where the
// index says, and each other image's markers are read up to its own SOS; else, when the file
// doesn't end with EOI, EOI is searched for to say how many bytes trail it.
#include "media/internal.h"
#include "media/jpeg_markers.h"

#include <algorithm>

namespace bineye::media {
namespace {

const char* sofWords(uint8_t m) {
    switch (m) {
    case kSof0:
        return "baseline sequential, Huffman";
    case kSof1:
        return "extended sequential, Huffman";
    case kSof2:
        return "progressive, Huffman";
    case 0xC3:
        return "lossless, Huffman";
    case 0xC5:
        return "differential sequential, Huffman";
    case 0xC6:
        return "differential progressive, Huffman";
    case 0xC7:
        return "differential lossless, Huffman";
    case 0xC9:
        return "extended sequential, arithmetic";
    case 0xCA:
        return "progressive, arithmetic";
    case 0xCB:
        return "lossless, arithmetic";
    case 0xCD:
        return "differential sequential, arithmetic";
    case 0xCE:
        return "differential progressive, arithmetic";
    case 0xCF:
        return "differential lossless, arithmetic";
    default:
        return nullptr;
    }
}

} // namespace

std::string jpegMarkerName(uint8_t m) {
    static const char* d = "0123456789ABCDEF";
    if (m >= kApp0 && m <= kApp15) return "APP" + std::to_string(m - kApp0);
    if (m >= kRst0 && m <= kRst7) return "RST" + std::to_string(m - kRst0);
    if (sofWords(m)) return "SOF" + std::to_string(m - kSof0);
    switch (m) {
    case kDht:
        return "DHT";
    case kJpg:
        return "JPG";
    case kDac:
        return "DAC";
    case kSoi:
        return "SOI";
    case kEoi:
        return "EOI";
    case kSos:
        return "SOS";
    case kDqt:
        return "DQT";
    case kDnl:
        return "DNL";
    case kDri:
        return "DRI";
    case kDhp:
        return "DHP";
    case kExp:
        return "EXP";
    case kCom:
        return "COM";
    case kTem:
        return "TEM";
    default:
        return std::string("marker FF") + d[m >> 4] + d[m & 15];
    }
}

namespace {

bool startsWith(const std::string& s, const char* p, size_t n) {
    return s.size() >= n && std::memcmp(s.data(), p, n) == 0;
}

struct IccPart {
    int seq, total;
    uint64_t offset, size;
};

// The GUID that the standard XMP names for its extended part (xmpNote:HasExtendedXMP), as an
// attribute's value or an element's text: its 32 hex digits
std::string extendedGuid(const std::string& xmp) {
    size_t at = xmp.find("HasExtendedXMP");
    if (at == std::string::npos) return "";
    at += 14;
    while (at < xmp.size() && (xmp[at] == ' ' || xmp[at] == '=' || xmp[at] == '"' ||
                               xmp[at] == '\'' || xmp[at] == '>'))
        ++at;
    if (at + 32 > xmp.size()) return "";
    std::string g = xmp.substr(at, 32);
    for (char ch : g)
        if (!((ch >= '0' && ch <= '9') || (ch >= 'A' && ch <= 'F') || (ch >= 'a' && ch <= 'f')))
            return "";
    return g;
}

// MPF's MP type codes (CIPA DC-007), in words
const char* mpTypeName(uint32_t t) {
    switch (t) {
    case 0x000000:
        return "undefined";
    case 0x010001:
        return "large thumbnail (VGA equivalent)";
    case 0x010002:
        return "large thumbnail (full HD equivalent)";
    case 0x010003:
        return "large thumbnail (4K equivalent)";
    case 0x010004:
        return "large thumbnail (8K equivalent)";
    case 0x010005:
        return "large thumbnail (16K equivalent)";
    case 0x020001:
        return "multi-frame image (panorama)";
    case 0x020002:
        return "multi-frame image (disparity)";
    case 0x020003:
        return "multi-frame image (multi-angle)";
    case 0x030000:
        return "baseline MP primary image";
    case 0x040000:
        return "original preservation image";
    case 0x050000:
        return "gain map image";
    default:
        return nullptr;
    }
}

// An MP entry: its image as the index states it, and what reading it found
struct MpImage {
    uint32_t attr = 0;
    uint64_t size = 0, rel = 0, abs = 0;
    uint16_t dep1 = 0, dep2 = 0;
    bool inFile = false, walked = false, endsEoi = false;
    bool hasDims = false;
    uint64_t width = 0, height = 0;
    bool hasXmp = false;
    uint64_t xmpAt = 0, xmpSize = 0;
    bool mpfSeen = false;
    uint32_t type() const { return attr & 0xFFFFFF; }
};

std::string mpWords(const char* lead, size_t number, uint32_t type) {
    std::string s = std::string(lead) + " " + std::to_string(number);
    if (const char* w = mpTypeName(type)) return s + ": " + w;
    static const char* d = "0123456789ABCDEF";
    std::string h = "0x";
    for (int k = 20; k >= 0; k -= 4) h += d[(type >> k) & 15];
    return s + ": MP type " + h;
}

class Jpeg {
public:
    explicit Jpeg(Ctx& c) : c(c), in(c.in) {}
    void read();

private:
    // The markers of one image from its SOI at `start`: the first image's (`sub` null, to the
    // file's end), or another MPF image's (`sub`, to `limit`, its stated end), up to its SOS
    void walk(uint64_t start, uint64_t limit, MpImage* sub, size_t number);
    // An APP2 MPF segment: the MP header at `header`, to `segEnd`
    void mpfSegment(uint64_t at, uint64_t len, uint64_t header, uint64_t segEnd, MpImage* sub,
                    size_t number);
    // The index's entries, checked for their count: false, with a warning, when they can't be
    void readIndex(std::vector<MediaNode>& nodes);
    // The first image ends at its stated size, with EOI
    bool firstFits(uint64_t scanAt);
    // The other images: checked, walked in their offsets' order, and what lies between and after
    void otherImages(uint64_t firstEnd);
    void finishFirst(uint64_t at);
    void writeMpf();

    Ctx& c;
    Bytes& in;
    bool sof = false, sos = false, jfif = false, adobe = false;
    int components = 0, adobeTransform = -1;
    std::vector<IccPart> icc;
    std::string declaredGuid;
    // The first image's MPF
    bool mpfRead = false, indexOk = false;
    uint64_t mpfAt = 0, mpfHeader = 0, mpfEnd = 0;
    MpfBlock mpf;
    std::vector<MpImage> images;
};

void Jpeg::read() {
    walk(0, in.size(), nullptr, 1);
    if (mpfRead) writeMpf();
}

void Jpeg::walk(uint64_t start, uint64_t limit, MpImage* sub, size_t number) {
    const uint64_t size = sub ? limit : in.size();
    const std::string suffix = " (image " + std::to_string(number) + ")";
    c.node("SOI", start, 2);
    uint64_t at = start + 2;
    auto& d = c.details();
    while (true) {
        const uint64_t due = at;
        uint64_t passed = 0;
        JpegSeek seek;
        while ((seek = toJpegMarker(in, size, at, passed)) == JpegSeek::More) {
        }
        if (passed)
            c.say("notMarker", due,
                  "A marker was due at {}, and {,} bytes there are none: passed over",
                  {due, passed});
        if (seek == JpegSeek::End) {
            if (sub)
                c.say("mpfNoScan", at, "The MPF image {} ends at {} before a scan (SOS)",
                      {number, at});
            else if (at < size)
                c.say("truncated", at, "The JPEG ends inside a marker, at {}", {at});
            else
                c.say("noEoi", at, "The JPEG ends at {} without its EOI marker: it's cut short",
                      {at});
            break;
        }
        JpegMarker marker;
        const JpegStep step = jpegMarker(in, at, size, marker);
        c.count();
        const uint8_t m = marker.code;
        const std::string name = jpegMarkerName(m);
        if (m == kEoi) {
            c.node("EOI", at, 2);
            if (sub) {
                c.say("mpfNoScan", at, "The MPF image {} has its EOI at {} before a scan (SOS)",
                      {number, at});
            } else if (at + 2 < size) {
                c.say("trailing", at + 2, "{,} bytes after the EOI marker at {}{}",
                      {size - at - 2, at,
                       " (another picture, an MPF image, or data "
                       "appended): not read"});
            }
            break;
        }
        if (marker.restart() || m == kTem || m == kSoi) {
            c.node(name, at, 2);
            if (m == kSoi) c.say("marker", at, "A second SOI marker at {}", {at});
            at += 2;
            continue;
        }
        if (step == JpegStep::CutLength) {
            if (sub)
                c.say("mpfSegment", at, "The {} marker at {} runs past the end of MPF image {}",
                      {name, at, number});
            else
                c.say("truncated", at, "The JPEG ends inside the {} marker at {}", {name, at});
            break;
        }
        const uint64_t len = marker.length;
        if (step == JpegStep::BadLength) {
            c.say("segmentLength", at,
                  "The {} segment at {} has the length {}: the rest isn't read", {name, at, len});
            break;
        }
        const uint64_t end = marker.end();
        if (step == JpegStep::Cut) {
            if (sub)
                c.say("mpfSegment", at,
                      "The {} segment at {} is {,} bytes long, past the end of MPF image {} ({})",
                      {name, at, len + 2, number, size});
            else
                c.say("truncated", at,
                      "The {} segment at {} is {,} bytes long, past the end of the file ({})",
                      {name, at, len + 2, size});
            c.node(name, at, size - at);
            break;
        }
        const uint64_t data = marker.data(), dataLen = marker.dataLength();
        // An APPn's identifier: its first bytes, up to 40
        std::string id = (m >= kApp0 && m <= kApp15)
                             ? in.str(data, static_cast<size_t>(std::min<uint64_t>(dataLen, 40)))
                             : "";
        if (m == kApp0 && startsWith(id, "JFIF\0", 5) && dataLen >= 14) {
            c.node("APP0 JFIF", at, len + 2);
            if (!sub) {
                uint8_t j[14];
                in.read(data, 14, j);
                jfif = true;
                d.string("jfifVersion", std::to_string(j[5]) + "." + (j[6] < 10 ? "0" : "") +
                                            std::to_string(j[6]));
                uint64_t xd = be16(j + 8), yd = be16(j + 10);
                d.number("jfifUnits", j[7]);
                if (j[7] == 1 || j[7] == 2) {
                    c.image.hasResolution = true;
                    c.image.resX = std::to_string(xd);
                    c.image.resY = std::to_string(yd);
                    c.image.resUnit = j[7] == 1 ? "inch" : "centimetre";
                    c.image.resSource = "jfif";
                } else if (j[7] == 0) {
                    // No unit: the pixels' aspect ratio
                    d.number("jfifAspectX", xd);
                    d.number("jfifAspectY", yd);
                }
                if (j[12] || j[13]) {
                    d.number("jfifThumbnailWidth", j[12]);
                    d.number("jfifThumbnailHeight", j[13]);
                }
            }
        } else if (m == kApp0 && startsWith(id, "JFXX\0", 5) && dataLen >= 6) {
            c.node("APP0 JFXX", at, len + 2);
            uint8_t code = static_cast<uint8_t>(id[5]);
            // 0x10: a thumbnail coded with JPEG, the rest of the segment
            if (!sub && code == 0x10 && dataLen > 6)
                c.picture(data + 6, dataLen - 6, "thumbnail", "jfxx", "image/jpeg");
        } else if (m == kApp1 && startsWith(id, "Exif\0\0", 6)) {
            c.openNode("APP1 Exif", at, len + 2);
            if (sub)
                parseOtherExif(c, data + 6, dataLen - 6, suffix);
            else
                parseExif(c, data + 6, dataLen - 6);
            c.closeNode();
        } else if (m == kApp1 && startsWith(id, "http://ns.adobe.com/xap/1.0/\0", 29)) {
            c.node("APP1 XMP", at, len + 2);
            if (sub) {
                if (!sub->hasXmp) {
                    sub->hasXmp = true;
                    sub->xmpAt = data + 29;
                    sub->xmpSize = dataLen - 29;
                }
            } else if (!c.xmp.present) {
                c.xmp.present = true;
                c.xmp.offset = data + 29;
                c.xmp.size = dataLen - 29;
                c.xmp.source = "jpeg:APP1";
                std::string packet = in.str(c.xmp.offset, static_cast<size_t>(c.xmp.size));
                declaredGuid = extendedGuid(packet);
                readXmpTags(c, packet, c.xmp.offset);
            } else {
                c.say("xmpTwice", at, "A second XMP packet, at {}: not read", {at});
            }
        } else if (m == kApp1 && startsWith(id, "http://ns.adobe.com/xmp/extension/\0", 35)) {
            c.node("APP1 XMP extension", at, len + 2);
            // The GUID (32 hex digits), the full length, this part's offset, then its bytes
            if (sub) {
                // Another picture's: its node
            } else if (dataLen < 35 + 40) {
                c.say("xmpExtension", at, "The extended XMP part at {} is too short for its header",
                      {at});
            } else {
                uint8_t hb[40];
                in.read(data + 35, 40, hb);
                std::string guid(reinterpret_cast<char*>(hb), 32);
                uint64_t full = be32(hb + 32), off = be32(hb + 36);
                if (c.xmp.guid.empty()) {
                    c.xmp.guid = declaredGuid.empty() ? guid : declaredGuid;
                    c.xmp.fullLength = full;
                }
                if (guid != c.xmp.guid) {
                    c.say("xmpExtension", at,
                          "The extended XMP part at {} has the GUID {}, not the packet's {}: not "
                          "joined",
                          {at, guid, c.xmp.guid});
                } else if (full != c.xmp.fullLength) {
                    c.say("xmpExtension", at,
                          "The extended XMP part at {} says the whole is {,} bytes, and the first "
                          "said {,}",
                          {at, full, c.xmp.fullLength});
                } else {
                    c.xmp.extended.push_back({off, {data + 75, dataLen - 75}});
                }
            }
        } else if (m == kApp2 && startsWith(id, "ICC_PROFILE\0", 12) && dataLen >= 14) {
            c.node("APP2 ICC_PROFILE", at, len + 2);
            if (!sub)
                icc.push_back({static_cast<uint8_t>(id[12]), static_cast<uint8_t>(id[13]),
                               data + 14, dataLen - 14});
        } else if (m == kApp2 && startsWith(id, "MPF\0", 4)) {
            mpfSegment(at, len + 2, data + 4, end, sub, number);
        } else if (m == kApp13 && startsWith(id, "Photoshop 3.0\0", 14)) {
            if (sub) {
                c.node("APP13 Photoshop", at, len + 2);
            } else {
                c.openNode("APP13 Photoshop", at, len + 2);
                parsePhotoshop(c, data + 14, dataLen - 14);
                c.closeNode();
            }
        } else if (m == kApp14 && startsWith(id, "Adobe", 5) && dataLen >= 12) {
            c.node("APP14 Adobe", at, len + 2);
            if (!sub) {
                uint8_t a[12];
                in.read(data, 12, a);
                adobe = true;
                adobeTransform = a[11];
                d.number("adobeVersion", be16(a + 5));
                d.number("adobeTransform", a[11]);
            }
        } else if (m == kCom) {
            c.node("COM", at, len + 2);
            if (sub) {
                at = end;
                continue;
            }
            std::string text =
                in.str(data, static_cast<size_t>(std::min<uint64_t>(dataLen, kMaxComment)));
            auto& cm = c.comments();
            cm.objectAt(data, dataLen);
            cm.string("source", "jpeg:COM");
            bool ascii = std::all_of(text.begin(), text.end(),
                                     [](char ch) { return static_cast<unsigned char>(ch) < 0x80; });
            if (ascii) {
                cm.string("text", text);
                std::string t = text;
                while (!t.empty() && t.back() == '\0') t.pop_back();
                if (!t.empty())
                    c.tag("jpeg:COM", "comment", c.capText(t, kMaxText, data, "The COM comment"));
            } else {
                cm.null("text");
                cm.string("textHex", hex(text.substr(0, static_cast<size_t>(kMaxHexBytes))));
                cm.string("textError", "notAscii");
            }
            if (dataLen > kMaxComment) {
                cm.boolean("textCut", true);
                c.say("textCut", data,
                      "The COM comment is {,} bytes long: the record keeps its first {,}",
                      {dataLen, kMaxComment});
            }
            cm.number("start", data);
            cm.number("end", data + dataLen);
            cm.end();
        } else if (sofWords(m)) {
            c.node(name, at, len + 2);
            if (dataLen < 6) {
                c.say("sof", at, "The {} segment at {} is too short", {name, at});
            } else if (sub) {
                if (!sub->hasDims) {
                    uint8_t f[6];
                    in.read(data, 6, f);
                    sub->hasDims = true;
                    sub->width = be16(f + 3);
                    sub->height = be16(f + 1);
                }
            } else if (!sof) {
                sof = true;
                uint8_t f[6];
                in.read(data, 6, f);
                c.image.hasWidth = true;
                c.image.width = be16(f + 3);
                uint64_t h = be16(f + 1);
                // 0: the height is in a DNL marker after the first scan, not read
                if (h) {
                    c.image.hasHeight = true;
                    c.image.height = h;
                } else {
                    d.boolean("heightInDnl", true);
                }
                c.image.bitDepth = std::to_string(f[0]);
                components = f[5];
                d.string("process", sofWords(m));
                d.number("components", static_cast<uint64_t>(components));
                if (dataLen >= 6 + 3 * uint64_t(components)) {
                    std::string comps = in.str(data + 6, static_cast<size_t>(3 * components));
                    d.beginArray("sampling");
                    for (int k = 0; k < components; ++k) {
                        uint8_t sf = static_cast<uint8_t>(comps[3 * k + 1]);
                        d.string("", std::to_string(sf >> 4) + "x" + std::to_string(sf & 15));
                    }
                    d.end();
                }
            } else {
                c.say("sof", at, "A second frame header ({}) at {}", {name, at});
            }
        } else if (m == kSos) {
            if (sub) {
                // Its scan isn't read: it lasts to the image's stated end, and its EOI was checked.
                // A header that runs into the EOI's two bytes ends where the EOI starts
                uint64_t scanEnd = sub->endsEoi ? size - 2 : size;
                c.node("SOS", at, std::min(end, std::max(scanEnd, at)) - at);
                if (scanEnd > end) c.node("scan data", end, scanEnd - end);
                if (sub->endsEoi) c.node("EOI", size - 2, 2);
                break;
            }
            c.node("SOS", at, len + 2);
            sos = true;
            // The MPF index states where the first image ends
            if (indexOk && firstFits(end)) {
                uint64_t firstEnd = images[0].size;
                if (firstEnd - 2 > end) c.node("scan data", end, firstEnd - 2 - end);
                c.node("EOI", firstEnd - 2, 2);
                otherImages(firstEnd);
                break;
            }
            // The scans: not read. The file ends with EOI, or EOI is searched for to measure what
            // trails it
            uint8_t tail[2] = {0, 0};
            if (size >= end + 2 && in.read(size - 2, 2, tail) && tail[0] == 0xFF &&
                tail[1] == kEoi) {
                if (size - 2 > end) c.node("scan data", end, size - 2 - end);
                c.node("EOI", size - 2, 2);
                break;
            }
            // Search: FF 00 is a stuffed byte, FF D0-D7 a restart, FF FF fill; another marker's
            // segment is skipped by its length (a progressive file's next tables and scans).
            // Through a window refilled only when the position leaves it, so each
            // byte of the scan is read once (the scan's bytes and one window at most), however
            // many FFs it holds; a segment longer than the window is jumped, never read
            uint64_t p = end;
            uint64_t found = UINT64_MAX;
            std::vector<uint8_t> buf(65536);
            uint64_t wAt = 0;
            size_t wLen = 0;
            // The window holding `pos`, read from `pos` when it doesn't: false past the end
            auto hold = [&](uint64_t pos) {
                if (pos >= wAt && pos - wAt < wLen) return true;
                if (pos >= size) return false;
                wAt = pos;
                wLen = static_cast<size_t>(std::min<uint64_t>(buf.size(), size - pos));
                in.read(pos, wLen, buf.data());
                return true;
            };
            while (p + 1 < size && hold(p)) {
                const uint8_t* from = buf.data() + (p - wAt);
                size_t left = wLen - static_cast<size_t>(p - wAt);
                const void* ff = std::memchr(from, 0xFF, left);
                if (!ff) {
                    p += left;
                    continue;
                }
                uint64_t q = p + static_cast<uint64_t>(static_cast<const uint8_t*>(ff) - from);
                if (!hold(q + 1)) break;
                uint8_t b = buf[q + 1 - wAt];
                if (b == 0x00 || (b >= kRst0 && b <= kRst7)) {
                    p = q + 2;
                } else if (b == 0xFF) {
                    p = q + 1;
                } else if (b == kEoi) {
                    found = q;
                    break;
                } else {
                    // A segment between scans (a progressive file's tables, its next SOS)
                    uint8_t l2[2];
                    if (!hold(q + 2)) break;
                    l2[0] = buf[q + 2 - wAt];
                    if (!hold(q + 3)) break;
                    l2[1] = buf[q + 3 - wAt];
                    c.count();
                    p = q + 2 + be16(l2);
                }
            }
            if (found != UINT64_MAX) {
                if (found > end) c.node("scan data", end, found - end);
                c.node("EOI", found, 2);
                if (found + 2 < size)
                    c.say("trailing", found + 2,
                          "{,} bytes after the EOI marker at {} (another picture, an MPF image, or "
                          "data appended): not read",
                          {size - found - 2, found});
            } else {
                if (size > end) c.node("scan data", end, size - end);
                c.say("noEoi", size, "The JPEG ends at {} without its EOI marker: it's cut short",
                      {size});
            }
            break;
        } else {
            std::string label = name;
            if (m >= kApp0 && m <= kApp15) {
                // An APPn of another kind: its identifier, when it's printable
                size_t z = id.find('\0');
                std::string ident =
                    id.substr(0, z == std::string::npos ? std::min<size_t>(id.size(), 16) : z);
                bool printable =
                    !ident.empty() && std::all_of(ident.begin(), ident.end(),
                                                  [](char ch) { return ch >= 0x20 && ch < 0x7F; });
                if (printable) label += " " + ident;
            }
            c.node(label, at, len + 2);
        }
        at = end;
    }
    if (!sub) finishFirst(at);
}

void Jpeg::mpfSegment(uint64_t at, uint64_t len, uint64_t header, uint64_t segEnd, MpImage* sub,
                      size_t number) {
    if (sub ? sub->mpfSeen : mpfRead) {
        c.node("APP2 MPF", at, len);
        c.say("mpfTwice", at, "A second MPF segment, at {}: not read", {at});
        return;
    }
    c.openNode("APP2 MPF", at, len);
    if (sub) {
        // Another image's: its MP Attribute IFD alone, never an index
        sub->mpfSeen = true;
        MpfBlock b;
        readMpf(c, header, segEnd - header, false,
                "MPAttribute (image " + std::to_string(number) + ")", b);
        writeNodes(c, b.nodes);
    } else {
        mpfRead = true;
        mpfAt = at;
        mpfHeader = header;
        mpfEnd = segEnd;
        if (readMpf(c, header, segEnd - header, true, "MPAttribute", mpf)) readIndex(mpf.nodes);
        writeNodes(c, mpf.nodes);
    }
    c.closeNode();
}

void Jpeg::readIndex(std::vector<MediaNode>& nodes) {
    const uint64_t room = (mpfEnd - mpfHeader) / 16;
    if (!mpf.hasCount || !mpf.hasEntries) {
        c.say("mpfIndex", mpfHeader,
              "The MPF index at {} has no {}: the file is read as if it had none",
              {mpfHeader, mpf.hasCount ? "MPEntry" : "NumberOfImages"});
        return;
    }
    // A count the segment can't hold is refused before anything is allocated
    if (mpf.count == 0 || mpf.count > room) {
        c.say("mpfCount", mpfHeader,
              "The MPF index at {} says it has {,} images, and its segment holds {,} entries at "
              "most: the file is read as if it had none",
              {mpfHeader, mpf.count, room});
        return;
    }
    if (mpf.entriesSize != mpf.count * 16) {
        c.say("mpfEntries", mpf.entriesAt,
              "The MPF index at {} says it has {,} images, and its MPEntry holds {,} bytes, not "
              "{,}: the file is read as if it had none",
              {mpfHeader, mpf.count, mpf.entriesSize, mpf.count * 16});
        return;
    }
    c.count(mpf.count);
    std::vector<uint8_t> e(static_cast<size_t>(mpf.entriesSize));
    if (!in.read(mpf.entriesAt, e.size(), e.data())) return;
    auto u16 = [&](const uint8_t* p) { return mpf.le ? le16(p) : be16(p); };
    auto u32 = [&](const uint8_t* p) { return mpf.le ? le32(p) : be32(p); };
    MediaNode entries{"MP entries", mpf.entriesAt, mpf.entriesSize, {}};
    for (uint64_t k = 0; k < mpf.count; ++k) {
        const uint8_t* p = e.data() + k * 16;
        MpImage im;
        im.attr = u32(p);
        im.size = u32(p + 4);
        im.rel = u32(p + 8);
        im.dep1 = u16(p + 12);
        im.dep2 = u16(p + 14);
        // The first image's data offset is 0: it starts the file
        im.abs = k == 0 ? 0 : mpfHeader + im.rel;
        im.inFile = im.abs <= in.size() && im.size <= in.size() - im.abs;
        images.push_back(im);
        entries.children.push_back({mpWords("MP entry", static_cast<size_t>(k + 1), im.type()),
                                    mpf.entriesAt + k * 16,
                                    16,
                                    {}});
    }
    nodes.push_back(std::move(entries));
    insertionSort(nodes,
                  [](const MediaNode& a, const MediaNode& b) { return a.offset < b.offset; });
    if (images[0].rel != 0) {
        c.say("mpfIndex", mpf.entriesAt,
              "The MPF index's first entry says its image is at {}, not 0 (the first image's): the "
              "file is read as if it had none",
              {images[0].rel});
        return;
    }
    indexOk = true;
}

bool Jpeg::firstFits(uint64_t scanAt) {
    const uint64_t n = images[0].size;
    uint8_t b[2];
    if (n >= scanAt + 2 && n <= in.size() && in.read(n - 2, 2, b) && b[0] == 0xFF && b[1] == kEoi)
        return true;
    c.say("mpfFirst", mpfHeader,
          "The MPF index says the first image is {,} bytes, and no EOI marker ends it there: the "
          "file is read as if it had none",
          {n});
    indexOk = false;
    return false;
}

void Jpeg::otherImages(uint64_t firstEnd) {
    const uint64_t size = in.size();
    std::vector<size_t> order;
    for (size_t k = 1; k < images.size(); ++k) {
        MpImage& im = images[k];
        if (!im.inFile)
            c.say("mpfOutside", im.abs,
                  "The MPF image {} ({,} bytes at {}) runs past the end of the file ({}): not read",
                  {k + 1, im.size, im.abs, size});
        order.push_back(k);
    }
    insertionSort(order, [&](size_t a, size_t b) { return images[a].abs < images[b].abs; });
    // Every stated image's bytes, clipped to the file, are its own, read or not: the gap and
    // trailing warnings name only bytes no image claims
    uint64_t covered = firstEnd;
    for (size_t k : order) {
        MpImage& im = images[k];
        const uint64_t lo = std::min(im.abs, size);
        const uint64_t hi = im.size > size - lo ? size : lo + im.size;
        if (lo >= hi) {
            if (im.inFile)
                c.say("mpfNotSoi", im.abs, "The MPF image {} at {} has no bytes: not read",
                      {k + 1, im.abs});
            continue;
        }
        if (im.abs < covered) {
            c.say("mpfOverlap", im.abs,
                  "The MPF image {} at {} overlaps the image before it, which ends at {}: not read",
                  {k + 1, im.abs, covered});
            covered = std::max(covered, hi);
            continue;
        }
        if (lo > covered)
            c.say("mpfGap", covered, "{,} bytes between the images, at {}, aren't an MPF image's",
                  {lo - covered, covered});
        covered = hi;
        if (!im.inFile) continue;
        uint8_t b[2];
        if (im.size < 4 || !in.read(im.abs, 2, b) || b[0] != 0xFF || b[1] != kSoi) {
            c.say("mpfNotSoi", im.abs, "The MPF image {} at {} doesn't start with SOI: not read",
                  {k + 1, im.abs});
            continue;
        }
        im.endsEoi = in.read(im.abs + im.size - 2, 2, b) && b[0] == 0xFF && b[1] == kEoi;
        if (!im.endsEoi)
            c.say("mpfNoEoi", im.abs + im.size - 2,
                  "The MPF image {} doesn't end with EOI at {}, its stated end",
                  {k + 1, im.abs + im.size - 2});
        im.walked = true;
        c.openNode(mpWords("image", k + 1, im.type()), im.abs, im.size);
        walk(im.abs, im.abs + im.size, &im, k + 1);
        c.closeNode();
        c.picture(im.abs, im.size, "mpf", "jpeg:MPF", "image/jpeg");
    }
    if (covered < size)
        c.say("trailing", covered,
              "{,} bytes after the last image the MPF index states, which ends at {}: not read",
              {size - covered, covered});
}

void Jpeg::finishFirst(uint64_t at) {
    if (!sos && sof)
        c.say("noScan", at, "No scan (SOS) before the end: the JPEG has no image data");
    // Its colours, as JFIF or Adobe's APP14 state them
    if (adobe && sof) {
        const char* cs = adobeTransform == 1   ? "YCbCr"
                         : adobeTransform == 2 ? "YCCK"
                         : adobeTransform == 0 ? (components == 3   ? "RGB"
                                                  : components == 4 ? "CMYK"
                                                                    : nullptr)
                                               : nullptr;
        if (cs) {
            c.image.colorKey = "colorSpace";
            c.image.colorText = cs;
        }
    } else if (jfif && sof && (components == 1 || components == 3)) {
        c.image.colorKey = "colorSpace";
        c.image.colorText = components == 1 ? "greyscale" : "YCbCr";
    }
    // The ICC profile's parts, joined by their sequence: 1 to their count, each once
    if (!icc.empty()) {
        insertionSort(icc, [](const IccPart& a, const IccPart& b) { return a.seq < b.seq; });
        bool ok = true;
        int total = icc[0].total;
        if (static_cast<int>(icc.size()) != total) ok = false;
        for (size_t i = 0; ok && i < icc.size(); ++i)
            if (icc[i].seq != static_cast<int>(i) + 1 || icc[i].total != total) ok = false;
        c.icc.present = true;
        c.icc.source = "jpeg:APP2";
        c.icc.parts = static_cast<int>(icc.size());
        uint64_t lo = UINT64_MAX, hi = 0, sum = 0;
        for (auto& p : icc) {
            lo = std::min(lo, p.offset);
            hi = std::max(hi, p.offset + p.size);
            sum += p.size;
        }
        c.icc.offset = lo;
        c.icc.size = hi - lo;
        c.icc.profileSize = sum;
        if (ok) {
            std::string profile;
            for (auto& p : icc) {
                if (profile.size() + p.size > kMaxInflate) {
                    ok = false;
                    break;
                }
                profile += in.str(p.offset, static_cast<size_t>(p.size));
            }
            if (ok) readIcc(c, profile, lo);
        }
        if (!ok)
            c.say("iccParts", lo,
                  "The ICC profile's {} APP2 parts aren't its parts 1 to {}, each once: it isn't "
                  "read",
                  {icc.size(), total});
    }
}

void Jpeg::writeMpf() {
    auto& m = c.mpf();
    if (!mpf.version.empty()) m.string("version", mpf.version);
    m.string("byteOrder", mpf.le ? "little-endian" : "big-endian");
    m.number("start", mpfHeader);
    m.number("end", mpfEnd);
    if (mpf.hasCount) m.number("count", mpf.count);
    if (images.empty()) return;
    m.beginArray("images");
    for (size_t k = 0; k < images.size(); ++k) {
        const MpImage& im = images[k];
        if (im.inFile)
            m.objectAt(im.abs, im.size);
        else
            m.beginObject("");
        m.number("index", k + 1);
        m.number("type", im.type());
        if (const char* w = mpTypeName(im.type())) m.string("typeName", w);
        uint32_t format = (im.attr >> 24) & 7;
        m.number("dataFormat", format);
        if (format == 0) m.string("dataFormatName", "JPEG");
        m.boolean("dependentParent", ((im.attr >> 31) & 1) != 0);
        m.boolean("dependentChild", ((im.attr >> 30) & 1) != 0);
        m.boolean("representative", ((im.attr >> 29) & 1) != 0);
        m.number("offset", im.abs);
        m.number("dataOffset", im.rel);
        m.number("size", im.size);
        if (im.dep1 || im.dep2) {
            m.beginArray("dependent");
            if (im.dep1) m.number("", im.dep1);
            if (im.dep2) m.number("", im.dep2);
            m.end();
        }
        if (im.walked) m.boolean("read", true);
        if (im.hasDims) {
            m.number("width", im.width);
            m.number("height", im.height);
        }
        if (im.hasXmp) {
            m.beginObject("xmp");
            std::string packet;
            if (im.xmpSize <= kMaxXmp) packet = in.str(im.xmpAt, static_cast<size_t>(im.xmpSize));
            if (im.xmpSize <= kMaxXmp && record::validUtf8(packet))
                m.string("text", packet);
            else
                m.null("text");
            m.number("start", im.xmpAt);
            m.number("end", im.xmpAt + im.xmpSize);
            m.end();
        }
        m.end();
    }
    m.end();
}

} // namespace

void parseJpeg(Ctx& c) {
    Jpeg j(c);
    j.read();
}

} // namespace bineye::media
