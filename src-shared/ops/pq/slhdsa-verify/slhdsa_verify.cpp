// SLH-DSA verify: FIPS 205's pure slh_verify(M, SIG, ctx, PK) (algorithm 24), OpenSSL 3's, on the
// message held whole, as Sign holds it. Out: true, or false and its reason in words (Reason, empty
// when true). A public key of the wrong length is the node's error; a signature of the wrong length
// is false, as any signature that doesn't verify.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/slhdsa.h"
#include "hash/digest.h"

#include <openssl/err.h>

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pq_slhdsa_verify;

class SlhDsaVerify : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const auto& set = cipher::slhSet(static_cast<int>(p.set));
        auto pk = hash::bytesOf(ctx.input(spec::inputs::publicKey));
        if (pk.size() != set.pk) {
            throw InputError(spec::errors::pkLength, {{"set", set.name},
                                                      {"want", cipher::grouped(set.pk)},
                                                      {"got", cipher::grouped(pk.size())}});
        }
        const auto& sigIn = ctx.input(spec::inputs::signature);
        std::string reason;
        if (sigIn.size() != set.sig) {
            reason = "The signature is " + cipher::grouped(sigIn.size()) + " bytes; an " +
                     set.name + " signature is " + cipher::grouped(set.sig);
        } else if (!verifies(set.name, pk, hash::bytesOf(sigIn),
                             cipher::slhMessage(p.context, ctx.input(spec::inputs::in)))) {
            reason =
                "The signature doesn't verify: another message, context, key or parameter "
                "set, or a changed signature";
        }
        ctx.out(spec::outputs::valid).put(reason.empty() ? 1 : 0);
        ctx.out(spec::outputs::reason)
            .write(reinterpret_cast<const uint8_t*>(reason.data()), reason.size());
    }

private:
    static bool verifies(const char* name, const std::vector<uint8_t>& pk,
                         const std::vector<uint8_t>& sig, const std::vector<uint8_t>& m) {
        cipher::Pkey key = cipher::keyFromRaw(name, false, pk);
        if (!key) throw std::runtime_error("OpenSSL refused the public key");
        EVP_SIGNATURE* alg = EVP_SIGNATURE_fetch(nullptr, name, nullptr);
        if (!alg) throw std::runtime_error(std::string("OpenSSL has no ") + name);
        cipher::PkeyCtx c(EVP_PKEY_CTX_new_from_pkey(nullptr, key.get(), nullptr));
        int raw = 0;
        OSSL_PARAM ps[] = {OSSL_PARAM_construct_int(OSSL_SIGNATURE_PARAM_MESSAGE_ENCODING, &raw),
                           OSSL_PARAM_construct_end()};
        int ok = EVP_PKEY_verify_message_init(c.get(), alg, ps);
        EVP_SIGNATURE_free(alg);
        if (ok != 1) throw std::runtime_error("OpenSSL refused the verification's parameters");
        bool valid = EVP_PKEY_verify(c.get(), sig.data(), sig.size(), m.data(), m.size()) == 1;
        ERR_clear_error();
        return valid;
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pq_slhdsa_verify, SlhDsaVerify)
