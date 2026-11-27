// Parse media's WebP reader (task 145; RFC 9649): the RIFF chunks, VP8's, VP8L's and VP8X's headers
// for the size, ANIM and ANMF for the frames, ICCP, EXIF and XMP. No bitstream decoded: a VP8
// frame's first 10 bytes and a VP8L's first 5 are all that's read of them.
#include "media/internal.h"
#include "media/riff.h"

namespace bineye::media {

void parseWebp(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    uint8_t h[12];
    if (!in.read(0, 12, h)) throw MediaError("webpShort");
    uint64_t riff = le32(h + 4);
    c.node("RIFF header", 0, 12);
    auto& d = c.details();
    uint64_t end = std::min<uint64_t>(size, riff + 8);
    if (riff + 8 > size)
        c.say("truncated", 4,
              "The RIFF header says the file is {,} bytes, and it's {,}: it's cut short",
              {riff + 8, size});
    else if (riff + 8 < size)
        c.say("trailing", riff + 8, "{,} bytes after the RIFF data, from {}: not read",
              {size - riff - 8, riff + 8});
    uint64_t at = 12;
    bool vp8x = false, anim = false;
    uint64_t frames = 0;
    std::unique_ptr<record::TreeBuilder> framesB;
    // A VP8 or VP8L frame's size, from its first bytes; false when they aren't one
    auto bitstream = [&](const std::string& type, uint64_t data, uint64_t len, uint64_t& w,
                         uint64_t& hgt, bool& alpha) {
        alpha = false;
        if (type == "VP8 ") {
            uint8_t f[10];
            if (len < 10 || !in.read(data, 10, f)) return false;
            // A key frame (bit 0 clear), its start code 9D 01 2A, then 14-bit sizes
            if ((f[0] & 1) || f[3] != 0x9D || f[4] != 0x01 || f[5] != 0x2A) return false;
            w = le16(f + 6) & 0x3FFF;
            hgt = le16(f + 8) & 0x3FFF;
            return true;
        }
        if (type == "VP8L") {
            uint8_t f[5];
            if (len < 5 || !in.read(data, 5, f) || f[0] != 0x2F) return false;
            uint32_t bits = le32(f + 1);
            w = (bits & 0x3FFF) + 1;
            hgt = ((bits >> 14) & 0x3FFF) + 1;
            alpha = (bits >> 28) & 1;
            return true;
        }
        return false;
    };
    while (at + 8 <= end) {
        // RIFF's chunks, on riff.h's reader (task 157)
        riff::Chunk chunk;
        riff::readChunk(in, at, end, false, chunk);
        c.count();
        const std::string type = chunk.name;
        uint64_t len = chunk.size, data = chunk.data();
        uint64_t next = chunk.next();
        if (chunk.cut) {
            c.say("truncated", at,
                  "The chunk {} at {} is {,} bytes long, past the RIFF data's end ({})",
                  {type, at, len + 8, end});
            c.node(type, at, end - at);
            break;
        }
        if (type == "VP8X") {
            c.node(type, at, len + 8);
            uint8_t f[10];
            if (len < 10 || !in.read(data, 10, f)) {
                c.say("vp8x", at, "The VP8X chunk at {} is too short", {at});
            } else {
                vp8x = true;
                d.string("kind", "extended (VP8X)");
                d.boolean("icc", f[0] & 0x20);
                d.boolean("alpha", f[0] & 0x10);
                d.boolean("exif", f[0] & 0x08);
                d.boolean("xmp", f[0] & 0x04);
                d.boolean("animation", f[0] & 0x02);
                anim = f[0] & 0x02;
                c.image.hasWidth = c.image.hasHeight = true;
                c.image.width = uint64_t{le24(f + 4)} + 1;
                c.image.height = uint64_t{le24(f + 7)} + 1;
            }
        } else if (type == "VP8 " || type == "VP8L") {
            c.node(type, at, len + 8);
            uint64_t w = 0, hh = 0;
            bool alpha = false;
            if (!bitstream(type, data, len, w, hh, alpha)) {
                c.say("bitstream", at, "The {} chunk at {} doesn't start as its format does",
                      {type, at});
            } else if (!vp8x) {
                d.string("kind", type == "VP8 " ? "lossy (VP8)" : "lossless (VP8L)");
                c.image.hasWidth = c.image.hasHeight = true;
                c.image.width = w;
                c.image.height = hh;
                if (type == "VP8L") d.boolean("alpha", alpha);
            }
        } else if (type == "ANIM") {
            c.node(type, at, len + 8);
            uint8_t f[6];
            if (len >= 6 && in.read(data, 6, f)) {
                d.string("backgroundColor", hex(f, 4));
                d.number("loops", le16(f + 4));
            }
        } else if (type == "ANMF") {
            c.openNode(type, at, len + 8);
            uint8_t f[16];
            if (len >= 16 && in.read(data, 16, f)) {
                if (!framesB) {
                    framesB = std::make_unique<record::TreeBuilder>(c.rec);
                    framesB->beginDetached("frames", true);
                }
                auto& fb = *framesB;
                fb.objectAt(at, len + 8);
                fb.number("x", uint64_t{le24(f)} * 2);
                fb.number("y", uint64_t{le24(f + 3)} * 2);
                fb.number("width", uint64_t{le24(f + 6)} + 1);
                fb.number("height", uint64_t{le24(f + 9)} + 1);
                fb.number("duration", le24(f + 12));
                fb.string("blending", (f[15] & 2) ? "none" : "alpha");
                fb.string("disposal", (f[15] & 1) ? "background" : "none");
                fb.number("offset", at);
                fb.number("size", len + 8);
                fb.end();
                ++frames;
                // Its frame's own chunks
                uint64_t p = data + 16, fend = data + len;
                while (p + 8 <= fend) {
                    riff::Chunk sub;
                    riff::readChunk(in, p, fend, false, sub);
                    c.count();
                    if (sub.cut) break;
                    c.node(sub.name, p, sub.size + 8);
                    p = sub.next();
                }
            } else {
                c.say("anmf", at, "The ANMF chunk at {} is too short", {at});
            }
            c.closeNode();
        } else if (type == "ICCP") {
            c.node(type, at, len + 8);
            if (!c.icc.present) {
                c.icc.present = true;
                c.icc.source = "webp:ICCP";
                c.icc.offset = data;
                c.icc.size = len;
                c.icc.profileSize = len;
                c.icc.parts = 1;
                if (len <= kMaxInflate) readIcc(c, in.str(data, static_cast<size_t>(len)), data);
            }
        } else if (type == "EXIF") {
            c.openNode(type, at, len + 8);
            uint64_t o = data, n = len;
            // RFC 9649 has the TIFF header first; some writers put JPEG's "Exif\0\0" before it
            std::string head = in.str(data, static_cast<size_t>(std::min<uint64_t>(len, 6)));
            if (head == std::string("Exif\0\0", 6)) {
                c.say("exifPrefix", data, "The EXIF chunk at {}{}",
                      {at,
                       " starts with JPEG's \"Exif\\0\\0\", which RFC 9649 doesn't have: read "
                       "after it"});
                o += 6;
                n -= 6;
            }
            parseExif(c, o, n);
            c.closeNode();
        } else if (type == "XMP ") {
            c.node(type, at, len + 8);
            if (!c.xmp.present) {
                c.xmp.present = true;
                c.xmp.source = "webp:XMP";
                c.xmp.offset = data;
                c.xmp.size = std::min<uint64_t>(len, kMaxXmp);
                readXmpTags(c, in.str(data, static_cast<size_t>(c.xmp.size)), data);
            }
        } else {
            c.node(type, at, len + 8);
        }
        at = next;
    }
    if (anim) {
        c.image.hasFrames = true;
        c.image.frames = frames;
    }
    if (framesB) {
        framesB->end();
        d.attach(framesB->item());
    }
}

} // namespace bineye::media
