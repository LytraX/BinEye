#pragma once
// A picture read by its columns. It lies row by row, so as many columns as fit into 16 MiB, or into
// half the memory there is, are taken out of all its rows at once.
#include "core/op_memory.h"
#include "image/pixels.h"

#include <algorithm>
#include <cstdint>
#include <cstring>

namespace bineye::bitsmixer::picture {

class Columns {
public:
    // The pixels as RowReader's rgba() gives them, or as its row() does; from the right column on
    // when `backwards`. `available`: the op's memoryAvailable(). The reader outlives this
    Columns(image::RowReader& from, bool rgba, bool backwards, uint64_t available)
        : from_(from),
          rgba_(rgba),
          backwards_(backwards),
          width_(from.info().width),
          height_(from.info().height),
          pixel_(!rgba         ? image::kindBytes(from.kind())
                 : from.wide() ? 8
                               : 4),
          most_(std::min(kMost, available / 2)) {}

    size_t pixelBytes() const { return pixel_; }
    // The next column, from its top pixel, or null when there is more to read first: it's a small
    // piece of work, so that a run can stop between two. `done` is that work in bytes
    const uint8_t* next(uint64_t& done) {
        if (given_ == n_) start();
        if (y_ < height_) {
            const uint32_t rows = std::min(kRows, height_ - y_);
            load(rows);
            done = uint64_t{rows} * n_ * pixel_;
            done_ += done;
            return nullptr;
        }
        done = uint64_t{height_} * pixel_;
        done_ += done;
        const uint32_t at = given_++;
        return held_.data() + (backwards_ ? n_ - 1 - at : at) * size_t{height_} * pixel_;
    }
    // The work done of all there is: every pixel is read once and given once
    uint64_t done() const { return done_ / pixel_ / 2; }
    uint64_t total() const { return uint64_t{width_} * height_; }

private:
    static constexpr uint64_t kMost = 16u << 20;
    static constexpr uint32_t kRows = 32;

    void start() {
        before_ += n_;
        const uint64_t most = std::max<uint64_t>(most_ / (uint64_t{height_} * pixel_), 1);
        n_ = static_cast<uint32_t>(std::min<uint64_t>(most, width_ - before_));
        first_ = backwards_ ? width_ - before_ - n_ : before_;
        given_ = y_ = 0;
        held_.resize(size_t{height_} * pixel_ * n_);
        rows_.resize(size_t{kRows} * n_ * pixel_);
    }

    void load(uint32_t rows) {
        const size_t line = n_ * pixel_;
        for (uint32_t i = 0; i < rows; ++i) {
            uint8_t* to = rows_.data() + i * line;
            rgba_ ? from_.rgba(y_ + i, first_, n_, to) : from_.row(y_ + i, first_, n_, to);
        }
        switch (pixel_) {
        case 1:
            turn<uint8_t>(rows);
            break;
        case 2:
            turn<uint16_t>(rows);
            break;
        case 4:
            turn<uint32_t>(rows);
            break;
        default:
            turn<uint64_t>(rows);
            break;
        }
        y_ += rows;
    }

    template <typename Pixel>
    void turn(uint32_t rows) {
        const size_t line = n_ * sizeof(Pixel), column = height_ * sizeof(Pixel);
        for (uint32_t x = 0; x < n_; ++x) {
            const uint8_t* p = rows_.data() + x * sizeof(Pixel);
            uint8_t* to = held_.data() + x * column + y_ * sizeof(Pixel);
            for (uint32_t i = 0; i < rows; ++i)
                std::memcpy(to + i * sizeof(Pixel), p + i * line, sizeof(Pixel));
        }
    }

    image::RowReader& from_;
    const bool rgba_, backwards_;
    const uint32_t width_, height_;
    const size_t pixel_;
    const uint64_t most_; // bytes
    // The columns in memory: how many were before them, the first of them, how many they are and
    // how many of them were given, and their rows read so far
    uint32_t before_ = 0, first_ = 0, n_ = 0, given_ = 0, y_ = 0;
    uint64_t done_ = 0;
    OpVector<uint8_t> held_, rows_;
};

} // namespace bineye::bitsmixer::picture
