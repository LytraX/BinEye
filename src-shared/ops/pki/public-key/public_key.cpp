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

// Why the last reading of a whole form failed when OpenSSL queued nothing: bytes left over. One
// per thread: ops may run side by side
thread_local std::string leftOver;

// The reason a key, a certificate or a CSR was refused: bytes left over, else OpenSSL's words
std::string reasonNow() {
    std::string why = opensslSaid(leftOver.empty() ? "it can't read these bytes" : leftOver);
    leftOver.clear();
    return why;
}

// Notes bytes left over after an element OpenSSL read: the form needs them all
void noteLeftOver(const std::vector<uint8_t>& der, const unsigned char* q) {
    ERR_clear_error();
    leftOver = "it ends at byte " + std::to_string(q - der.data()) + " of the item's " +
               std::to_string(der.size());
}

// A key read from its DER whole: nullptr when it isn't that form (the bytes must all be used)
template <typename F>
PkeyPtr whole(const std::vector<uint8_t>& der, F d2i) {
    const unsigned char* q = der.data();
    EVP_PKEY* k = d2i(&q, static_cast<long>(der.size()));
    if (k && q != der.data() + der.size()) {
        EVP_PKEY_free(k);
        k = nullptr;
        noteLeftOver(der, q);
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

// A certificate's or a CSR's key, its algorithm checked first. A TRUSTED CERTIFICATE (`trusted`)
// has OpenSSL's trust settings after the certificate, read with it
PkeyPtr fromCertificate(const std::vector<uint8_t>& der, bool request, bool& isIt,
                        bool trusted = false) {
    const unsigned char* q = der.data();
    X509_PUBKEY* pub = nullptr;
    X509Ptr cert;
    ReqPtr req;
    if (request) {
        req.reset(d2i_X509_REQ(nullptr, &q, static_cast<long>(der.size())));
        if (req && q == der.data() + der.size())
            pub = X509_REQ_get_X509_PUBKEY(req.get());
        else if (req)
            noteLeftOver(der, q);
    } else {
        cert.reset(trusted ? d2i_X509_AUX(nullptr, &q, static_cast<long>(der.size()))
                           : d2i_X509(nullptr, &q, static_cast<long>(der.size())));
        if (cert && q == der.data() + der.size())
            pub = X509_get_X509_PUBKEY(cert.get());
        else if (cert)
            noteLeftOver(der, q);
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
        leftOver.clear();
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
                key = fromCertificate(der, false, isIt, l == "TRUSTED CERTIFICATE");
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
                                 {{"label", l + " block"}, {"reason", reasonNow()}});
        } else {
            // DER: each form in turn, an encrypted PKCS #8 first
            const std::vector<uint8_t>& der = items.front().der.bytes;
            if (encryptedPkcs8(der.data(), der.size())) throw InputError(spec::errors::encrypted);
            // A CRL holds no key: said by its layout, before OpenSSL's readings say less
            if (shapeOf(der.data(), der.size()) == ItemShape::crl)
                throw InputError(spec::errors::isCrl);
            bool isIt = false;
            std::string said;
            key = fromCertificate(der, false, isIt);
            from = "certificate";
            if (!isIt) {
                said = reasonNow();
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
                } else if (shapeOf(der.data(), der.size()) == ItemShape::publicKey) {
                    // Any two INTEGERs read as PKCS #1's RSA public key: DH parameters and an
                    // ECDSA signature would too, so only a modulus and an exponent are tried
                    key = rsaPublic(der);
                    from = "RSA public key";
                }
            }
            if (!key) {
                std::string now = reasonNow();
                throw InputError(spec::errors::notKey, {{"reason", said.empty() ? now : said}});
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
