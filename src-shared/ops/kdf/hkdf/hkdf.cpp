// HKDF (RFC 5869) with HMAC on a digest of the trimmed OpenSSL (hash/digest.h's Hmac): extract
// (section 2.2: PRK = HMAC(salt, IKM), an empty salt the hash's size of zeros), expand (section
// 2.3: T(i) = HMAC(PRK, T(i-1) | info | i), at most 255 blocks), or both. A whole op in one step:
// at most 255 HMACs of short messages.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/digest.h"

#include <algorithm>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::kdf_hkdf_derive;

class Hkdf : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const char* md = hash::mdOf(p.hash);
        const size_t h = hash::Md(md).size();
        auto ikm = hash::bytesOf(ctx.input(spec::inputs::in));
        std::vector<uint8_t> prk;
        if (p.mode == spec::Mode::expand) {
            prk = std::move(ikm);
            if (prk.size() < h) {
                throw InputError(spec::errors::shortPrk, {{"size", std::to_string(prk.size())},
                                                          {"min", std::to_string(h)}});
            }
        } else {
            std::vector<uint8_t> salt = p.salt.empty() ? std::vector<uint8_t>(h, 0) : p.salt;
            prk.resize(h);
            hash::Hmac(md, salt.data(), salt.size()).mac(ikm.data(), ikm.size(), prk.data());
            OPENSSL_cleanse(ikm.data(), ikm.size());
        }
        auto& out = ctx.out(spec::outputs::out);
        if (p.mode == spec::Mode::extract) {
            out.write(prk.data(), prk.size());
            OPENSSL_cleanse(prk.data(), prk.size());
            return;
        }
        const size_t length = static_cast<size_t>(p.length);
        if (length > 255 * h) {
            throw InputError(spec::errors::tooLong, {{"length", std::to_string(length)},
                                                     {"hash", hash::mdTitle(p.hash)},
                                                     {"max", std::to_string(255 * h)},
                                                     {"size", std::to_string(h)}});
        }
        hash::Hmac mac(md, prk.data(), prk.size());
        OPENSSL_cleanse(prk.data(), prk.size());
        uint8_t t[EVP_MAX_MD_SIZE];
        size_t tLen = 0, done = 0;
        for (uint8_t i = 1; done < length; ++i) {
            mac.reset();
            mac.update(t, tLen);
            mac.update(p.info.data(), p.info.size());
            mac.update(&i, 1);
            mac.final(t);
            tLen = h;
            size_t take = std::min(h, length - done);
            out.write(t, take);
            done += take;
        }
        OPENSSL_cleanse(t, sizeof t);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(kdf_hkdf_derive, Hkdf)
