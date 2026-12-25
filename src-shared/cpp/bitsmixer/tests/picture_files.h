#pragma once
// GIFs and BMPs for the tests that need large ones, or many: what the vectors check, these only use
#include <algorithm>
#include <cstdint>
#include <unordered_map>
#include <vector>

namespace bineye::bitsmixer::test {

inline void putLe(std::vector<uint8_t>& out, uint64_t v, int bytes) {
    for (int i = 0; i < bytes; ++i) out.push_back(static_cast<uint8_t>(v >> (8 * i)));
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

} // namespace bineye::bitsmixer::test
