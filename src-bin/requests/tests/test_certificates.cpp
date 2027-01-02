// The certificates of the tests' own server, new at each run: a signer, and what it signed or
// didn't
#include "test_certificates.h"

#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/x509v3.h>

#include <memory>

namespace {

using Key = std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)>;
using Cert = std::unique_ptr<X509, decltype(&X509_free)>;
using File = std::unique_ptr<BIO, decltype(&BIO_free_all)>;

constexpr long kDay = 86400;

struct Kind {
    const char* name;
    const char* hosts;
    long from, until; // in days from now
    bool isSelfSigned;
};

Key newKey() {
    return {EVP_EC_gen("P-256"), EVP_PKEY_free};
}

bool add(X509* to, X509* issuer, int kind, const char* value) {
    X509V3_CTX context;
    X509V3_set_ctx(&context, issuer, to, nullptr, nullptr, 0);
    const std::unique_ptr<X509_EXTENSION, decltype(&X509_EXTENSION_free)> one(
        X509V3_EXT_conf_nid(nullptr, &context, kind, value), X509_EXTENSION_free);
    return one && X509_add_ext(to, one.get(), -1) == 1;
}

Cert newCert(EVP_PKEY* key, const char* name, long from, long until, long serial, X509* issuer) {
    Cert cert(X509_new(), X509_free);
    X509_set_version(cert.get(), X509_VERSION_3);
    ASN1_INTEGER_set(X509_get_serialNumber(cert.get()), serial);
    X509_gmtime_adj(X509_getm_notBefore(cert.get()), from * kDay);
    X509_gmtime_adj(X509_getm_notAfter(cert.get()), until * kDay);
    X509_NAME_add_entry_by_txt(X509_get_subject_name(cert.get()), "CN", MBSTRING_ASC,
                               reinterpret_cast<const unsigned char*>(name), -1, -1, 0);
    X509* const by = issuer ? issuer : cert.get();
    X509_set_issuer_name(cert.get(), X509_get_subject_name(by));
    X509_set_pubkey(cert.get(), key);
    return cert;
}

bool write(const std::filesystem::path& path, X509* cert, EVP_PKEY* key) {
    const File out(BIO_new_file(path.string().c_str(), "wb"), BIO_free_all);
    return out && (cert ? PEM_write_bio_X509(out.get(), cert)
                        : PEM_write_bio_PrivateKey(out.get(), key, nullptr, nullptr, 0, nullptr,
                                                   nullptr)) == 1;
}

} // namespace

bool makeCertificates(const std::filesystem::path& folder) {
    const Key signer = newKey();
    const Cert top = newCert(signer.get(), "BinEye's tests", -400, 400, 1, nullptr);
    if (!add(top.get(), top.get(), NID_basic_constraints, "critical,CA:TRUE") ||
        !add(top.get(), top.get(), NID_key_usage, "critical,keyCertSign,cRLSign") ||
        !X509_sign(top.get(), signer.get(), EVP_sha256()) ||
        !write(folder / "trust.pem", top.get(), nullptr))
        return false;
    const char* const hosts =
        "DNS:one.example,DNS:*.one.example,DNS:two.example,"
        "DNS:slow.example,DNS:localhost,IP:127.0.0.1";
    const Kind kinds[] = {{"good", hosts, -1, 30, false},
                          {"expired", hosts, -60, -30, false},
                          {"future", hosts, 30, 60, false},
                          {"other", "DNS:other.example", -1, 30, false},
                          {"self", hosts, -1, 30, true}};
    long serial = 2;
    for (const Kind& kind : kinds) {
        const Key key = newKey();
        X509* const issuer = kind.isSelfSigned ? nullptr : top.get();
        const Cert cert =
            newCert(key.get(), "one.example", kind.from, kind.until, serial++, issuer);
        if (!add(cert.get(), issuer ? issuer : cert.get(), NID_subject_alt_name, kind.hosts) ||
            !add(cert.get(), issuer ? issuer : cert.get(), NID_ext_key_usage, "serverAuth") ||
            !X509_sign(cert.get(), issuer ? signer.get() : key.get(), EVP_sha256()) ||
            !write(folder / (std::string(kind.name) + ".pem"), cert.get(), nullptr) ||
            !write(folder / (std::string(kind.name) + ".key"), nullptr, key.get()))
            return false;
    }
    return true;
}
