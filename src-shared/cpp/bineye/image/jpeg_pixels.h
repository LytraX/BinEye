#pragma once
// From a JPEG's coefficients to its pixels: the transform back, a component at the picture's size,
// and YCbCr as RGB. ITU-T T.81 leaves how exact each of them is to the decoder. These give the
// bytes that libjpeg gives by default, which most programs show; ENGINE.md says what that is.
#include <cstddef>
#include <cstdint>

namespace bineye::image::jpeg {

// 64 coefficients, each times its step, in rows of eight: 8 rows of samples, `stride` apart
void samplesOf(const int16_t* block, uint8_t* out, size_t stride);

// How a component that has fewer samples than the picture has pixels gets the others
enum class Spread : uint8_t {
    None,
    Nearest, // the sample that the pixel lies on
    Across,  // twice as wide: 3/4 of that one and 1/4 of the one on the pixel's other side
    Down,    // the same between two rows
    Both,
};
Spread spreadOf(uint32_t h, uint32_t v, uint32_t most_h, uint32_t most_v, uint32_t width);

// `width` pixels from a row that has h samples where the picture has `most` pixels
void nearestRow(const uint8_t* row, uint32_t h, uint32_t most, uint32_t width, uint8_t* out);
// A row of `width` samples as twice as many pixels
void acrossRow(const uint8_t* row, uint32_t width, uint8_t* out);
// Pixels between two rows of samples; `below`: the farther row is the lower one
void downRow(const uint8_t* near, const uint8_t* far, bool below, uint32_t width, uint8_t* out);
void bothRow(const uint8_t* near, const uint8_t* far, uint32_t width, uint8_t* out);

void rgbaOfYcc(const uint8_t* y, const uint8_t* cb, const uint8_t* cr, uint32_t n, uint8_t* out);
void rgbaOfRgb(const uint8_t* r, const uint8_t* g, const uint8_t* b, uint32_t n, uint8_t* out);

} // namespace bineye::image::jpeg
