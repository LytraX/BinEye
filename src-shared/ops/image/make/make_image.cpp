// Make image: bytes and how the pixels lie in them, as an image (image/pixels.h). The value shares
// the bytes, so an offset in it is the offset in what was wired in.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include <algorithm>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_raw_make;
using image::PixelFormat;

PixelFormat formatOf(spec::Format f) {
    switch (f) {
    case spec::Format::bgra:
        return PixelFormat::Bgra8;
    case spec::Format::rgba:
        return PixelFormat::Rgba8;
    case spec::Format::bgr:
        return PixelFormat::Bgr8;
    case spec::Format::rgb:
        return PixelFormat::Rgb8;
    case spec::Format::rgb565:
        return PixelFormat::Rgb565;
    case spec::Format::rgb555:
        return PixelFormat::Rgb555;
    case spec::Format::grey8:
        return PixelFormat::Grey8;
    case spec::Format::grey16le:
        return PixelFormat::Grey16;
    case spec::Format::grey16be:
        return PixelFormat::Grey16Be;
    default:
        return PixelFormat::Grey1;
    }
}

class MakeImage : public WholeOp {
    void run(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const Rope& in = ctx.input().rope();
        const uint64_t size = in.size();

        image::Info info;
        info.format = formatOf(p.format);
        info.width = static_cast<uint32_t>(p.width);
        const bool four = info.format == PixelFormat::Bgra8 || info.format == PixelFormat::Rgba8;
        if (p.bottomUp) info.flags |= image::kBottomUp;
        if (four && !p.alpha) info.flags |= image::kOpaque;

        const uint64_t packed = image::packedRow(info.format, info.width);
        info.rowBytes = p.stride == spec::Stride::fixed  ? static_cast<uint64_t>(p.rowBytes)
                        : p.stride == spec::Stride::four ? (packed + 3) / 4 * 4
                                                         : packed;
        if (info.rowBytes < packed)
            throw InputError(spec::errors::shortRow, {{"width", std::to_string(info.width)},
                                                      {"needed", std::to_string(packed)},
                                                      {"rowBytes", std::to_string(info.rowBytes)}});

        // A last row without its padding is a whole row
        uint64_t height = static_cast<uint64_t>(p.rows);
        if (p.height == spec::Height::auto_) {
            if (size < packed)
                throw InputError(spec::errors::noRow, {{"width", std::to_string(info.width)},
                                                       {"needed", std::to_string(packed)},
                                                       {"size", std::to_string(size)}});
            height = (size - packed) / info.rowBytes + 1;
        }
        if (height > image::kMaxPixels / info.width)
            throw LimitError(spec::errors::tooLarge,
                             {{"width", std::to_string(info.width)},
                              {"height", std::to_string(height)},
                              {"max", std::to_string(image::kMaxPixels / 1'000'000)}});
        // Under 2^59: at most 2^27 rows of 2^32 bytes
        const uint64_t needed = (height - 1) * info.rowBytes + packed;
        if (size < needed)
            throw InputError(spec::errors::tooFew, {{"width", std::to_string(info.width)},
                                                    {"height", std::to_string(height)},
                                                    {"needed", std::to_string(needed)},
                                                    {"size", std::to_string(size)}});
        info.height = static_cast<uint32_t>(height);
        const uint64_t used = std::min(size, height * info.rowBytes);
        info.leftOut = size - used;

        ChunkSink& out = ctx.out(spec::outputs::image);
        out.appendShared(in.slice(0, used));
        uint8_t trailer[image::kTrailer];
        image::writeTrailer(trailer, info);
        out.write(trailer, sizeof trailer);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_raw_make, MakeImage)
