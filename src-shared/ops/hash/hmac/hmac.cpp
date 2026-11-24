// HMAC (RFC 2104) on MD5, SHA-1, a SHA-2 or a SHA-3: hash/digest.h's, on OpenSSL's digests,
// streaming. A key longer than the hash's block is hashed first (RFC 2104 section 2); SHA-3's block
// is its rate (FIPS 202's HMAC, as OpenSSL gives the block size). The key never reaches an error.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/digest.h"

#include <optional>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_hmac_digest;

class Hmac : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        h_.emplace(hash::mdOf(p.hash), p.key.data(), p.key.size());
        OPENSSL_cleanse(p.key.data(), p.key.size());
    }
    void push(OpContext&, ByteSpan piece) override { h_->update(piece.data, piece.size); }
    void end(OpContext& ctx) override {
        uint8_t out[EVP_MAX_MD_SIZE];
        h_->final(out);
        ctx.out(spec::outputs::out).write(out, h_->size());
    }

private:
    std::optional<hash::Hmac> h_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_hmac_digest, Hmac)
