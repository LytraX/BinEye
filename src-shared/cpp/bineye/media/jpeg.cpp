// Parse media's JPEG reader (task 145): the markers to the first scan (ITU-T T.81 B.1, JFIF 1.02,
// Exif's APP1 (CIPA DC-008), XMP part 3's APP1 and its extended parts, ICC.1's APP2 parts, Adobe's
// APP14 (its Technical Note 5116) and APP13 (Photoshop's image resources, IPTC), COM). After SOS
// nothing is read, except, when the file doesn't end with EOI, to find EOI and say how many bytes
// trail it.
#include "media/internal.h"

#include <algorithm>

namespace bineye::media {
namespace {

const char* sofWords(uint8_t m) {
    switch (m) {
    case 0xC0:
        return "baseline sequential, Huffman";
    case 0xC1:
        return "extended sequential, Huffman";
    case 0xC2:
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

std::string markerName(uint8_t m) {
    static const char* d = "0123456789ABCDEF";
    if (m >= 0xE0 && m <= 0xEF) return "APP" + std::to_string(m - 0xE0);
    if (m >= 0xD0 && m <= 0xD7) return "RST" + std::to_string(m - 0xD0);
    if (sofWords(m)) return "SOF" + std::to_string(m - 0xC0);
    switch (m) {
    case 0xC4:
        return "DHT";
    case 0xC8:
        return "JPG";
    case 0xCC:
        return "DAC";
    case 0xD8:
        return "SOI";
    case 0xD9:
        return "EOI";
    case 0xDA:
        return "SOS";
    case 0xDB:
        return "DQT";
    case 0xDC:
        return "DNL";
    case 0xDD:
        return "DRI";
    case 0xDE:
        return "DHP";
    case 0xDF:
        return "EXP";
    case 0xFE:
        return "COM";
    case 0x01:
        return "TEM";
    default:
        return std::string("marker FF") + d[m >> 4] + d[m & 15];
    }
}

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

} // namespace

void parseJpeg(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    c.node("SOI", 0, 2);
    uint64_t at = 2;
    bool sof = false, eoi = false, sos = false, jfif = false, adobe = false;
    int components = 0, adobeTransform = -1;
    std::vector<IccPart> icc;
    std::string declaredGuid;
    auto& d = c.details();
    while (true) {
        uint8_t mk[2];
        if (!in.read(at, 2, mk)) {
            if (at < size)
                c.say("truncated", at, "The JPEG ends inside a marker, at {}", {at});
            else
                c.say("noEoi", at, "The JPEG ends at {} without its EOI marker: it's cut short",
                      {at});
            break;
        }
        if (mk[0] != 0xFF) {
            c.say("notMarker", at,
                  "A marker was due at {}, and the byte there is {}: the rest isn't read",
                  {at, spacedHex(mk, 1)});
            break;
        }
        // Fill bytes (FF) before a marker
        if (mk[1] == 0xFF) {
            ++at;
            continue;
        }
        c.count();
        uint8_t m = mk[1];
        const std::string name = markerName(m);
        if (m == 0xD9) {
            c.node("EOI", at, 2);
            eoi = true;
            if (at + 2 < size)
                c.say("trailing", at + 2, "{,} bytes after the EOI marker at {}{}",
                      {size - at - 2, at,
                       " (another picture, an MPF image, or data "
                       "appended): not read"});
            break;
        }
        if ((m >= 0xD0 && m <= 0xD7) || m == 0x01 || m == 0xD8) {
            c.node(name, at, 2);
            if (m == 0xD8) c.say("marker", at, "A second SOI marker at {}", {at});
            at += 2;
            continue;
        }
        uint8_t lb[2];
        if (!in.read(at + 2, 2, lb)) {
            c.say("truncated", at, "The JPEG ends inside the {} marker at {}", {name, at});
            break;
        }
        uint64_t len = be16(lb);
        if (len < 2) {
            c.say("segmentLength", at,
                  "The {} segment at {} has the length {}: the rest isn't read", {name, at, len});
            break;
        }
        uint64_t end = at + 2 + len;
        if (end > size) {
            c.say("truncated", at,
                  "The {} segment at {} is {,} bytes long, past the end of the file ({})",
                  {name, at, len + 2, size});
            c.node(name, at, size - at);
            break;
        }
        const uint64_t data = at + 4, dataLen = len - 2;
        // An APPn's identifier: its first bytes, up to 40
        std::string id = (m >= 0xE0 && m <= 0xEF)
                             ? in.str(data, static_cast<size_t>(std::min<uint64_t>(dataLen, 40)))
                             : "";
        if (m == 0xE0 && startsWith(id, "JFIF\0", 5) && dataLen >= 14) {
            c.node("APP0 JFIF", at, len + 2);
            uint8_t j[14];
            in.read(data, 14, j);
            jfif = true;
            d.string("jfifVersion",
                     std::to_string(j[5]) + "." + (j[6] < 10 ? "0" : "") + std::to_string(j[6]));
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
        } else if (m == 0xE0 && startsWith(id, "JFXX\0", 5) && dataLen >= 6) {
            c.node("APP0 JFXX", at, len + 2);
            uint8_t code = static_cast<uint8_t>(id[5]);
            // 0x10: a thumbnail coded with JPEG, the rest of the segment
            if (code == 0x10 && dataLen > 6)
                c.picture(data + 6, dataLen - 6, "thumbnail", "jfxx", "image/jpeg");
        } else if (m == 0xE1 && startsWith(id, "Exif\0\0", 6)) {
            c.openNode("APP1 Exif", at, len + 2);
            parseExif(c, data + 6, dataLen - 6);
            c.closeNode();
        } else if (m == 0xE1 && startsWith(id, "http://ns.adobe.com/xap/1.0/\0", 29)) {
            c.node("APP1 XMP", at, len + 2);
            if (!c.xmp.present) {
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
        } else if (m == 0xE1 && startsWith(id, "http://ns.adobe.com/xmp/extension/\0", 35)) {
            c.node("APP1 XMP extension", at, len + 2);
            // The GUID (32 hex digits), the full length, this part's offset, then its bytes
            if (dataLen < 35 + 40) {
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
        } else if (m == 0xE2 && startsWith(id, "ICC_PROFILE\0", 12) && dataLen >= 14) {
            c.node("APP2 ICC_PROFILE", at, len + 2);
            icc.push_back({static_cast<uint8_t>(id[12]), static_cast<uint8_t>(id[13]), data + 14,
                           dataLen - 14});
        } else if (m == 0xE2 && startsWith(id, "MPF\0", 4)) {
            c.node("APP2 MPF", at, len + 2);
        } else if (m == 0xED && startsWith(id, "Photoshop 3.0\0", 14)) {
            c.openNode("APP13 Photoshop", at, len + 2);
            parsePhotoshop(c, data + 14, dataLen - 14);
            c.closeNode();
        } else if (m == 0xEE && startsWith(id, "Adobe", 5) && dataLen >= 12) {
            c.node("APP14 Adobe", at, len + 2);
            uint8_t a[12];
            in.read(data, 12, a);
            adobe = true;
            adobeTransform = a[11];
            d.number("adobeVersion", be16(a + 5));
            d.number("adobeTransform", a[11]);
        } else if (m == 0xFE) {
            c.node("COM", at, len + 2);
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
        } else if (m == 0xDA) {
            c.node("SOS", at, len + 2);
            sos = true;
            // The scans: not read. The file ends with EOI, or EOI is searched for to measure what
            // trails it
            uint8_t tail[2] = {0, 0};
            if (size >= end + 2 && in.read(size - 2, 2, tail) && tail[0] == 0xFF &&
                tail[1] == 0xD9) {
                if (size - 2 > end) c.node("scan data", end, size - 2 - end);
                c.node("EOI", size - 2, 2);
                eoi = true;
                break;
            }
            // Search: FF 00 is a stuffed byte, FF D0-D7 a restart, FF FF fill; another marker's
            // segment is skipped by its length (a progressive file's next tables and scans).
            // Task 161 fix 1: through a window refilled only when the position leaves it, so each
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
                if (b == 0x00 || (b >= 0xD0 && b <= 0xD7)) {
                    p = q + 2;
                } else if (b == 0xFF) {
                    p = q + 1;
                } else if (b == 0xD9) {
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
                eoi = true;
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
            if (m >= 0xE0 && m <= 0xEF) {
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
    (void)eoi;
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

} // namespace bineye::media
