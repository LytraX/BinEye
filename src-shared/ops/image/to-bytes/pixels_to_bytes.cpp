// Pixels to bytes: a picture's rows as they lie, shared, never copied. A palette isn't part of
// them.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_raw_to_bytes;

class PixelsToBytes : public WholeOp {
    void run(OpContext& ctx) override {
        const Rope& in = ctx.input().rope();
        const image::RowReader reader(in);
        const uint64_t from = reader.info().pixels;
        ctx.out(spec::outputs::out)
            .appendShared(in.slice(from, from + image::rowsLength(reader.info(), in.size())));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_raw_to_bytes, PixelsToBytes)
