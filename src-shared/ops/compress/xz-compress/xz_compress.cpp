// XZ compress (task 140; ENGINE.md, "Compression"): bineye/compress/ does the format, and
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
namespace spec = bineye::bitsmixer::ops::compress_xz_compress;

#define BM_COMPRESS
#define BM_COMPRESS_MEMORY_NEED

// Its own library only
inline std::unique_ptr<bineye::compress::Encoder> newEncoder(
    bineye::compress::Format f, const bineye::compress::EncodeOptions& o) {
    return bineye::compress::makeXzEncoder(f, o);
}

#include "compress/op_glue.inc"

class XzCompress : public Compress {
protected:
    void setup(OpContext& ctx, bineye::compress::Format& fmt,
               bineye::compress::EncodeOptions& o) override {
        auto p = spec::readParams(ctx.params);
        fmt = p.format == spec::Format::xz ? bineye::compress::Format::Xz
                                           : bineye::compress::Format::Lzma;
        o.level = static_cast<int>(p.preset);
        o.extreme = p.extreme;
        o.check = p.check == spec::Check::crc64    ? 0
                  : p.check == spec::Check::crc32  ? 1
                  : p.check == spec::Check::sha256 ? 2
                                                   : 3;
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(compress_xz_compress, XzCompress)
