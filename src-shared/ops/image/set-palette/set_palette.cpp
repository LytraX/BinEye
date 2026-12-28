// Set palette: a picture's numbers as indexes into other colours. Its rows are shared, never
// copied; they're read once, as an index past the palette's end is an error.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include "../rows.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_palette_set;
using image::PixelFormat;

class SetPalette : public picture::RowsOp {
    bool begin(OpContext& ctx) override {
        const Rope& in = ctx.input(spec::inputs::in).rope();
        const image::RowReader was(in);
        image::Info info = was.info();
        if (info.format != PixelFormat::Index8 && info.format != PixelFormat::Grey8)
            throw InputError(spec::errors::notIndex, {{"format", picture::nameOf(info.format)}});

        const auto p = spec::readParams(ctx.params);
        const size_t colour = p.colours == spec::Colours::rgb ? 3 : 4;
        const Value& given = ctx.input(spec::inputs::palette);
        const uint64_t size = given.size();
        if (!size || size % colour || size / colour > image::kMaxColours)
            throw InputError(spec::errors::paletteSize,
                             {{"bytes", std::to_string(colour)}, {"size", std::to_string(size)}});
        std::vector<uint8_t> bytes(static_cast<size_t>(size));
        given.read(0, bytes.size(), bytes.data());
        const size_t colours = bytes.size() / colour;

        const uint64_t rows = image::rowsLength(info, in.size());
        const uint64_t from = info.pixels;
        info.format = PixelFormat::Index8;
        info.pixels = 0;
        info.palette = rows;
        info.colours = static_cast<uint32_t>(colours);
        ChunkSink made(ctx.store(), UINT64_MAX, colours * 4 + image::kTrailer);
        made.appendShared(in.slice(from, from + rows));
        for (size_t i = 0; i < colours; ++i) {
            const uint8_t* c = bytes.data() + i * colour;
            const uint8_t rgba[4] = {c[0], c[1], c[2], colour == 4 ? c[3] : uint8_t{255}};
            made.write(rgba, sizeof rgba);
        }
        uint8_t trailer[image::kTrailer];
        image::writeTrailer(trailer, info);
        made.write(trailer, sizeof trailer);
        value_ = made.finish();
        reader_.emplace(value_);
        rows_ = info.height;
        line_.resize(info.width);
        return true;
    }

    // The reader refuses an index that the new palette doesn't have, by its place
    uint64_t row(OpContext&, uint32_t y) override {
        reader_->row(y, 0, reader_->info().width, line_.data());
        return line_.size();
    }

    void end(OpContext& ctx) override { ctx.out(spec::outputs::image).appendShared(value_); }

    Rope value_;
    std::optional<image::RowReader> reader_;
    OpVector<uint8_t> line_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_palette_set, SetPalette)
