// SHAKE128 and SHAKE256 (FIPS 202): OpenSSL's, streaming; the output, Length bytes (at most 1 MiB,
// the spec's range), squeezed when the input ends straight into the output's chunks.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/digest.h"

#include <optional>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_shake_digest;

class Shake : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        d_.emplace(p_.variant == spec::Variant::shake128 ? "SHAKE128" : "SHAKE256");
    }
    void push(OpContext&, ByteSpan piece) override { d_->update(piece.data, piece.size); }
    void end(OpContext& ctx) override {
        std::vector<uint8_t> v(static_cast<size_t>(p_.length));
        d_->finalXof(v.data(), v.size());
        ctx.out(spec::outputs::out).write(v.data(), v.size());
    }

private:
    spec::Params p_;
    std::optional<hash::Digest> d_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_shake_digest, Shake)
