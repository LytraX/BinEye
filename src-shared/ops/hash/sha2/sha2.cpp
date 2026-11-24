// SHA-2 (FIPS 180-4): OpenSSL's, streaming, the variant a parameter. SHA-512/224 and SHA-512/256
// are FIPS 180-4's own (section 5.3.6: their initial values), not a cut SHA-512. Natively OpenSSL
// uses the CPU's SHA extensions where it has them (x86's SHA-NI for SHA-1 and SHA-256, ARMv8's).
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/digest.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_sha2_digest;

const char* nameOf(spec::Variant v) {
    switch (v) {
    case spec::Variant::sha224:
        return "SHA2-224";
    case spec::Variant::sha256:
        return "SHA2-256";
    case spec::Variant::sha384:
        return "SHA2-384";
    case spec::Variant::sha512:
        return "SHA2-512";
    case spec::Variant::sha512t224:
        return "SHA2-512/224";
    case spec::Variant::sha512t256:
        return "SHA2-512/256";
    }
    return "SHA2-256";
}

class Sha2 : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        d_.emplace(nameOf(spec::readParams(ctx.params).variant));
    }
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

BM_OP(hash_sha2_digest, Sha2)
