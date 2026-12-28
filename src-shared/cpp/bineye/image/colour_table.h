#pragma once
// The colours of a picture, for one that can have only so many: which there are, and the nearest
// few when there are too many.
#include "core/op_memory.h"

#include <array>
#include <cstdint>
#include <vector>

namespace bineye::image {

// Up to 256 colours in the order they came, each once. One is any 32 bits: 0xBBGGRR for a GIF's,
// and 0xAABBGGRR for an APNG's
class ColourSet {
public:
    static constexpr size_t kMost = 256;
    // False when it's full and hasn't the colour; it's marked as `over` then
    bool add(uint32_t colour);
    void add(const ColourSet& other);
    bool over() const { return over_; }
    const std::vector<uint32_t>& colours() const { return colours_; }
    bool has(uint32_t colour) const { return places_[slot(colour)]; }
    // Of a colour it has
    uint8_t index(uint32_t colour) const { return static_cast<uint8_t>(places_[slot(colour)] - 1); }

private:
    static constexpr size_t kSlots = 1024;
    size_t slot(uint32_t colour) const;
    std::array<uint32_t, kSlots> slots_{};
    std::array<uint16_t, kSlots> places_{}; // from 1; 0 for a slot that's free
    std::vector<uint32_t> colours_;
    bool over_ = false;
};

// Few colours for many, by median cut: the box of colours that is the longest, times its pixels, is
// cut in two halves of as many pixels until there are enough. Colours alike in the upper 6 bits of
// each channel are one here. In whole numbers, so the same pixels give the same colours everywhere
class ColourCut {
public:
    ColourCut();
    void clear();
    void add(uint32_t colour);
    // At most `most` colours, for what was added
    std::vector<uint32_t> cut(size_t most);
    // The nearest of them to a colour that was added
    uint8_t index(uint32_t colour);

private:
    struct Cell {
        uint64_t count = 0;
        std::array<uint64_t, 3> sum{};
    };
    struct Box;
    static size_t cellOf(uint32_t colour);
    std::array<uint32_t, 3> meanOf(uint32_t cell) const;
    OpVector<Cell> cells_;
    OpVector<uint32_t> used_;
    OpVector<int16_t> nearest_; // by cell; -1: not looked for yet
    std::vector<std::array<uint32_t, 3>> chosen_;
};

} // namespace bineye::image
