#pragma once
// A picture's rows in the bytes of a pixel format: RowReader the other way round. A channel goes to
// fewer bits as the nearest value, and to 16 as v * 257. What a format can't hold is never made to
// fit: the row says which pixel it is.
#include "core/op_memory.h"
#include "image/pixels.h"

#include <cstdint>
#include <optional>

namespace bineye::image {

class RowWriter {
public:
    // `to`: any format but Index8 and Rgba16. The reader outlives this
    RowWriter(RowReader& from, PixelFormat to);
    // Row y, the top one 0, as packedRow() bytes into dst. The x of its first pixel that isn't
    // grey, for a grey format, or neither black nor white, for 1 bit: dst then holds nothing of use
    std::optional<uint32_t> row(uint32_t y, uint8_t* dst);

private:
    RowReader& from_;
    PixelFormat to_;
    OpVector<uint8_t> line_;
};

} // namespace bineye::image
