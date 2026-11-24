// XZ decompress (task 140; ENGINE.md, "Compression"): bineye/compress/ does the format, and
// op_glue.inc the op's run (streaming; its push bounded by its output, and by Most output).
#include "bm_ops_gen.h"
#include "compress/codec.h"
#include "engine/op.h"

#include <algorithm>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::compress_xz_decompress;

#define BM_DECOMPRESS
#define BM_DECOMPRESS_DICTIONARY

// Its own library only
inline std::unique_ptr<bineye::compress::Decoder> newDecoder(bineye::compress::Format f) {
    return bineye::compress::makeXzDecoder(f, {});
}

#include "compress/op_glue.inc"

class XzDecompress : public Decompress {
protected:
    void setup(OpContext& ctx, bineye::compress::Format& fmt, uint64_t& maxOutput) override {
        auto p = spec::readParams(ctx.params);
        fmt = p.format == spec::Format::xz ? bineye::compress::Format::Xz
                                           : bineye::compress::Format::Lzma;
        maxOutput = static_cast<uint64_t>(p.maxOutput);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(compress_xz_decompress, XzDecompress)
