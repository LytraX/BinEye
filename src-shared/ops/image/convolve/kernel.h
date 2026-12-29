#pragma once
// A convolution's kernel: the ones the op names, and one read from a text
#include "engine/op.h"

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::bitsmixer::convolve {

inline constexpr int64_t kMostWeight = 65535;
inline constexpr uint32_t kMostSide = 15;

struct Kernel {
    uint32_t width = 0, height = 0;
    std::vector<int64_t> weights; // row after row
};

// Rows of whole numbers, a line each, with spaces, tabs or commas between them; a line without any
// is no row. An InputError says which row and which number is wrong
Kernel readKernel(std::string_view text);

// The two kernels of one row and one column that give the same sums one after the other, when the
// kernel is such a product of whole numbers
struct Split {
    std::vector<int64_t> across, down;
};
bool split(const Kernel& kernel, Split& out);

} // namespace bineye::bitsmixer::convolve
