// ML-DSA key generation (task 139): FIPS 204's ML-DSA.KeyGen_internal(ξ), OpenSSL 3's, from the
// 32-byte seed ξ (OpenSSL's "seed" parameter). Out: the public key and the private key in FIPS
// 204's encodings. One step.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/pq.h"

#include <openssl/crypto.h>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pq_mldsa_keygen;

class MlDsaKeyGen : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const auto& set = cipher::dsaSet(static_cast<int>(p.set));
        cipher::Pkey key = cipher::keyFromSeed(set.name, p.seed);
        OPENSSL_cleanse(p.seed.data(), p.seed.size());
        auto pk = cipher::rawOf(key, false, set.pk);
        auto sk = cipher::rawOf(key, true, set.sk);
        ctx.out(spec::outputs::publicKey).write(pk.data(), pk.size());
        ctx.out(spec::outputs::privateKey).write(sk.data(), sk.size());
        OPENSSL_cleanse(sk.data(), sk.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pq_mldsa_keygen, MlDsaKeyGen)
