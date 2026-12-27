#pragma once
// GIFs, BMPs, JPEGs and WebPs for the tests that need large ones, or many: what the vectors check,
// these only use
#include <algorithm>
#include <cstdint>
#include <unordered_map>
#include <vector>

namespace bineye::bitsmixer::test {

inline void putLe(std::vector<uint8_t>& out, uint64_t v, int bytes) {
    for (int i = 0; i < bytes; ++i) out.push_back(static_cast<uint8_t>(i < 8 ? v >> (8 * i) : 0));
}

struct GifFrame {
    uint32_t x = 0, y = 0, width = 0, height = 0;
    uint32_t delay = 4, dispose = 0;
    bool interlaced = false;
    std::vector<uint8_t> data = {}; // its code size and sub-blocks
};

// 8-bit indexes as a frame's data, compressed as GIF does, with a clear when the table is full
inline std::vector<uint8_t> gifData(const std::vector<uint8_t>& values, size_t block = 255) {
    std::vector<uint8_t> packed, out{8};
    uint32_t held = 0, have = 0, width = 9, next = 258;
    auto put = [&](uint32_t code) {
        held |= code << have;
        for (have += width; have >= 8; have -= 8, held >>= 8)
            packed.push_back(static_cast<uint8_t>(held));
    };
    std::unordered_map<uint32_t, uint32_t> codes;
    put(256);
    uint32_t before = values.empty() ? 0 : values[0];
    for (size_t i = 1; i < values.size(); ++i) {
        const uint32_t key = before << 8 | values[i];
        if (const auto found = codes.find(key); found != codes.end()) {
            before = found->second;
            continue;
        }
        put(before);
        if (next < 4096) {
            codes[key] = next;
            if (next++ == 1u << width) ++width;
        } else {
            put(256);
            codes.clear();
            width = 9;
            next = 258;
        }
        before = values[i];
    }
    if (!values.empty()) {
        put(before);
        if (next < 4096 && next == 1u << width) ++width;
    }
    put(257);
    if (have) packed.push_back(static_cast<uint8_t>(held));
    for (size_t at = 0; at < packed.size(); at += block) {
        const size_t n = std::min(block, packed.size() - at);
        out.push_back(static_cast<uint8_t>(n));
        const auto from = packed.begin() + static_cast<std::ptrdiff_t>(at);
        out.insert(out.end(), from, from + static_cast<std::ptrdiff_t>(n));
    }
    out.push_back(0);
    return out;
}

// A palette of 256 colours for all its frames
inline std::vector<uint8_t> gifOf(uint32_t w, uint32_t h, const std::vector<GifFrame>& frames) {
    std::vector<uint8_t> out{'G', 'I', 'F', '8', '9', 'a'};
    putLe(out, w, 2);
    putLe(out, h, 2);
    putLe(out, 0xF7, 3);
    for (uint32_t i = 0; i < 256; ++i) putLe(out, i * 0x010307, 3);
    for (const GifFrame& f : frames) {
        putLe(out, 0x04F921, 3);
        putLe(out, f.dispose << 2, 1);
        putLe(out, f.delay, 2);
        putLe(out, 0, 2);
        out.push_back(0x2C);
        for (uint32_t v : {f.x, f.y, f.width, f.height}) putLe(out, v, 2);
        out.push_back(f.interlaced ? 0x40 : 0);
        out.insert(out.end(), f.data.begin(), f.data.end());
    }
    out.push_back(0x3B);
    return out;
}

struct BmpHead {
    uint32_t size = 40, width = 0, height = 0, bits = 24, compression = 0, colours = 0;
    bool topDown = false;
    uint32_t masks[4] = {};
};

// The headers and the palette; the pixels follow
inline std::vector<uint8_t> bmpHead(const BmpHead& h) {
    const bool core = h.size == 12;
    const uint32_t palette = h.bits > 8 ? 0 : h.colours ? h.colours : 1u << h.bits;
    const uint32_t masks = h.size == 40 && h.compression == 3   ? 12
                           : h.size == 40 && h.compression == 6 ? 16
                                                                : 0;
    std::vector<uint8_t> out{'B', 'M'};
    putLe(out, 0, 8);
    putLe(out, 14 + h.size + masks + palette * (core ? 3 : 4), 4);
    putLe(out, h.size, 4);
    putLe(out, h.width, core ? 2 : 4);
    putLe(out, h.topDown ? ~h.height + 1 : h.height, core ? 2 : 4);
    putLe(out, 1, 2);
    putLe(out, h.bits, 2);
    if (!core) {
        putLe(out, h.compression, 4);
        putLe(out, 0, 12);
        putLe(out, h.colours, 4);
        putLe(out, 0, 4);
        for (uint32_t m : h.masks) putLe(out, m, 4);
        out.resize(14 + h.size + masks);
    }
    for (uint32_t i = 0; i < palette; ++i) putLe(out, i * 0x010307, core ? 3 : 4);
    return out;
}

inline void jpegSegment(std::vector<uint8_t>& out, uint8_t code, const std::vector<uint8_t>& body) {
    const size_t n = body.size() + 2;
    for (size_t v : {size_t{0xFF}, size_t{code}, n >> 8, n & 255})
        out.push_back(static_cast<uint8_t>(v));
    out.insert(out.end(), body.begin(), body.end());
}

struct JpegHead {
    uint32_t width = 0, height = 0;
    uint8_t kind = 0;                // the frame header's number: 0, 1 or 2, a progressive one
    std::vector<uint8_t> parts = {}; // each component's sampling, across and down in a half byte
};

// The headers and the tables, every code of a table as long as the others: nearly any bits are some
// block's. AC's second table has only what a scan of refinements can have. The scans follow
inline std::vector<uint8_t> jpegHead(const JpegHead& h) {
    std::vector<uint8_t> out{0xFF, 0xD8}, steps(65, 3), frame{8}, codes;
    steps[0] = 0;
    jpegSegment(out, 0xDB, steps);
    for (uint32_t v : {h.height, h.width}) {
        frame.push_back(static_cast<uint8_t>(v >> 8));
        frame.push_back(static_cast<uint8_t>(v));
    }
    frame.push_back(static_cast<uint8_t>(h.parts.size()));
    for (size_t i = 0; i < h.parts.size(); ++i)
        frame.insert(frame.end(), {static_cast<uint8_t>(i + 1), h.parts[i], 0});
    jpegSegment(out, static_cast<uint8_t>(0xC0 + h.kind), frame);
    const auto table = [&](uint8_t id, size_t bits, const std::vector<uint8_t>& symbols) {
        codes.push_back(id);
        for (size_t i = 1; i <= 16; ++i)
            codes.push_back(static_cast<uint8_t>(i == bits ? symbols.size() : 0));
        codes.insert(codes.end(), symbols.begin(), symbols.end());
    };
    std::vector<uint8_t> sizes, all{0x00, 0xF0}, more{0xF0};
    for (uint8_t i = 0; i < 12; ++i) sizes.push_back(i);
    for (uint32_t i = 0; i < 16; ++i) {
        for (uint32_t size = 1; size <= 10; ++size)
            all.push_back(static_cast<uint8_t>(i << 4 | size));
        if (i && i < 15 && h.kind == 2) all.push_back(static_cast<uint8_t>(i << 4));
        more.push_back(static_cast<uint8_t>(i << 4 | 1));
        if (i < 14) more.push_back(static_cast<uint8_t>(i << 4));
    }
    table(0x00, 4, sizes);
    table(0x10, 8, all);
    table(0x11, 5, more);
    jpegSegment(out, 0xC4, codes);
    return out;
}

struct JpegScan {
    std::vector<uint8_t> parts; // from 1
    uint8_t first = 0, last = 63, high = 0, low = 0;
};

// `stuffed`: a byte of ones in the data is no marker
inline void jpegScan(std::vector<uint8_t>& out, const JpegScan& s, const std::vector<uint8_t>& data,
                     bool stuffed = true) {
    std::vector<uint8_t> head{static_cast<uint8_t>(s.parts.size())};
    for (uint8_t part : s.parts) {
        head.push_back(part);
        head.push_back(s.high ? 1 : 0);
    }
    head.insert(head.end(), {s.first, s.last, static_cast<uint8_t>(s.high << 4 | s.low)});
    jpegSegment(out, 0xDA, head);
    for (uint8_t v : data) {
        out.push_back(v);
        if (stuffed && v == 0xFF) out.push_back(0);
    }
}

struct WebpHead {
    uint32_t width = 0, height = 0;
    bool lossless = false;
    uint32_t firstPart = 0;          // a lossy one's: how much of the data is before its samples
    std::vector<uint8_t> alpha = {}; // a lossy one's, the data of its chunk
};

inline void webpChunk(std::vector<uint8_t>& out, const char* name,
                      const std::vector<uint8_t>& body) {
    out.insert(out.end(), name, name + 4);
    putLe(out, body.size(), 4);
    out.insert(out.end(), body.begin(), body.end());
    if (body.size() % 2) out.push_back(0);
}

// The chunks of one picture. Nearly any bits after a lossy one's header are some picture
inline std::vector<uint8_t> webpPicture(const WebpHead& h, const std::vector<uint8_t>& data) {
    std::vector<uint8_t> out, picture;
    if (!h.alpha.empty() && !h.lossless) webpChunk(out, "ALPH", h.alpha);
    if (h.lossless) {
        putLe(picture, 0x2F, 1);
        putLe(picture, (h.width - 1) | (h.height - 1) << 14, 4);
    } else {
        putLe(picture, 0x10 | h.firstPart << 5, 3); // a key frame that's shown
        putLe(picture, 0x2A019D, 3);
        putLe(picture, h.width, 2);
        putLe(picture, h.height, 2);
    }
    picture.insert(picture.end(), data.begin(), data.end());
    webpChunk(out, h.lossless ? "VP8L" : "VP8 ", picture);
    return out;
}

// `flags`: 0x10 for an alpha, 2 for an animation; 0 leaves out the chunk that has them
inline std::vector<uint8_t> webpFile(uint32_t width, uint32_t height, uint8_t flags,
                                     const std::vector<uint8_t>& chunks) {
    std::vector<uint8_t> out{'R', 'I', 'F', 'F', 0, 0, 0, 0, 'W', 'E', 'B', 'P'};
    if (flags) {
        std::vector<uint8_t> canvas{flags, 0, 0, 0};
        putLe(canvas, width - 1, 3);
        putLe(canvas, height - 1, 3);
        webpChunk(out, "VP8X", canvas);
    }
    out.insert(out.end(), chunks.begin(), chunks.end());
    for (size_t k = 0; k < 4; ++k) out[4 + k] = static_cast<uint8_t>((out.size() - 8) >> (8 * k));
    return out;
}

inline std::vector<uint8_t> webpOf(const WebpHead& h, const std::vector<uint8_t>& data) {
    return webpFile(h.width, h.height, h.alpha.empty() || h.lossless ? 0 : 0x10,
                    webpPicture(h, data));
}

struct WebpFrame {
    uint32_t x = 0, y = 0; // even
    WebpHead head = {};
    std::vector<uint8_t> data = {};
    uint8_t flags = 0; // 1: its rectangle is cleared after it; 2: it isn't blended
};

inline std::vector<uint8_t> webpAnimation(uint32_t width, uint32_t height,
                                          const std::vector<WebpFrame>& frames) {
    std::vector<uint8_t> chunks;
    webpChunk(chunks, "ANIM", std::vector<uint8_t>(6));
    for (const WebpFrame& f : frames) {
        std::vector<uint8_t> body;
        for (uint32_t v : {f.x / 2, f.y / 2, f.head.width - 1, f.head.height - 1, 40u})
            putLe(body, v, 3);
        body.push_back(f.flags);
        const std::vector<uint8_t> picture = webpPicture(f.head, f.data);
        body.insert(body.end(), picture.begin(), picture.end());
        webpChunk(chunks, "ANMF", body);
    }
    return webpFile(width, height, 0x12, chunks);
}

} // namespace bineye::bitsmixer::test
