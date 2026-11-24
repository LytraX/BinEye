// SHA-3 (FIPS 202): OpenSSL's, streaming, the variant a parameter. FIPS 202's domain padding
// (0x06), not the original Keccak submission's (0x01).
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/digest.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_sha3_digest;

const char* nameOf(spec::Variant v) {
    switch (v) {
    case spec::Variant::sha3v224:
        return "SHA3-224";
    case spec::Variant::sha3v256:
        return "SHA3-256";
    case spec::Variant::sha3v384:
        return "SHA3-384";
    case spec::Variant::sha3v512:
        return "SHA3-512";
    }
    return "SHA3-256";
}

class Sha3 : public StreamingOp {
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

BM_OP(hash_sha3_digest, Sha3)
