// MD4 (RFC 1320): written here (hash/md4.h), not OpenSSL's, which keeps it in its legacy provider
// (ENGINE.md, "The legacy algorithms"). Streaming: the digest is written when the input ends.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/md4.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_md4_digest;

class Md4 : public StreamingOp {
public:
    void begin(OpContext&) override { h_ = hash::Md4{}; }
    void push(OpContext&, ByteSpan piece) override { h_.update(piece.data, piece.size); }
    void end(OpContext& ctx) override {
        uint8_t out[hash::Md4::kSize];
        h_.final(out);
        ctx.out(spec::outputs::out).write(out, sizeof out);
    }

private:
    hash::Md4 h_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_md4_digest, Md4)
