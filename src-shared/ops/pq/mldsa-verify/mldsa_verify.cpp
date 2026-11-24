// ML-DSA verify (task 139): FIPS 204's pure ML-DSA.Verify(pk, M, σ, ctx), OpenSSL 3's. Streaming as
// Sign is: μ from tr = H(pk, 64) and the message's pieces, and OpenSSL verifies σ on μ (its "mu"
// parameter) when the input ends. Out: true, or false and its reason in words (Reason, empty when
// true). A public key of the wrong length is the node's error; a signature of the wrong length is
// false, as any signature that doesn't verify.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/pq.h"
#include "hash/digest.h"

#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pq_mldsa_verify;

class MlDsaVerify : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        const auto& set = cipher::dsaSet(static_cast<int>(p_.set));
        pk_ = hash::bytesOf(ctx.input(spec::inputs::publicKey));
        if (pk_.size() != set.pk) {
            throw InputError(spec::errors::pkLength, {{"set", set.name},
                                                      {"want", cipher::grouped(set.pk)},
                                                      {"got", cipher::grouped(pk_.size())}});
        }
        uint8_t tr[64];
        cipher::trOfPublicKey(pk_, tr);
        mu_ = std::make_unique<cipher::MlDsaMu>(tr, p_.context);
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        (void)ctx;
        mu_->update(piece.data, piece.size);
    }

    void end(OpContext& ctx) override {
        const auto& set = cipher::dsaSet(static_cast<int>(p_.set));
        uint8_t mu[64];
        mu_->finish(mu);
        auto sig = hash::bytesOf(ctx.input(spec::inputs::signature));
        std::string reason;
        if (sig.size() != set.sig) {
            reason = "The signature is " + cipher::grouped(sig.size()) + " bytes; an " + set.name +
                     " signature is " + cipher::grouped(set.sig);
        } else {
            cipher::Pkey key = cipher::keyFromRaw(set.name, false, pk_);
            if (!key) {
                reason = std::string("OpenSSL refused the public key as an ") + set.name + " key";
            } else if (!verifies(set.name, key, sig, mu)) {
                reason =
                    "The signature doesn't verify: another message, context or key, or a "
                    "changed signature";
            }
        }
        ctx.out(spec::outputs::valid).put(reason.empty() ? 1 : 0);
        ctx.out(spec::outputs::reason)
            .write(reinterpret_cast<const uint8_t*>(reason.data()), reason.size());
    }

private:
    static bool verifies(const char* name, const cipher::Pkey& key, const std::vector<uint8_t>& sig,
                         const uint8_t mu[64]) {
        EVP_SIGNATURE* alg = EVP_SIGNATURE_fetch(nullptr, name, nullptr);
        if (!alg) throw std::runtime_error(std::string("OpenSSL has no ") + name);
        cipher::PkeyCtx c(EVP_PKEY_CTX_new_from_pkey(nullptr, key.get(), nullptr));
        int one = 1;
        OSSL_PARAM ps[] = {OSSL_PARAM_construct_int(OSSL_SIGNATURE_PARAM_MU, &one),
                           OSSL_PARAM_construct_end()};
        int ok = EVP_PKEY_verify_message_init(c.get(), alg, ps);
        EVP_SIGNATURE_free(alg);
        if (ok != 1) throw std::runtime_error("OpenSSL refused the verification's parameters");
        return EVP_PKEY_verify(c.get(), sig.data(), sig.size(), mu, 64) == 1;
    }

    spec::Params p_;
    std::vector<uint8_t> pk_;
    std::unique_ptr<cipher::MlDsaMu> mu_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pq_mldsa_verify, MlDsaVerify)
