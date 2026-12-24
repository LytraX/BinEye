// A picture as RGBA 8 in tiles of 256 × 256 pixels, for an Image view's canvas: the tiles row after
// row, each whole, zeros past the picture's edges. Seekable, so the view reads the tiles it shows
// and nothing else is made.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include <algorithm>
#include <cstring>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_view_tiles;

constexpr uint32_t kSide = 256;
constexpr size_t kLine = size_t{kSide} * 4;
constexpr uint64_t kTile = uint64_t{kSide} * kLine;

class ViewTiles : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        image::RowReader reader(ctx.input().rope());
        const uint64_t size = sizeOf(reader.info());
        const uint64_t stop = size - at_ > bytes ? at_ + bytes : size;
        uint8_t line[kLine];
        while (at_ < stop) {
            if (at_ % kTile == 0) ctx.checkCancel();
            tileLine(reader, at_ / kLine, line);
            ctx.out(spec::outputs::out).write(line, kLine);
            at_ += kLine;
            ctx.progress.set(at_, size);
        }
        return at_ == size;
    }

    bool readWindow(OpContext& ctx, uint64_t offset, size_t n, uint8_t* dst) override {
        image::RowReader reader(ctx.input().rope());
        const uint64_t size = sizeOf(reader.info());
        if (offset > size || n > size - offset) return false;
        uint8_t line[kLine];
        while (n) {
            const auto skip = static_cast<size_t>(offset % kLine);
            const size_t part = std::min(n, kLine - skip);
            tileLine(reader, offset / kLine, line);
            std::memcpy(dst, line + skip, part);
            dst += part;
            offset += part;
            n -= part;
        }
        return true;
    }

    int64_t windowSize(OpContext& ctx) override {
        return static_cast<int64_t>(sizeOf(image::RowReader(ctx.input().rope()).info()));
    }

private:
    static uint32_t across(const image::Info& i) { return (i.width + kSide - 1) / kSide; }
    static uint64_t sizeOf(const image::Info& i) {
        return uint64_t{across(i)} * ((i.height + kSide - 1) / kSide) * kTile;
    }

    // Line `index` of the output: 256 pixels of one row of one tile
    static void tileLine(image::RowReader& reader, uint64_t index, uint8_t* line) {
        const image::Info& i = reader.info();
        const uint64_t tile = index / kSide;
        const auto x = static_cast<uint32_t>(tile % across(i) * kSide);
        const uint64_t y = tile / across(i) * kSide + index % kSide;
        const uint32_t n = y < i.height ? std::min(kSide, i.width - x) : 0;
        if (n) reader.rgba8(static_cast<uint32_t>(y), x, n, line);
        std::memset(line + size_t{n} * 4, 0, kLine - size_t{n} * 4);
    }

    uint64_t at_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_view_tiles, ViewTiles)
