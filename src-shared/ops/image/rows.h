#pragma once
// What the ops that make one picture out of another share: the run in small pieces, a row's worth
// each, and the facts of a picture whose rows are laid as image::RowReader gives them.
#include "engine/op.h"
#include "image/pixels.h"

#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

namespace bineye::bitsmixer::picture {

// A pixel format's name, as the app says it
inline const char* nameOf(image::PixelFormat f) {
    switch (f) {
    case image::PixelFormat::Grey8:
        return "Grey 8";
    case image::PixelFormat::Grey16:
        return "Grey 16";
    case image::PixelFormat::Grey16Be:
        return "Grey 16 BE";
    case image::PixelFormat::Rgba8:
        return "RGBA 8";
    case image::PixelFormat::Rgba16:
        return "RGBA 16";
    case image::PixelFormat::Index8:
        return "Index 8";
    case image::PixelFormat::Bgra8:
        return "BGRA 8";
    case image::PixelFormat::Rgb8:
        return "RGB 8";
    case image::PixelFormat::Bgr8:
        return "BGR 8";
    case image::PixelFormat::Rgb565:
        return "RGB565";
    case image::PixelFormat::Rgb555:
        return "RGB555";
    case image::PixelFormat::Grey1:
        return "1 bit";
    }
    return "";
}

// The formats raw pixels come in, in the order the ops that name them list them
inline constexpr image::PixelFormat kRawFormats[] = {
    image::PixelFormat::Bgra8, image::PixelFormat::Rgba8,  image::PixelFormat::Bgr8,
    image::PixelFormat::Rgb8,  image::PixelFormat::Rgb565, image::PixelFormat::Rgb555,
    image::PixelFormat::Grey8, image::PixelFormat::Grey16, image::PixelFormat::Grey16Be,
    image::PixelFormat::Grey1,
};

// One value a pixel, which is its red, its green and its blue
inline bool isGrey(const image::RowReader& r) {
    return r.kind() == image::RowKind::Grey8 || r.kind() == image::RowKind::Grey16;
}

// A picture of `width` × `height` whose rows are of this kind, one right after the other
inline image::Info packedAs(image::RowKind kind, uint32_t width, uint32_t height) {
    image::Info i;
    i.width = width;
    i.height = height;
    switch (kind) {
    case image::RowKind::Grey8:
        i.format = image::PixelFormat::Grey8;
        break;
    case image::RowKind::Grey16:
        i.format = image::PixelFormat::Grey16;
        break;
    case image::RowKind::Rgba8:
        i.format = image::PixelFormat::Rgba8;
        break;
    case image::RowKind::Rgba16:
        i.format = image::PixelFormat::Rgba16;
        break;
    case image::RowKind::Index8:
        i.format = image::PixelFormat::Index8;
        break;
    }
    i.rowBytes = image::packedRow(i.format, width);
    return i;
}

// The same for the pixels of another picture, moved or some of them: with its palette, and opaque
// where it is
inline image::Info packedLike(const image::RowReader& from, uint32_t width, uint32_t height) {
    image::Info i = packedAs(from.kind(), width, height);
    const bool colour =
        from.kind() == image::RowKind::Rgba8 || from.kind() == image::RowKind::Rgba16;
    if (colour && !image::hasAlpha(from.info())) i.flags |= image::kOpaque;
    return i;
}

// What follows the rows: the palette, when there is one, and the trailer
inline void finish(ChunkSink& out, image::Info info, const std::vector<uint8_t>& palette = {}) {
    if (!palette.empty()) {
        info.palette = info.rowBytes * info.height;
        info.colours = static_cast<uint32_t>(palette.size() / 4);
        out.write(palette.data(), palette.size());
    }
    uint8_t trailer[image::kTrailer];
    image::writeTrailer(trailer, info);
    out.write(trailer, sizeof trailer);
}

// The picture as a value of its own: its bytes shared, without what was left over of the input it
// was made from
inline void appendOwn(ChunkSink& out, const Rope& in, image::Info info) {
    if (!info.leftOut) return out.appendShared(in);
    info.leftOut = 0;
    out.appendShared(in.slice(0, in.size() - image::kTrailer));
    uint8_t trailer[image::kTrailer];
    image::writeTrailer(trailer, info);
    out.write(trailer, sizeof trailer);
}

// A run of small pieces
class PiecesOp : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!begun_) {
            begun_ = true;
            if (!begin(ctx)) return true;
        }
        for (uint64_t done = 0; !ended_ && done < bytes;) {
            ctx.checkCancel();
            done += piece(ctx);
        }
        if (!ended_) return false;
        end(ctx);
        return true;
    }

protected:
    // False when the outputs are whole already
    virtual bool begin(OpContext& ctx) = 0;
    // Does the next piece and gives its size in bytes; the last one sets ended_
    virtual uint64_t piece(OpContext& ctx) = 0;
    virtual void end(OpContext& ctx) = 0;
    bool ended_ = false;

private:
    bool begun_ = false;
};

// A piece for each of `rows_` rows
class RowsOp : public PiecesOp {
protected:
    // Does row y and gives the bytes it read
    virtual uint64_t row(OpContext& ctx, uint32_t y) = 0;
    uint32_t rows_ = 0;

private:
    uint64_t piece(OpContext& ctx) final {
        const uint64_t done = row(ctx, y_);
        ctx.progress.set(++y_, rows_);
        ended_ = y_ == rows_;
        return done;
    }
    uint32_t y_ = 0;
};

} // namespace bineye::bitsmixer::picture
