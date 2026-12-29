#pragma once
// A BMP of the smallest kind that holds the picture: 1 bit, 8 bits with a palette, 16 bits with
// masks, 24 bits, or 32 with an alpha mask. The bottom row comes first and each row is padded to 4
// bytes, as every reader takes it; nothing is compressed.
#include "core/chunk_sink.h"
#include "core/op_memory.h"
#include "image/row_writer.h"

#include <cstdint>
#include <optional>

namespace bineye::image {

class BmpWriter {
public:
    // Writes the headers and the palette. A picture of 16 bits a channel is written with the
    // nearest of 8. `alpha`: false when every pixel of a colour picture is opaque, whatever its
    // format could hold. The reader outlives this
    BmpWriter(ChunkSink& out, RowReader& from, bool alpha);
    // The picture's next row, from the bottom one up; its size in the file
    size_t row();
    bool done() const { return !left_; }

private:
    ChunkSink& out_;
    RowReader& from_;
    std::optional<RowWriter> rows_; // none: indexes, as they are
    OpVector<uint8_t> line_;
    uint32_t left_;
};

} // namespace bineye::image
