// X25519 key generation: RFC 7748 section 6.1's public key, X25519(a, 9), of the 32-byte private
// key a, OpenSSL 3's. The private key comes out as it went in: RFC 7748 clamps a scalar each time
// it's decoded, so the given bytes and the clamped ones are the same key. One step.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/pq.h"

#include <openssl/crypto.h>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pki_x25519_keygen;

class X25519KeyGen : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        cipher::Pkey key = cipher::keyFromRaw("X25519", true, p.key);
        if (!key) {
            OPENSSL_cleanse(p.key.data(), p.key.size());
            throw std::runtime_error("OpenSSL refused the private key");
        }
        auto pk = cipher::rawOf(key, false, 32);
        ctx.out(spec::outputs::publicKey).write(pk.data(), pk.size());
        ctx.out(spec::outputs::privateKey).write(p.key.data(), p.key.size());
        OPENSSL_cleanse(p.key.data(), p.key.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pki_x25519_keygen, X25519KeyGen)
