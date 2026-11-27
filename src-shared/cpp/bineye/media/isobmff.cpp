// Parse media's ISOBMFF box reader (task 145): isobmff.h says the rules.
#include "media/isobmff.h"

namespace bineye::media::isobmff {

Read readBox(Bytes& in, uint64_t at, uint64_t limit, Box& b) {
    b = Box{};
    b.offset = at;
    uint8_t h[16];
    if (at > limit || limit - at < 8 || !in.read(at, 8, h)) {
        b.size = limit > at ? limit - at : 0;
        b.name = "?";
        return Read::Cut;
    }
    std::memcpy(b.type, h + 4, 4);
    b.name = fourcc(b.type);
    uint64_t size = be32(h);
    b.header = 8;
    if (size == 1) {
        if (limit - at < 16 || !in.read(at + 8, 8, h + 8)) {
            b.size = limit - at;
            return Read::Cut;
        }
        size = be64(h + 8);
        b.header = 16;
    } else if (size == 0) {
        size = limit - at;
        b.toEnd = true;
    }
    if (b.is("uuid")) {
        b.uuid = true;
        if (limit - at < b.header + 16 || !in.read(at + b.header, 16, b.extended)) {
            b.size = limit - at;
            return Read::Cut;
        }
        b.header += 16;
    }
    if (size < b.header) {
        b.size = b.header;
        return Read::BadSize;
    }
    if (size > limit - at) {
        b.size = limit - at;
        return Read::Cut;
    }
    b.size = size;
    return Read::Ok;
}

bool fullBox(Bytes& in, const Box& b, uint8_t& version, uint32_t& flags) {
    uint8_t v[4];
    if (b.dataSize() < 4 || !in.read(b.data(), 4, v)) return false;
    version = v[0];
    flags = (uint32_t{v[1]} << 16) | (uint32_t{v[2]} << 8) | v[3];
    return true;
}

std::string why(Read r, const Box& b, uint64_t limit) {
    if (r == Read::BadSize)
        return "The box " + b.name + " at " + std::to_string(b.offset) +
               " has a size smaller than its header";
    return "The box " + b.name + " at " + std::to_string(b.offset) +
           " runs past the end of what holds it (" + std::to_string(limit) + ")";
}

bool container(const Box& b, uint64_t& skip) {
    static const char* const plain[] = {
        "moov", "trak", "edts", "mdia", "minf", "dinf", "stbl", "mvex", "mfra", "udta", "iprp",
        "ipco", "grpl", "strk", "strd", "sinf", "schi", "rinf", "tref", "meco", "ilst", "wave"};
    for (const char* t : plain)
        if (b.is(t)) {
            skip = 0;
            return true;
        }
    // Full boxes of boxes: meta, iref; with a count: iinf (16 or 32 bits), dref (32), stsd (32)
    if (b.is("meta") || b.is("iref")) {
        skip = 4;
        return true;
    }
    if (b.is("dref") || b.is("stsd")) {
        skip = 8;
        return true;
    }
    if (b.is("iinf")) {
        // Its count's width depends on its version, read by the caller (structure reads it)
        skip = 6;
        return true;
    }
    return false;
}

void structure(Ctx& c, uint64_t start, uint64_t end, int depth) {
    uint64_t at = start;
    while (at < end) {
        Box b;
        Read r = readBox(c.in, at, end, b);
        c.count();
        if (r != Read::Ok) {
            c.say("box", at, "{}", {why(r, b, end)});
            if (b.size) c.node(b.name, at, b.size);
            return;
        }
        uint64_t skip = 0;
        if (container(b, skip) && depth < kMaxBoxDepth) {
            if (b.is("iinf")) {
                uint8_t v = 0;
                uint32_t f = 0;
                if (fullBox(c.in, b, v, f)) skip = v == 0 ? 6 : 8;
            }
            // QuickTime's meta isn't a full box (task 158): its hdlr comes first
            uint8_t h[8];
            if (b.is("meta") && b.dataSize() >= 8 && c.in.read(b.data(), 8, h) &&
                std::memcmp(h + 4, "hdlr", 4) == 0 && be32(h) >= 8)
                skip = 0;
            c.openNode(b.name, b.offset, b.size);
            if (skip <= b.dataSize()) structure(c, b.data() + skip, b.end(), depth + 1);
            c.closeNode();
        } else {
            if (container(b, skip))
                c.say("boxDepth", at,
                      "The box {} at {} is nested more than {} deep: what it holds isn't read",
                      {b.name, at, kMaxBoxDepth});
            c.node(b.name, b.offset, b.size);
        }
        if (b.size == 0) return;
        at = b.end();
    }
}

} // namespace bineye::media::isobmff
