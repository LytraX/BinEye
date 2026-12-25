#pragma once
// A GIF's blocks (GIF89a), one at a time: what Parse media lists and what the GIF decoder
// (image/gif_reader.cpp) reads its pixels from. After the header and the screen's description comes
// one block after another, an extension or a frame; their data lies in sub-blocks of up to 255
// bytes, each behind its length, up to one of length 0.
#include "media/internal.h"

#include <algorithm>

namespace bineye::media {

struct GifScreen {
    static constexpr uint64_t kSize = 13;
    uint8_t head[kSize] = {};
    uint16_t width() const { return le16(head + 6); }
    uint16_t height() const { return le16(head + 8); }
    uint8_t packed() const { return head[10]; }
    // The file's own colours, 3 bytes each, right after this
    uint32_t colours() const { return packed() & 0x80 ? 2u << (packed() & 7) : 0; }
    uint64_t end() const { return kSize + uint64_t{colours()} * 3; }
};

struct GifBlock {
    uint64_t at = 0;
    uint64_t end = 0;  // past its last sub-block's; the file's end when it's cut
    uint8_t first = 0; // what kind it is
    uint8_t label = 0; // an extension's
    std::string data;  // an extension's, as far as it was asked for
    // A frame's description
    uint8_t head[10] = {};
    uint16_t left() const { return le16(head + 1); }
    uint16_t top() const { return le16(head + 3); }
    uint16_t width() const { return le16(head + 5); }
    uint16_t height() const { return le16(head + 7); }
    bool interlaced() const { return head[9] & 0x40; }
    uint32_t colours() const { return head[9] & 0x80 ? 2u << (head[9] & 7) : 0; }
    uint64_t palette() const { return at + 10; }
    // The code size's byte; the sub-blocks come after it
    uint64_t codeSize() const { return palette() + uint64_t{colours()} * 3; }
};

enum class GifStep : uint8_t {
    Extension,
    Frame,
    Trailer,
    End,     // nothing is left at this offset
    CutHead, // the file ends before the block says what it is
    Cut,     // the file ends inside its data
    Unknown, // a byte that begins no block
};

// Past the sub-blocks from `at` on; UINT64_MAX when the file ends first. `each` is called for each
template <class Each>
uint64_t gifSubBlocks(Bytes& in, uint64_t at, Each&& each) {
    for (;;) {
        uint8_t n;
        if (!in.read(at, 1, &n)) return UINT64_MAX;
        if (n == 0) return at + 1;
        if (!in.has(at + 1, n)) return UINT64_MAX;
        each(at + 1, n);
        at += 1 + uint64_t{n};
    }
}

// The block at `at`. `most(label)`: how much of an extension's data to keep; `tick` is called now
// and then in a long one
template <class Most, class Tick>
GifStep gifBlock(Bytes& in, uint64_t at, GifBlock& b, Most&& most, Tick&& tick) {
    b = {};
    b.at = at;
    b.end = in.size();
    if (!in.read(at, 1, &b.first)) return GifStep::End;
    if (b.first == 0x3B) {
        b.end = at + 1;
        return GifStep::Trailer;
    }
    uint32_t blocks = 0;
    size_t room = 0;
    auto each = [&](uint64_t from, size_t n) {
        if (b.data.size() < room) b.data += in.str(from, std::min(n, room - b.data.size()));
        if ((++blocks & 0xFFFF) == 0) tick();
    };
    uint64_t end;
    if (b.first == 0x21) {
        if (!in.read(at + 1, 1, &b.label)) return GifStep::CutHead;
        room = most(b.label);
        end = gifSubBlocks(in, at + 2, each);
    } else if (b.first == 0x2C) {
        if (!in.read(at, sizeof b.head, b.head)) return GifStep::CutHead;
        end = in.has(b.codeSize(), 1) ? gifSubBlocks(in, b.codeSize() + 1, each) : UINT64_MAX;
    } else {
        return GifStep::Unknown;
    }
    if (end == UINT64_MAX) return GifStep::Cut;
    b.end = end;
    return b.first == 0x21 ? GifStep::Extension : GifStep::Frame;
}

// The graphic control extension: it speaks of the next thing that's drawn, a frame or a plain text,
// and of nothing after that
struct GifControl {
    static constexpr size_t kData = 512; // what's kept of an extension that may be one
    bool there = false;
    uint8_t disposal = 0;
    uint16_t delay = 0; // in hundredths of a second
    int transparent = -1;

    void take(const GifBlock& extension) {
        if (extension.label == 0x01) *this = {};
        if (extension.label != 0xF9 || extension.data.size() < 4) return;
        const auto* p = reinterpret_cast<const uint8_t*>(extension.data.data());
        there = true;
        disposal = (p[0] >> 2) & 7;
        delay = le16(p + 1);
        transparent = (p[0] & 1) ? p[3] : -1;
    }
};

} // namespace bineye::media
