// X25519 key agreement: RFC 7748 section 6.1's K = X25519(a, K_B), OpenSSL 3's. Any 32 bytes are a
// public key (the top bit is ignored, a coordinate past p is reduced, section 5). A point of low
// order gives 32 zero bytes whatever the private key is: section 6.1's check refuses that
// (zeroSecret).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/pq.h"
#include "hash/digest.h"

#include <openssl/crypto.h>
#include <openssl/err.h>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pki_x25519_agree;

class X25519Agree : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto sk = hash::bytesOf(ctx.input(spec::inputs::privateKey));
        auto pk = hash::bytesOf(ctx.input(spec::inputs::publicKey));
        if (sk.size() != 32) {
            OPENSSL_cleanse(sk.data(), sk.size());
            throw InputError(spec::errors::privateKeyLength, {{"got", cipher::grouped(sk.size())}});
        }
        if (pk.size() != 32) {
            OPENSSL_cleanse(sk.data(), sk.size());
            throw InputError(spec::errors::publicKeyLength, {{"got", cipher::grouped(pk.size())}});
        }
        cipher::Pkey own = cipher::keyFromRaw("X25519", true, sk);
        OPENSSL_cleanse(sk.data(), sk.size());
        cipher::Pkey peer = cipher::keyFromRaw("X25519", false, pk);
        if (!own || !peer) throw std::runtime_error("OpenSSL refused a 32-byte X25519 key");
        cipher::PkeyCtx c(EVP_PKEY_CTX_new_from_pkey(nullptr, own.get(), nullptr));
        if (EVP_PKEY_derive_init(c.get()) != 1 ||
            EVP_PKEY_derive_set_peer(c.get(), peer.get()) != 1)
            throw std::runtime_error("OpenSSL refused the key agreement");
        uint8_t secret[32];
        size_t n = sizeof secret;
        // With both keys taken, an all-zero secret is the only failure
        if (EVP_PKEY_derive(c.get(), secret, &n) != 1 || n != sizeof secret) {
            OPENSSL_cleanse(secret, sizeof secret);
            ERR_clear_error();
            throw InputError(spec::errors::zeroSecret);
        }
        ctx.out(spec::outputs::secret).write(secret, sizeof secret);
        OPENSSL_cleanse(secret, sizeof secret);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pki_x25519_agree, X25519Agree)
