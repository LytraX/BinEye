// Public key (ENGINE.md, "Keys and certificates"): a certificate's, a CSR's, a private key's or a
// public key's SubjectPublicKeyInfo, as PEM and DER, and a record of the key's algorithm, size and
// curve. A private key's bytes are held only in cleansed buffers and in OpenSSL's key, which
// EVP_PKEY_free cleanses; none of its values reach an output. An encrypted key is refused.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../pki.h"

#include <openssl/x509.h>

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pki_key_public;
using namespace pkiop;

// A key read from its DER whole: nullptr when it isn't that form (the bytes must all be used)
template <typename F>
PkeyPtr whole(const std::vector<uint8_t>& der, F d2i) {
    const unsigned char* q = der.data();
    EVP_PKEY* k = d2i(&q, static_cast<long>(der.size()));
    if (k && q != der.data() + der.size()) {
        EVP_PKEY_free(k);
        k = nullptr;
    }
    return PkeyPtr(k);
}

PkeyPtr privateAuto(const std::vector<uint8_t>& der) {
    return whole(der,
                 [](const unsigned char** q, long n) { return d2i_AutoPrivateKey(nullptr, q, n); });
}
PkeyPtr privateOf(int type, const std::vector<uint8_t>& der) {
    return whole(der, [type](const unsigned char** q, long n) {
        return d2i_PrivateKey(type, nullptr, q, n);
    });
}
PkeyPtr spki(const std::vector<uint8_t>& der) {
    return whole(der, [](const unsigned char** q, long n) { return d2i_PUBKEY(nullptr, q, n); });
}
PkeyPtr rsaPublic(const std::vector<uint8_t>& der) {
    return whole(der, [](const unsigned char** q, long n) {
        return d2i_PublicKey(EVP_PKEY_RSA, nullptr, q, n);
    });
}

// A certificate's or a CSR's key, its algorithm checked first
PkeyPtr fromCertificate(const std::vector<uint8_t>& der, bool request, bool& isIt) {
    const unsigned char* q = der.data();
    X509_PUBKEY* pub = nullptr;
    X509Ptr cert;
    ReqPtr req;
    if (request) {
        req.reset(d2i_X509_REQ(nullptr, &q, static_cast<long>(der.size())));
        if (req && q == der.data() + der.size()) pub = X509_REQ_get_X509_PUBKEY(req.get());
    } else {
        cert.reset(d2i_X509(nullptr, &q, static_cast<long>(der.size())));
        if (cert && q == der.data() + der.size()) pub = X509_get_X509_PUBKEY(cert.get());
    }
    isIt = pub != nullptr;
    if (!pub) return nullptr;
    ASN1_OBJECT* alg = nullptr;
    X509_PUBKEY_get0_param(&alg, nullptr, nullptr, nullptr, pub);
    Oid o = oidOf(alg);
    if (!supportedKeyOid(o.dotted))
        throw InputError(spec::errors::unsupported, {{"algorithm", algorithmWords(o)}});
    EVP_PKEY* k = X509_PUBKEY_get0(pub);
    if (k) EVP_PKEY_up_ref(k);
    return PkeyPtr(k);
}

void checkAlgorithm(const std::vector<uint8_t>& der, bool privateInfo) {
    if (auto o = keyAlgorithm(der.data(), der.size(), privateInfo))
        if (!supportedKeyOid(o->dotted))
            throw InputError(spec::errors::unsupported, {{"algorithm", algorithmWords(*o)}});
}

