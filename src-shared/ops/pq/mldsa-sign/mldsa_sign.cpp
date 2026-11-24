// ML-DSA sign (task 139): FIPS 204's pure ML-DSA.Sign(sk, M, ctx), OpenSSL 3's. Streaming: the
// message goes in pieces into SHAKE256 for μ = H(tr ‖ 0 ‖ |ctx| ‖ ctx ‖ M, 64) (algorithm 2 and
// algorithm 7's line 6; tr is the private key's bytes 64 to 127), and OpenSSL signs μ itself
// (its "mu" parameter: the external-μ form of FIPS 204's ML-DSA.Sign_internal) when the input
// ends. rnd: 32 zero bytes (OpenSSL's "deterministic") or the given 32 (its "test-entropy"),
// never drawn here.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/pq.h"
#include "hash/digest.h"

#include <openssl/crypto.h>

#include <cstring>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pq_mldsa_sign;

class MlDsaSign : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        const auto& set = cipher::dsaSet(static_cast<int>(p_.set));
        auto sk = hash::bytesOf(ctx.input(spec::inputs::privateKey));
        if (sk.size() != set.sk) {
            OPENSSL_cleanse(sk.data(), sk.size());
            throw InputError(spec::errors::skLength, {{"set", set.name},
                                                      {"want", cipher::grouped(set.sk)},
                                                      {"got", cipher::grouped(sk.size())}});
        }
        key_ = cipher::keyFromRaw(set.name, true, sk);
        uint8_t tr[64];
        std::memcpy(tr, sk.data() + 64, 64);
        OPENSSL_cleanse(sk.data(), sk.size());
        if (!key_) throw InputError(spec::errors::badPrivateKey, {{"set", set.name}});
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
        EVP_SIGNATURE* alg = EVP_SIGNATURE_fetch(nullptr, set.name, nullptr);
        if (!alg) throw std::runtime_error(std::string("OpenSSL has no ") + set.name);
        cipher::PkeyCtx c(EVP_PKEY_CTX_new_from_pkey(nullptr, key_.get(), nullptr));
        int one = 1;
        bool hedged = p_.randomness == spec::Randomness::hedged;
        OSSL_PARAM ps[] = {
            OSSL_PARAM_construct_int(OSSL_SIGNATURE_PARAM_MU, &one),
            hedged ? OSSL_PARAM_construct_octet_string(OSSL_SIGNATURE_PARAM_TEST_ENTROPY,
                                                       p_.rnd.data(), p_.rnd.size())
                   : OSSL_PARAM_construct_int(OSSL_SIGNATURE_PARAM_DETERMINISTIC, &one),
            OSSL_PARAM_construct_end()};
        int ok = EVP_PKEY_sign_message_init(c.get(), alg, ps);
        EVP_SIGNATURE_free(alg);
        if (ok != 1) throw std::runtime_error("OpenSSL refused the signature's parameters");
        std::vector<uint8_t> sig(set.sig);
        size_t len = sig.size();
        if (EVP_PKEY_sign(c.get(), sig.data(), &len, mu, sizeof mu) != 1 || len != set.sig)
            throw std::runtime_error("OpenSSL's signature failed");
        OPENSSL_cleanse(p_.rnd.data(), p_.rnd.size());
        ctx.out(spec::outputs::signature).write(sig.data(), sig.size());
    }

private:
    spec::Params p_;
    cipher::Pkey key_;
    std::unique_ptr<cipher::MlDsaMu> mu_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pq_mldsa_sign, MlDsaSign)
