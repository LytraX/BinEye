// ML-KEM encapsulate (task 139): FIPS 203's ML-KEM.Encaps_internal(ek, m), OpenSSL 3's, the 32-byte
// randomness m given as OpenSSL's "ikme" parameter (never drawn here). The encapsulation key's
// length is checked against the set first, in words; OpenSSL then runs FIPS 203's input check of
// it (its coefficients reduced mod q): a key that fails it is refused (badKey).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/pq.h"
#include "hash/digest.h"

#include <openssl/crypto.h>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pq_mlkem_encapsulate;

class MlKemEncapsulate : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const auto& set = cipher::kemSet(static_cast<int>(p.set));
        auto ek = hash::bytesOf(ctx.input(spec::inputs::ek));
        if (ek.size() != set.ek) {
            throw InputError(spec::errors::ekLength, {{"set", set.name},
                                                      {"want", cipher::grouped(set.ek)},
                                                      {"got", cipher::grouped(ek.size())}});
        }
        cipher::Pkey key = cipher::keyFromRaw(set.name, false, ek);
        if (!key) throw InputError(spec::errors::badKey, {{"set", set.name}});
        cipher::PkeyCtx c(EVP_PKEY_CTX_new_from_pkey(nullptr, key.get(), nullptr));
        OSSL_PARAM ps[] = {OSSL_PARAM_construct_octet_string(
                               OSSL_KEM_PARAM_IKME, p.randomness.data(), p.randomness.size()),
                           OSSL_PARAM_construct_end()};
        if (EVP_PKEY_encapsulate_init(c.get(), ps) != 1)
            throw std::runtime_error("OpenSSL refused the encapsulation");
        std::vector<uint8_t> ct(set.ct);
        uint8_t ss[32];
        size_t ctLen = ct.size(), ssLen = sizeof ss;
        if (EVP_PKEY_encapsulate(c.get(), ct.data(), &ctLen, ss, &ssLen) != 1 || ctLen != set.ct ||
            ssLen != sizeof ss) {
            throw std::runtime_error("OpenSSL's encapsulation failed");
        }
        OPENSSL_cleanse(p.randomness.data(), p.randomness.size());
        ctx.out(spec::outputs::ciphertext).write(ct.data(), ct.size());
        ctx.out(spec::outputs::secret).write(ss, sizeof ss);
        OPENSSL_cleanse(ss, sizeof ss);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pq_mlkem_encapsulate, MlKemEncapsulate)