class PublicKey : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const Rope& in = ctx.input(spec::inputs::in).rope();
        if (in.size() == 0) throw InputError(spec::errors::empty);
        Secret bytes(std::vector<uint8_t>(static_cast<size_t>(in.size())));
        in.read(0, bytes.bytes.size(), bytes.bytes.data());
        std::vector<Item> items;
        try {
            items = readItems(bytes.bytes);
        } catch (const pki::PkiError& e) {
            pki::refuse(e);
        }
        PkeyPtr key;
        std::string from;
        if (!items.front().label.empty()) {
            // PEM: the first block that holds a key or a certificate
            static const char* const kLabels[] = {"CERTIFICATE",
                                                  "TRUSTED CERTIFICATE",
                                                  "X509 CERTIFICATE",
                                                  "CERTIFICATE REQUEST",
                                                  "NEW CERTIFICATE REQUEST",
                                                  "PUBLIC KEY",
                                                  "RSA PUBLIC KEY",
                                                  "PRIVATE KEY",
                                                  "RSA PRIVATE KEY",
                                                  "EC PRIVATE KEY",
                                                  "ENCRYPTED PRIVATE KEY"};
            const Item* use = nullptr;
            for (const Item& it : items) {
                for (const char* l : kLabels)
                    if (it.label == l) use = &it;
                if (use) break;
            }
            if (!use) {
                std::string labels;
                for (const Item& it : items) labels += (labels.empty() ? "" : ", ") + it.label;
                throw InputError(spec::errors::noKey, {{"labels", labels}});
            }
            if (use->encrypted) throw InputError(spec::errors::encrypted);
            const std::vector<uint8_t>& der = use->der.bytes;
            const std::string& l = use->label;
            bool isIt = false;
            if (l == "CERTIFICATE" || l == "TRUSTED CERTIFICATE" || l == "X509 CERTIFICATE") {
                key = fromCertificate(der, false, isIt);
                from = "certificate";
            } else if (l == "CERTIFICATE REQUEST" || l == "NEW CERTIFICATE REQUEST") {
                key = fromCertificate(der, true, isIt);
                from = "CSR";
            } else if (l == "PUBLIC KEY") {
                checkAlgorithm(der, false);
                key = spki(der);
                from = "public key";
            } else if (l == "RSA PUBLIC KEY") {
                key = rsaPublic(der);
                from = "RSA public key";
            } else if (l == "PRIVATE KEY") {
                checkAlgorithm(der, true);
                key = privateAuto(der);
                from = "private key";
            } else if (l == "RSA PRIVATE KEY") {
                key = privateOf(EVP_PKEY_RSA, der);
                from = "RSA private key";
            } else {
                key = privateOf(EVP_PKEY_EC, der);
                from = "EC private key";
            }
            if (!key)
                throw InputError(spec::errors::badKey,
                                 {{"label", l + " block"}, {"openssl", opensslSaid()}});
        } else {
            // DER: each form in turn, an encrypted PKCS #8 first
            const std::vector<uint8_t>& der = items.front().der.bytes;
            if (encryptedPkcs8(der.data(), der.size())) throw InputError(spec::errors::encrypted);
            bool isIt = false;
            std::string said;
            key = fromCertificate(der, false, isIt);
            from = "certificate";
            if (!isIt) {
                said = opensslSaid();
                key = fromCertificate(der, true, isIt);
                from = "CSR";
            }
            if (!isIt) {
                ERR_clear_error();
                if (auto o = keyAlgorithm(der.data(), der.size(), true)) {
                    checkAlgorithm(der, true);
                    key = privateAuto(der);
                    from = "private key";
                } else if (auto s = keyAlgorithm(der.data(), der.size(), false)) {
                    checkAlgorithm(der, false);
                    key = spki(der);
                    from = "public key";
                } else if ((key = privateOf(EVP_PKEY_RSA, der))) {
                    from = "RSA private key";
                } else if ((key = privateOf(EVP_PKEY_EC, der))) {
                    from = "EC private key";
                } else {
                    key = rsaPublic(der);
                    from = "RSA public key";
                }
            }
            if (!key) {
                std::string now = opensslSaid();
                throw InputError(spec::errors::notKey, {{"openssl", said.empty() ? now : said}});
            }
        }
        ERR_clear_error();
        std::vector<uint8_t> der = spkiOf(key.get());
        std::string pem = pki::encode("PUBLIC KEY", der.data(), der.size());
        ctx.out(spec::outputs::pem).write(reinterpret_cast<const uint8_t*>(pem.data()), pem.size());
        ctx.out(spec::outputs::der).write(der.data(), der.size());
        record::TreeRecord tree(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder b(tree);
        b.beginRoot(0, 0);
        b.string("from", from);
        b.string("algorithm", algorithmOf(key.get()));
        b.number("bits", static_cast<uint64_t>(EVP_PKEY_get_bits(key.get())));
        if (EVP_PKEY_is_a(key.get(), "EC")) {
            std::string curve = curveOf(key.get());
            if (!curve.empty()) b.string("curve", curve);
        }
        b.end();
        tree.finish(ctx.out(spec::outputs::info), b.item());
        ERR_clear_error();
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pki_key_public, PublicKey)
