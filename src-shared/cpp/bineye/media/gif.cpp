// Parse media's GIF reader (task 145; GIF89a, CompuServe 1990): the logical screen, the global
// colour table's size, every frame's descriptor, the graphic control extensions, NETSCAPE2.0's loop
// count, the comment extensions. A frame's LZW data is skipped by its sub-blocks' lengths, never
// decoded: one byte read per sub-block.
#include "media/internal.h"

#include <algorithm>

namespace bineye::media {
namespace {

// Skips sub-blocks from `at`: returns past the terminator, or UINT64_MAX when the file ends first.
// `collect`: their bytes (a comment, an application extension's data), up to `max`
uint64_t subBlocks(Ctx& c, uint64_t at, std::string* collect, size_t max, uint64_t& blocks) {
    blocks = 0;
    for (;;) {
        uint8_t n;
        if (!c.in.read(at, 1, &n)) return UINT64_MAX;
        if (n == 0) return at + 1;
        if (!c.in.has(at + 1, n)) return UINT64_MAX;
        if (collect && collect->size() < max) {
            size_t take = std::min<size_t>(n, max - collect->size());
            *collect += c.in.str(at + 1, take);
        }
        at += 1 + uint64_t{n};
        if ((++blocks & 0xFFFF) == 0 && c.opt.checkCancel) c.opt.checkCancel();
    }
}

} // namespace

void parseGif(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    uint8_t h[13];
    if (!in.read(0, 13, h)) throw MediaError("gifShort");
    auto& d = c.details();
    d.string("version", std::string(reinterpret_cast<char*>(h + 3), 3));
    c.node("header", 0, 6);
    c.node("logical screen descriptor", 6, 7);
    c.image.hasWidth = c.image.hasHeight = true;
    c.image.width = le16(h + 6);
    c.image.height = le16(h + 8);
    uint8_t packed = h[10];
    bool gct = packed & 0x80;
    d.number("colorResolution", ((packed >> 4) & 7) + 1);
    d.boolean("globalColorTable", gct);
    uint64_t at = 13;
    if (gct) {
        uint64_t entries = uint64_t{2} << (packed & 7);
        d.number("globalColors", entries);
        d.boolean("globalColorTableSorted", (packed & 0x08) != 0);
        d.number("backgroundColorIndex", h[11]);
        if (!in.has(at, entries * 3)) {
            c.say("truncated", at, "The GIF ends inside its global colour table, at {}", {at});
            return;
        }
        c.node("global colour table", at, entries * 3);
        at += entries * 3;
    }
    if (h[12]) d.number("pixelAspectRatio", h[12]);
    uint64_t frames = 0;
    bool trailer = false;
    // The graphic control extension that applies to the next frame
    bool gce = false;
    uint64_t delay = 0;
    int disposal = 0, transparent = -1;
    std::unique_ptr<record::TreeBuilder> framesB;
    while (at < size) {
        uint8_t b;
        in.read(at, 1, &b);
        c.count();
        if (b == 0x3B) {
            c.node("trailer", at, 1);
            trailer = true;
            if (at + 1 < size)
                c.say("trailing", at + 1, "{,} bytes after the GIF's trailer, from {}: not read",
                      {size - at - 1, at + 1});
            break;
        }
        if (b == 0x21) {
            uint8_t lab;
            if (!in.read(at + 1, 1, &lab)) {
                c.say("truncated", at, "The GIF ends inside an extension, at {}", {at});
                break;
            }
            uint64_t blocks = 0;
            std::string data;
            bool keep = lab == 0xFE || lab == 0xFF || lab == 0xF9;
            uint64_t end = subBlocks(c, at + 2, keep ? &data : nullptr,
                                     lab == 0xFE ? kMaxComment + 1 : 512, blocks);
            if (end == UINT64_MAX) {
                c.say("truncated", at, "The GIF ends inside the extension at {}", {at});
                c.node("extension", at, size - at);
                break;
            }
            if (lab == 0xF9) {
                c.node("graphic control extension", at, end - at);
                if (data.size() >= 4) {
                    const auto* p = reinterpret_cast<const uint8_t*>(data.data());
                    gce = true;
                    disposal = (p[0] >> 2) & 7;
                    delay = le16(p + 1);
                    transparent = (p[0] & 1) ? p[3] : -1;
                }
            } else if (lab == 0xFE) {
                c.node("comment extension", at, end - at);
                auto& cm = c.comments();
                cm.objectAt(at, end - at);
                cm.string("source", "gif:comment");
                std::string t = data.substr(0, std::min<size_t>(data.size(), kMaxComment));
                bool ascii = std::all_of(t.begin(), t.end(), [](char ch) {
                    return static_cast<unsigned char>(ch) < 0x80;
                });
                if (ascii) {
                    cm.string("text", t);
                    if (!t.empty()) c.tag("gif:comment", "comment", cutUtf8(t, kMaxText));
                } else {
                    cm.null("text");
                    cm.string("textHex", hex(t.substr(0, static_cast<size_t>(kMaxHexBytes))));
                    cm.string("textError", "notAscii");
                }
                if (data.size() > kMaxComment) {
                    cm.boolean("textCut", true);
                    c.say("textCut", at,
                          "The GIF comment at {} is longer than {,} bytes: the record keeps its "
                          "first {,}",
                          {at, kMaxComment, kMaxComment});
                }
                cm.number("start", at);
                cm.number("end", end);
                cm.end();
            } else if (lab == 0xFF) {
                // An application's: its identifier and code (the first sub-block, 11 bytes)
                std::string ident = data.substr(0, std::min<size_t>(data.size(), 11));
                bool printable = std::all_of(ident.begin(), ident.end(),
                                             [](char ch) { return ch >= 0x20 && ch < 0x7F; });
                c.node("application extension" +
                           (printable && !ident.empty() ? " " + ident : std::string()),
                       at, end - at);
                if ((ident == "NETSCAPE2.0" || ident == "ANIMEXTS1.0") && data.size() >= 14 &&
                    data[11] == 1) {
                    d.number("loops", le16(reinterpret_cast<const uint8_t*>(data.data()) + 12));
                    d.string("loopsFrom", ident);
                }
            } else if (lab == 0x01) {
                c.node("plain text extension", at, end - at);
            } else {
                c.node("extension 0x" + hex(&lab, 1), at, end - at);
            }
            at = end;
            continue;
        }
        if (b == 0x2C) {
            uint8_t f[10];
            if (!in.read(at, 10, f)) {
                c.say("truncated", at, "The GIF ends inside an image descriptor, at {}", {at});
                break;
            }
            uint64_t p = at + 10;
            bool lct = f[9] & 0x80;
            uint64_t lctEntries = lct ? uint64_t{2} << (f[9] & 7) : 0;
            p += lctEntries * 3;
            uint64_t blocks = 0;
            uint64_t end = p < size ? subBlocks(c, p + 1, nullptr, 0, blocks) : UINT64_MAX;
            bool cut = end == UINT64_MAX;
            uint64_t stop = cut ? size : end;
            c.node("frame " + std::to_string(frames), at, stop - at);
            if (!framesB) {
                framesB = std::make_unique<record::TreeBuilder>(c.rec);
                framesB->beginDetached("frames", true);
            }
            auto& fb = *framesB;
            fb.objectAt(at, stop - at);
            fb.number("left", le16(f + 1));
            fb.number("top", le16(f + 3));
            fb.number("width", le16(f + 5));
            fb.number("height", le16(f + 7));
            fb.boolean("interlaced", (f[9] & 0x40) != 0);
            if (lct) fb.number("localColors", lctEntries);
            if (gce) {
                fb.number("delay", delay);
                fb.number("disposal", static_cast<uint64_t>(disposal));
                if (transparent >= 0)
                    fb.number("transparentIndex", static_cast<uint64_t>(transparent));
            }
            fb.number("offset", at);
            fb.number("size", stop - at);
            fb.end();
            gce = false;
            ++frames;
            if (cut) {
                c.say("truncated", at, "The GIF ends inside frame {}'s data, which starts at {}",
                      {frames - 1, at});
                break;
            }
            at = end;
            continue;
        }
        c.say("block", at, "A block was due at {}, and the byte there is {}: the rest isn't read",
              {at, spacedHex(&b, 1)});
        break;
    }
    if (!trailer && at >= size)
        c.say("noTrailer", size, "The GIF ends at {} without its trailer (3B): it's cut short",
              {size});
    c.image.hasFrames = true;
    c.image.frames = frames;
    if (framesB) {
        framesB->end();
        d.attach(framesB->item());
    }
}

} // namespace bineye::media
