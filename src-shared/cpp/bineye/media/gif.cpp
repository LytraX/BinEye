// Parse media's GIF reader (GIF89a, CompuServe 1990): the logical screen, the global
// colour table's size, every frame's descriptor, the graphic control extensions, NETSCAPE2.0's loop
// count, the comment extensions. A frame's LZW data is skipped by its sub-blocks' lengths, never
// decoded: one byte read per sub-block.
#include "media/internal.h"
#include "media/gif_blocks.h"

#include <algorithm>

namespace bineye::media {

void parseGif(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    GifScreen screen;
    if (!in.read(0, GifScreen::kSize, screen.head)) throw MediaError("gifShort");
    const uint8_t* h = screen.head;
    auto& d = c.details();
    d.string("version", std::string(reinterpret_cast<const char*>(h + 3), 3));
    c.node("header", 0, 6);
    c.node("logical screen descriptor", 6, 7);
    c.image.hasWidth = c.image.hasHeight = true;
    c.image.width = screen.width();
    c.image.height = screen.height();
    uint8_t packed = screen.packed();
    bool gct = packed & 0x80;
    d.number("colorResolution", ((packed >> 4) & 7) + 1);
    d.boolean("globalColorTable", gct);
    uint64_t at = 13;
    if (gct) {
        uint64_t entries = screen.colours();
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
    GifControl control;
    GifBlock block;
    const auto most = [](uint8_t label) -> size_t {
        if (label == 0xFE) return kMaxComment + 1;
        return label == 0xFF || label == 0xF9 ? GifControl::kData : 0;
    };
    const auto tick = [&] {
        if (c.opt.checkCancel) c.opt.checkCancel();
    };
    std::unique_ptr<record::TreeBuilder> framesB;
    while (at < size) {
        const GifStep step = gifBlock(in, at, block, most, tick);
        const uint64_t end = block.end;
        c.count();
        if (step == GifStep::Trailer) {
            c.node("trailer", at, 1);
            trailer = true;
            if (at + 1 < size)
                c.say("trailing", at + 1, "{,} bytes after the GIF's trailer, from {}: not read",
                      {size - at - 1, at + 1});
            break;
        }
        if (block.first == 0x21) {
            if (step == GifStep::CutHead) {
                c.say("truncated", at, "The GIF ends inside an extension, at {}", {at});
                break;
            }
            if (step == GifStep::Cut) {
                c.say("truncated", at, "The GIF ends inside the extension at {}", {at});
                c.node("extension", at, size - at);
                break;
            }
            const uint8_t lab = block.label;
            const std::string& data = block.data;
            control.take(block);
            if (lab == 0xF9) {
                c.node("graphic control extension", at, end - at);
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
        if (block.first == 0x2C) {
            if (step == GifStep::CutHead) {
                c.say("truncated", at, "The GIF ends inside an image descriptor, at {}", {at});
                break;
            }
            const bool cut = step == GifStep::Cut;
            c.node("frame " + std::to_string(frames), at, end - at);
            if (!framesB) {
                framesB = std::make_unique<record::TreeBuilder>(c.rec);
                framesB->beginDetached("frames", true);
            }
            auto& fb = *framesB;
            fb.objectAt(at, end - at);
            fb.number("left", block.left());
            fb.number("top", block.top());
            fb.number("width", block.width());
            fb.number("height", block.height());
            fb.boolean("interlaced", block.interlaced());
            if (block.colours()) fb.number("localColors", block.colours());
            if (control.there) {
                fb.number("delay", control.delay);
                fb.number("disposal", uint64_t{control.disposal});
                if (control.transparent >= 0)
                    fb.number("transparentIndex", static_cast<uint64_t>(control.transparent));
            }
            fb.number("offset", at);
            fb.number("size", end - at);
            fb.end();
            control = {};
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
              {at, spacedHex(&block.first, 1)});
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
