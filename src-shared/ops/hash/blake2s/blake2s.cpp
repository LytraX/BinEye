// BLAKE2s (RFC 7693): OpenSSL's, streaming. Plain, it's the BLAKE2S-256 digest with its "size" set
// (the digest's length is in BLAKE2's parameter block, so a shorter digest isn't a cut longer one).
// With a key, OpenSSL's BLAKE2SMAC, which also takes the salt and the personalisation (its "salt"
// and "custom"); OpenSSL's digest doesn't take them, so without a key they're refused.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/blake2.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_blake2_blake2s;

class Blake2s : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        if (p.key.empty() && (!p.salt.empty() || !p.person.empty()))
            throw InputError(spec::errors::needsKey);
        h_.begin("BLAKE2S-256", "BLAKE2SMAC", static_cast<size_t>(p.length), std::move(p.key),
                 std::move(p.salt), std::move(p.person));
    }
    void push(OpContext&, ByteSpan piece) override { h_.update(piece.data, piece.size); }
    void end(OpContext& ctx) override {
        auto v = h_.final();
        ctx.out(spec::outputs::out).write(v.data(), v.size());
    }

private:
    hash::Blake2 h_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_blake2_blake2s, Blake2s)
