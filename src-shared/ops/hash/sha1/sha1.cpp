// SHA-1 (FIPS 180-4): OpenSSL's, streaming. The digest is written when the input ends; the input
// arrives in pieces, so a long one runs in the evaluator's slices and a cancel lands between them.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/digest.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_sha1_digest;

class Sha1 : public StreamingOp {
public:
    void begin(OpContext&) override { d_.emplace("SHA1"); }
    void push(OpContext&, ByteSpan piece) override { d_->update(piece.data, piece.size); }
    void end(OpContext& ctx) override {
        auto v = d_->final();
        ctx.out(spec::outputs::out).write(v.data(), v.size());
    }

private:
    std::optional<hash::Digest> d_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_sha1_digest, Sha1)
