// ML-KEM key generation (task 139): FIPS 203's ML-KEM.KeyGen_internal(d, z), OpenSSL 3's, from the
// 64-byte seed d ‖ z (OpenSSL's "seed" parameter). Out: the encapsulation key and the decapsulation
// key in FIPS 203's encodings. One step: a key pair is microseconds.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/pq.h"

#include <openssl/crypto.h>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pq_mlkem_keygen;

class MlKemKeyGen : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const auto& set = cipher::kemSet(static_cast<int>(p.set));
        cipher::Pkey key = cipher::keyFromSeed(set.name, p.seed);
        OPENSSL_cleanse(p.seed.data(), p.seed.size());
        auto ek = cipher::rawOf(key, false, set.ek);
        auto dk = cipher::rawOf(key, true, set.dk);
        ctx.out(spec::outputs::ek).write(ek.data(), ek.size());
        ctx.out(spec::outputs::dk).write(dk.data(), dk.size());
        OPENSSL_cleanse(dk.data(), dk.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pq_mlkem_keygen, MlKemKeyGen)
