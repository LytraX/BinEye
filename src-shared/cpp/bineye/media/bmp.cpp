// Parse media's BMP reader (task 145; Microsoft's BITMAPFILEHEADER, BITMAPCOREHEADER,
// BITMAPINFOHEADER, BITMAPV4HEADER and BITMAPV5HEADER, with the 52- and 56-byte headers that add
// the masks and the OS/2 2.x header's common part): every header version's fields as it states
// them, the colour space of V4 and V5, an embedded or linked profile's range. No pixel read.
#include "media/internal.h"

#include <algorithm>

namespace bineye::media {
namespace {

const char* compressionWords(uint32_t v) {
    switch (v) {
    case 0:
        return "BI_RGB";
    case 1:
        return "BI_RLE8";
    case 2:
        return "BI_RLE4";
    case 3:
        return "BI_BITFIELDS";
    case 4:
        return "BI_JPEG";
    case 5:
        return "BI_PNG";
    case 6:
        return "BI_ALPHABITFIELDS";
    case 11:
        return "BI_CMYK";
    case 12:
        return "BI_CMYKRLE8";
    case 13:
        return "BI_CMYKRLE4";
    default:
        return nullptr;
    }
}

const char* headerName(uint32_t n) {
    switch (n) {
    case 12:
        return "BITMAPCOREHEADER";
    case 40:
        return "BITMAPINFOHEADER";
    case 52:
        return "BITMAPV2INFOHEADER";
    case 56:
        return "BITMAPV3INFOHEADER";
    case 64:
        return "OS/2 2.x BITMAPINFOHEADER2";
    case 108:
        return "BITMAPV4HEADER";
    case 124:
        return "BITMAPV5HEADER";
    default:
        return "DIB header";
    }
}

} // namespace

void parseBmp(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    uint8_t f[18];
    if (!in.read(0, 18, f)) throw MediaError("bmpShort");
    uint64_t fileSize = le32(f + 2), pixels = le32(f + 10);
    uint32_t dib = le32(f + 14);
    auto& d = c.details();
    // The structure, in the file's order at the end (a V5 profile may follow the pixels)
    std::vector<std::pair<uint64_t, std::pair<std::string, uint64_t>>> nodes;
    auto add = [&](const std::string& name, uint64_t at, uint64_t n) {
        nodes.push_back({at, {name, n}});
    };
    auto flush = [&]() {
        insertionSort(nodes, [](const auto& x, const auto& y) { return x.first < y.first; });
        for (auto& n : nodes) c.node(n.second.first, n.first, n.second.second);
    };
    add("BITMAPFILEHEADER", 0, 14);
    d.string("header", headerName(dib));
    d.number("headerSize", dib);
    d.number("fileSize", fileSize);
    d.number("pixelOffset", pixels);
    if (fileSize != size)
        c.say("fileSize", 2, "The file header says the file is {,} bytes, and it's {,}",
              {fileSize, size});
    std::vector<uint8_t> h(dib);
    if (!in.read(14, dib, h.data())) {
        c.say("truncated", 14, "The BMP ends inside its {}, at {}",
              {std::string(headerName(dib)), size});
        add(headerName(dib), 14, size - 14);
        flush();
        return;
    }
    c.count();
    add(headerName(dib), 14, dib);
    const uint8_t* p = h.data();
    uint64_t bits = 0, colors = 0;
    uint32_t compression = 0;
    bool core = dib == 12;
    uint64_t profileAt = 0;
    if (core) {
        c.image.hasWidth = c.image.hasHeight = true;
        c.image.width = le16(p + 4);
        c.image.height = le16(p + 6);
        bits = le16(p + 10);
        d.number("planes", le16(p + 8));
    } else {
        int32_t w = static_cast<int32_t>(le32(p + 4)), hh = static_cast<int32_t>(le32(p + 8));
        c.image.hasWidth = c.image.hasHeight = true;
        c.image.width = static_cast<uint64_t>(w < 0 ? -static_cast<int64_t>(w) : w);
        c.image.height = static_cast<uint64_t>(hh < 0 ? -static_cast<int64_t>(hh) : hh);
        if (w < 0) c.say("width", 18, "The BMP's width is negative ({})", {w});
        d.boolean("topDown", hh < 0);
        d.number("planes", le16(p + 12));
        bits = le16(p + 14);
        compression = le32(p + 16);
        d.number("compression", compression);
        if (dib != 64)
            if (const char* w2 = compressionWords(compression)) d.string("compressionMeaning", w2);
        d.number("imageSize", le32(p + 20));
        int32_t xr = static_cast<int32_t>(le32(p + 24)), yr = static_cast<int32_t>(le32(p + 28));
        c.image.hasResolution = true;
        c.image.resX = std::to_string(xr);
        c.image.resY = std::to_string(yr);
        c.image.resUnit = "metre";
        c.image.resSource = "bmp";
        colors = le32(p + 32);
        d.number("colorsUsed", colors);
        d.number("colorsImportant", le32(p + 36));
    }
    c.image.bitDepth = std::to_string(bits);
    if (dib >= 52 && dib != 64) {
        d.string("redMask", hex(p + 40, 4));
        d.string("greenMask", hex(p + 44, 4));
        d.string("blueMask", hex(p + 48, 4));
    }
    if (dib >= 56 && dib != 64) d.string("alphaMask", hex(p + 52, 4));
    uint64_t after = 14 + dib;
    // BITMAPINFOHEADER's BI_BITFIELDS masks come after it (three DWORDs; four with
    // BI_ALPHABITFIELDS)
    if (dib == 40 && (compression == 3 || compression == 6)) {
        uint64_t n = compression == 3 ? 12 : 16;
        if (in.has(after, n)) {
            add("bit masks", after, n);
            after += n;
        }
    }
    if (dib >= 108 && dib != 64) {
        uint32_t cs = le32(p + 56);
        d.number("csType", cs);
        const char* w = cs == 0            ? "LCS_CALIBRATED_RGB"
                        : cs == 0x73524742 ? "LCS_sRGB"
                        : cs == 0x57696E20 ? "LCS_WINDOWS_COLOR_SPACE"
                        : cs == 0x4C494E4B ? "PROFILE_LINKED"
                        : cs == 0x4D424544 ? "PROFILE_EMBEDDED"
                                           : nullptr;
        if (w) {
            d.string("csTypeMeaning", w);
            c.image.colorKey = "colorSpace";
            c.image.colorText = w;
        }
    }
    if (dib == 124) {
        uint32_t intent = le32(p + 108), pd = le32(p + 112), ps = le32(p + 116);
        d.number("intent", intent);
        const char* iw = intent == 1   ? "LCS_GM_BUSINESS"
                         : intent == 2 ? "LCS_GM_GRAPHICS"
                         : intent == 4 ? "LCS_GM_IMAGES"
                         : intent == 8 ? "LCS_GM_ABS_COLORIMETRIC"
                                       : nullptr;
        if (iw) d.string("intentMeaning", iw);
        uint32_t cs = le32(p + 56);
        if ((cs == 0x4D424544 || cs == 0x4C494E4B) && ps) {
            // The profile's offset is from the BITMAPV5HEADER's start
            uint64_t po = 14 + uint64_t{pd};
            if (!in.has(po, ps)) {
                c.say("profileOutside", 14 + 112,
                      "The BMP's colour profile ({,} bytes at {}) runs past the end of the file",
                      {ps, po});
            } else if (cs == 0x4D424544) {
                add("embedded profile", po, ps);
                profileAt = po;
                c.icc.present = true;
                c.icc.source = "bmp";
                c.icc.offset = po;
                c.icc.size = ps;
                c.icc.profileSize = ps;
                c.icc.parts = 1;
                if (ps <= kMaxInflate) readIcc(c, in.str(po, ps), po);
            } else {
                add("linked profile", po, ps);
                profileAt = po;
                d.beginObject("linkedProfile");
                std::string name = in.str(po, static_cast<size_t>(std::min<uint64_t>(ps, 1024)));
                while (!name.empty() && name.back() == '\0') name.pop_back();
                // Its name is in the system's code page (Microsoft): read only when it's ASCII
                if (std::all_of(name.begin(), name.end(),
                                [](char ch) { return static_cast<unsigned char>(ch) < 0x80; }))
                    d.string("name", name);
                d.number("start", po);
                d.number("end", po + ps);
                d.end();
            }
        }
    }
    // The colour table: its entries (3 bytes each in a core header, 4 in the others)
    uint64_t entry = core ? 3 : 4;
    uint64_t tableEntries = colors ? colors : (bits && bits <= 8 ? (uint64_t{1} << bits) : 0);
    if (tableEntries && after < pixels) {
        uint64_t n = std::min(tableEntries * entry, pixels - after);
        add("colour table", after, n);
        d.number("colorTableEntries", n / entry);
    }
    if (pixels > size) {
        c.say("pixelsOutside", 10,
              "The pixel data would start at {}, past the end of the file ({})", {pixels, size});
    } else if (pixels < size) {
        // To the file's end, or to a profile that follows the pixels
        uint64_t stop = profileAt > pixels ? profileAt : size;
        add("pixel data", pixels, stop - pixels);
    }
    flush();
}

} // namespace bineye::media
