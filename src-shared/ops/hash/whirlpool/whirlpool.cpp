// Whirlpool (ISO/IEC 10118-3, the final version): written here (hash/whirlpool.h), not OpenSSL's,
// which keeps it in its legacy provider (ENGINE.md, "The legacy algorithms"). Streaming: the
// digest is written when the input ends.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/whirlpool.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_whirlpool_digest;

class Whirlpool : public StreamingOp {
public:
    void begin(OpContext&) override { h_ = hash::Whirlpool{}; }
    void push(OpContext&, ByteSpan piece) override { h_.update(piece.data, piece.size); }
    void end(OpContext& ctx) override {
        uint8_t out[hash::Whirlpool::kSize];
        h_.final(out);
        ctx.out(spec::outputs::out).write(out, sizeof out);
    }

private:
    hash::Whirlpool h_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_whirlpool_digest, Whirlpool)
