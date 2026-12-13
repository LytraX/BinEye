// SLH-DSA sign: FIPS 205's pure slh_sign(M, ctx, SK) (algorithm 22), OpenSSL 3's. The message is
// hashed twice (for the randomizer R, then with R), so it's held whole, not streamed.
// opt_rand: the key's PK.seed (OpenSSL's "deterministic") or the given n bytes (its
// "test-entropy"), never drawn here. The signature is one OpenSSL call with nothing to stop it: a
// cancel, or an edit that makes it stale, ends it only when the call returns. An s set's takes
// seconds on the web, so it's a step of its own, announced by the one that checks and prepares.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/slhdsa.h"
#include "hash/digest.h"

#include <openssl/crypto.h>

#include <memory>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pq_slhdsa_sign;

class SlhDsaSign : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }
    bool step(OpContext& ctx, uint64_t) override {
        if (!c_) {
            prepare(ctx);
            if (set_->slow) {
                ctx.progress.announceLong();
                return false;
            }
        }
        std::vector<uint8_t> sig(set_->sig);
        size_t len = sig.size();
        if (EVP_PKEY_sign(c_->get(), sig.data(), &len, m_.data(), m_.size()) != 1 ||
            len != set_->sig)
            throw std::runtime_error("OpenSSL's signature failed");
        ctx.out(spec::outputs::signature).write(sig.data(), sig.size());
        return true;
    }

private:
    void prepare(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        const auto& set = cipher::slhSet(static_cast<int>(p.set));
        set_ = &set;
        const bool hedged = p.randomness == spec::Randomness::hedged;
        if (hedged && p.rnd.size() != set.n) {
            throw InputError(spec::errors::rndLength, {{"set", set.name},
                                                       {"want", cipher::grouped(set.n)},
                                                       {"got", cipher::grouped(p.rnd.size())}});
        }
        auto sk = hash::bytesOf(ctx.input(spec::inputs::privateKey));
        if (sk.size() != set.sk) {
            OPENSSL_cleanse(sk.data(), sk.size());
            throw InputError(spec::errors::skLength, {{"set", set.name},
                                                      {"want", cipher::grouped(set.sk)},
                                                      {"got", cipher::grouped(sk.size())}});
        }
        cipher::Pkey key = cipher::keyFromRaw(set.name, true, sk);
        OPENSSL_cleanse(sk.data(), sk.size());
        if (!key) throw std::runtime_error("OpenSSL refused the private key");
        m_ = cipher::slhMessage(p.context, ctx.input(spec::inputs::in));
        EVP_SIGNATURE* alg = EVP_SIGNATURE_fetch(nullptr, set.name, nullptr);
        if (!alg) throw std::runtime_error(std::string("OpenSSL has no ") + set.name);
        auto c = std::make_unique<cipher::PkeyCtx>(
            EVP_PKEY_CTX_new_from_pkey(nullptr, key.get(), nullptr));
        int one = 1, raw = 0;
        OSSL_PARAM ps[] = {OSSL_PARAM_construct_int(OSSL_SIGNATURE_PARAM_MESSAGE_ENCODING, &raw),
                           hedged
                               ? OSSL_PARAM_construct_octet_string(
                                     OSSL_SIGNATURE_PARAM_TEST_ENTROPY, p.rnd.data(), p.rnd.size())
                               : OSSL_PARAM_construct_int(OSSL_SIGNATURE_PARAM_DETERMINISTIC, &one),
                           OSSL_PARAM_construct_end()};
        int ok = EVP_PKEY_sign_message_init(c->get(), alg, ps);
        EVP_SIGNATURE_free(alg);
        OPENSSL_cleanse(p.rnd.data(), p.rnd.size());
        if (ok != 1) throw std::runtime_error("OpenSSL refused the signature's parameters");
        c_ = std::move(c);
    }

    const cipher::SlhSet* set_ = nullptr;
    std::vector<uint8_t> m_;             // the encoded message, which the call reads twice
    std::unique_ptr<cipher::PkeyCtx> c_; // ready to sign; it holds the key
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pq_slhdsa_sign, SlhDsaSign)
