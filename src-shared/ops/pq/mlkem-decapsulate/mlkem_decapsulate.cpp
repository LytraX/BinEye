// ML-KEM decapsulate (task 139): FIPS 203's ML-KEM.Decaps(dk, c), OpenSSL 3's. The lengths are
// checked against the set first, in words; OpenSSL then runs FIPS 203's input check of the
// decapsulation key (the hash of its encapsulation key): a key that fails it is refused (badKey).
// A wrong ciphertext isn't an error: implicit rejection gives a pseudo-random secret (FIPS 203
// section 6.3, the K-bar of J(z ‖ c)).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/pq.h"
#include "hash/digest.h"

#include <openssl/crypto.h>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pq_mlkem_decapsulate;

class MlKemDecapsulate : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const auto& set = cipher::kemSet(static_cast<int>(p.set));
        auto dk = hash::bytesOf(ctx.input(spec::inputs::dk));
        auto ct = hash::bytesOf(ctx.input(spec::inputs::ciphertext));
        if (dk.size() != set.dk) {
            OPENSSL_cleanse(dk.data(), dk.size());
            throw InputError(spec::errors::dkLength, {{"set", set.name},
                                                      {"want", cipher::grouped(set.dk)},
                                                      {"got", cipher::grouped(dk.size())}});
        }
        if (ct.size() != set.ct) {
            OPENSSL_cleanse(dk.data(), dk.size());
            throw InputError(spec::errors::ctLength, {{"set", set.name},
                                                      {"want", cipher::grouped(set.ct)},
                                                      {"got", cipher::grouped(ct.size())}});
        }
        cipher::Pkey key = cipher::keyFromRaw(set.name, true, dk);
        OPENSSL_cleanse(dk.data(), dk.size());
        if (!key) throw InputError(spec::errors::badKey, {{"set", set.name}});
        cipher::PkeyCtx c(EVP_PKEY_CTX_new_from_pkey(nullptr, key.get(), nullptr));
        if (EVP_PKEY_decapsulate_init(c.get(), nullptr) != 1)
            throw std::runtime_error("OpenSSL refused the decapsulation");
        uint8_t ss[32];
        size_t ssLen = sizeof ss;
        if (EVP_PKEY_decapsulate(c.get(), ss, &ssLen, ct.data(), ct.size()) != 1 ||
            ssLen != sizeof ss) {
            throw std::runtime_error("OpenSSL's decapsulation failed");
        }
        ctx.out(spec::outputs::secret).write(ss, sizeof ss);
        OPENSSL_cleanse(ss, sizeof ss);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pq_mlkem_decapsulate, MlKemDecapsulate)
