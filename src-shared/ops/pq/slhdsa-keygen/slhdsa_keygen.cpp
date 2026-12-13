// SLH-DSA key generation: FIPS 205's slh_keygen_internal(SK.seed, SK.prf, PK.seed) (algorithm 18),
// OpenSSL 3's, from the three one after another (OpenSSL's "seed" parameter). Out: the public key
// (PK.seed ‖ PK.root) and the private key (SK.seed ‖ SK.prf ‖ PK.seed ‖ PK.root). One step: the
// work is the hashes of one tree of the top layer.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/slhdsa.h"

#include <openssl/crypto.h>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pq_slhdsa_keygen;

class SlhDsaKeyGen : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const auto& set = cipher::slhSet(static_cast<int>(p.set));
        if (p.seed.size() != 3 * set.n) {
            OPENSSL_cleanse(p.seed.data(), p.seed.size());
            throw InputError(spec::errors::seedLength, {{"set", set.name},
                                                        {"want", cipher::grouped(3 * set.n)},
                                                        {"got", cipher::grouped(p.seed.size())}});
        }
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

BM_OP(pq_slhdsa_keygen, SlhDsaKeyGen)
