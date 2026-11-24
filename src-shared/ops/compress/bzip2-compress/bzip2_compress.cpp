// bzip2 compress (task 140; ENGINE.md, "Compression"): bineye/compress/ does the format, and
// op_glue.inc the op's run (streaming; the same bytes everywhere).
#include "bm_ops_gen.h"
#include "compress/codec.h"
#include "engine/op.h"

#include <algorithm>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::compress_bzip2_compress;

#define BM_COMPRESS

// Its own library only
inline std::unique_ptr<bineye::compress::Encoder> newEncoder(
    bineye::compress::Format f, const bineye::compress::EncodeOptions& o) {
    (void)f;
    return bineye::compress::makeBzip2Encoder(o);
}

#include "compress/op_glue.inc"

class Bzip2Compress : public Compress {
protected:
    void setup(OpContext& ctx, bineye::compress::Format& fmt,
               bineye::compress::EncodeOptions& o) override {
        auto p = spec::readParams(ctx.params);
        fmt = bineye::compress::Format::Bzip2;
        o.blockSize = static_cast<int>(p.blockSize);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(compress_bzip2_compress, Bzip2Compress)
