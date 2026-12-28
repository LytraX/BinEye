#pragma once
// A GIF89a, an animation's frame at a time. The pixels come as indexes into the file's palette or
// the frame's own and are packed as appendix F says: codes of up to 12 bits (LZW), a table that
// starts again when it's full. Nothing but the pixels, how long each frame is shown and how often
// the animation plays is written, so the same frames give the same bytes everywhere.
#include "core/chunk_sink.h"
#include "core/op_memory.h"

#include <array>
#include <cstdint>
#include <vector>

namespace bineye::image {

// R, G and B of up to 256 colours
struct GifPalette {
    std::vector<uint8_t> rgb;
    int clear = -1; // the index of pixels that aren't drawn
    size_t colours() const { return rgb.size() / 3; }
};

struct GifFrame {
    uint16_t x = 0, y = 0, width = 0, height = 0;
    uint16_t delay = 0;       // in hundredths of a second
    bool clearsAfter = false; // when it has been shown, nothing is left in its area
};

class GifWriter {
public:
    // `shared`: the palette of every frame that has none of its own; null when each has its own.
    // `plays`: 0 for ever
    GifWriter(ChunkSink& out, uint16_t width, uint16_t height, const GifPalette* shared,
              uint32_t plays);
    // Before a frame's pixels. `own`: null for the shared palette
    void frame(const GifFrame& f, const GifPalette* own);
    void pixels(const uint8_t* indexes, size_t n);
    void endFrame();
    void finish();

private:
    static constexpr uint32_t kCodes = 4096, kSlots = 2 * kCodes;
    void byte(uint8_t v);
    void word(uint32_t v);
    void colours(const GifPalette& palette);
    void restart();
    void code(uint32_t v);
    void grow();
    void block();

    SinkWriter out_;
    int sharedClear_ = -1;
    uint32_t sharedBits_ = 0;
    // The strings so far: the code of one and the index that follows it, and the code of both
    std::array<uint32_t, kSlots> strings_{};
    std::array<uint16_t, kSlots> codes_{};
    uint32_t roots_ = 0, next_ = 0, width_ = 0, first_ = 0;
    int before_ = -1; // the code of the string that's gone over
    uint32_t bits_ = 0, held_ = 0;
    std::array<uint8_t, 255> block_{};
    size_t fill_ = 0;
};

} // namespace bineye::image
