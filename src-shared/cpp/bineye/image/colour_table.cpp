#include "image/colour_table.h"

#include <algorithm>

namespace bineye::image {

size_t ColourSet::slot(uint32_t colour) const {
    const uint32_t want = colour | 1u << 24;
    size_t i = (colour * 2654435761u) >> 22;
    while (slots_[i] && slots_[i] != want) i = (i + 1) % kSlots;
    return i;
}

bool ColourSet::add(uint32_t colour) {
    const size_t i = slot(colour);
    if (slots_[i]) return true;
    if (colours_.size() == kMost) {
        over_ = true;
        return false;
    }
    slots_[i] = colour | 1u << 24;
    places_[i] = static_cast<uint8_t>(colours_.size());
    colours_.push_back(colour);
    return true;
}

void ColourSet::add(const ColourSet& other) {
    over_ |= other.over_;
    for (const uint32_t c : other.colours_)
        if (!add(c)) return;
}

struct ColourCut::Box {
    size_t from = 0, to = 0; // in used_
    uint64_t count = 0;
    int channel = 0; // its longest side, and how long that is
    uint32_t side = 0;
    uint64_t weight() const { return count * side; }
};

ColourCut::ColourCut() : cells_(size_t{1} << 18), nearest_(cells_.size(), -1) {}

void ColourCut::clear() {
    for (const uint32_t cell : used_) cells_[cell] = {}, nearest_[cell] = -1;
    used_.clear();
}

size_t ColourCut::cellOf(uint32_t c) {
    return (c >> 2 & 63) | (c >> 10 & 63) << 6 | (c >> 18 & 63) << 12;
}

void ColourCut::add(uint32_t colour) {
    const size_t at = cellOf(colour);
    Cell& cell = cells_[at];
    if (!cell.count++) used_.push_back(static_cast<uint32_t>(at));
    for (size_t k = 0; k < 3; ++k) cell.sum[k] += colour >> (8 * k) & 255;
}

std::array<uint32_t, 3> ColourCut::meanOf(uint32_t at) const {
    const Cell& cell = cells_[at];
    std::array<uint32_t, 3> mean;
    for (size_t k = 0; k < 3; ++k)
        mean[k] = static_cast<uint32_t>((cell.sum[k] + cell.count / 2) / cell.count);
    return mean;
}

std::vector<uint32_t> ColourCut::cut(size_t most) {
    const auto boxOf = [&](size_t from, size_t to) {
        Box b{from, to};
        std::array<uint32_t, 3> low{255, 255, 255}, high{};
        for (size_t i = from; i < to; ++i) {
            const auto mean = meanOf(used_[i]);
            b.count += cells_[used_[i]].count;
            for (size_t k = 0; k < 3; ++k) {
                low[k] = std::min(low[k], mean[k]);
                high[k] = std::max(high[k], mean[k]);
            }
        }
        for (int k = 0; k < 3; ++k) {
            const uint32_t side = high[static_cast<size_t>(k)] - low[static_cast<size_t>(k)];
            if (side > b.side) b.side = side, b.channel = k;
        }
        return b;
    };
    std::sort(used_.begin(), used_.end());
    std::vector<Box> boxes{boxOf(0, used_.size())};
    while (boxes.size() < most) {
        const auto at =
            std::max_element(boxes.begin(), boxes.end(),
                             [](const Box& a, const Box& b) { return a.weight() < b.weight(); });
        if (!at->side) break; // one colour in each
        const Box b = *at;
        const auto by = static_cast<size_t>(b.channel);
        const auto start = used_.begin();
        std::sort(start + static_cast<std::ptrdiff_t>(b.from),
                  start + static_cast<std::ptrdiff_t>(b.to), [&](uint32_t x, uint32_t y) {
                      const uint32_t p = meanOf(x)[by], q = meanOf(y)[by];
                      return p != q ? p < q : x < y;
                  });
        size_t middle = b.from;
        for (uint64_t n = 0; middle < b.to - 1 && (middle == b.from || n < b.count / 2); ++middle)
            n += cells_[used_[middle]].count;
        *at = boxOf(b.from, middle);
        boxes.push_back(boxOf(middle, b.to));
    }
    chosen_.clear();
    std::vector<uint32_t> out;
    for (const Box& b : boxes) {
        std::array<uint64_t, 3> sum{};
        for (size_t i = b.from; i < b.to; ++i)
            for (size_t k = 0; k < 3; ++k) sum[k] += cells_[used_[i]].sum[k];
        std::array<uint32_t, 3> mean;
        for (size_t k = 0; k < 3; ++k)
            mean[k] = static_cast<uint32_t>((sum[k] + b.count / 2) / b.count);
        chosen_.push_back(mean);
        out.push_back(mean[0] | mean[1] << 8 | mean[2] << 16);
    }
    return out;
}

uint8_t ColourCut::index(uint32_t colour) {
    const size_t cell = cellOf(colour);
    if (nearest_[cell] >= 0) return static_cast<uint8_t>(nearest_[cell]);
    const auto mean = meanOf(static_cast<uint32_t>(cell));
    uint32_t least = UINT32_MAX;
    for (size_t i = 0; i < chosen_.size(); ++i) {
        uint32_t far = 0;
        for (size_t k = 0; k < 3; ++k) {
            const uint32_t d =
                mean[k] > chosen_[i][k] ? mean[k] - chosen_[i][k] : chosen_[i][k] - mean[k];
            far += d * d;
        }
        if (far < least) least = far, nearest_[cell] = static_cast<int16_t>(i);
    }
    return static_cast<uint8_t>(nearest_[cell]);
}

} // namespace bineye::image
