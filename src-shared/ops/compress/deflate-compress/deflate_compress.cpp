// Deflate compress (task 140; ENGINE.md, "Compression"): bineye/compress/ does the format, and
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
namespace spec = bineye::bitsmixer::ops::compress_deflate_compress;

#define BM_COMPRESS

// Its own library only
inline std::unique_ptr<bineye::compress::Encoder> newEncoder(
    bineye::compress::Format f, const bineye::compress::EncodeOptions& o) {
    return bineye::compress::makeDeflateEncoder(f, o);
}

#include "compress/op_glue.inc"

class DeflateCompress : public Compress {
protected:
    void setup(OpContext& ctx, bineye::compress::Format& fmt,
               bineye::compress::EncodeOptions& o) override {
        auto p = spec::readParams(ctx.params);
        fmt = p.format == spec::Format::gzip   ? bineye::compress::Format::Gzip
              : p.format == spec::Format::zlib ? bineye::compress::Format::Zlib
                                               : bineye::compress::Format::RawDeflate;
        o.level = static_cast<int>(p.level);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(compress_deflate_compress, DeflateCompress)
