// Parse X.509 (ENGINE.md, "Keys and certificates"): certificates, CRLs and CSRs read by OpenSSL's
// X509 APIs into a record (one object, or an array of them for a bundle). Read only: the one
// signature checked is the item's own (a certificate whose issuer is its subject, a CSR's proof of
// possession); no chain, no clock, no revocation, nothing fetched.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../pki.h"

#include <openssl/x509.h>

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pki_x509_parse;
using namespace pkiop;

enum class Kind { certificate, crl, csr };

const char* word(Kind k) {
    return k == Kind::certificate ? "certificate" : k == Kind::crl ? "CRL" : "CSR";
}

// A PEM label's kind, for Auto
bool kindOfLabel(const std::string& label, Kind& k) {
    if (label == "CERTIFICATE" || label == "TRUSTED CERTIFICATE" || label == "X509 CERTIFICATE") {
        k = Kind::certificate;
        return true;
    }
    if (label == "X509 CRL") {
        k = Kind::crl;
        return true;
    }
    if (label == "CERTIFICATE REQUEST" || label == "NEW CERTIFICATE REQUEST") {
        k = Kind::csr;
        return true;
    }
    return false;
}

// One item read as a kind, its DER whole: nullptr (and OpenSSL's words) when it isn't one
template <typename T, T* (*D2i)(T**, const unsigned char**, long), void (*Free)(T*)>
std::unique_ptr<T, void (*)(T*)> read(const std::vector<uint8_t>& der, std::string& said) {
    const unsigned char* q = der.data();
    T* x = D2i(nullptr, &q, static_cast<long>(der.size()));
    if (x && q != der.data() + der.size()) {
        Free(x);
        x = nullptr;
        ERR_clear_error();
        said = "the element ends before the bytes do";
    } else if (!x) {
        said = opensslSaid();
    }
    ERR_clear_error();
    return {x, Free};
}

void signatureAlgorithm(record::TreeBuilder& b, const X509_ALGOR* alg) {
    const ASN1_OBJECT* o = nullptr;
    X509_ALGOR_get0(&o, nullptr, nullptr, alg);
    b.beginObject("signatureAlgorithm");
    oidMembers(b, oidOf(o));
    b.end();
}

void signatureHex(record::TreeBuilder& b, const ASN1_BIT_STRING* sig) {
    if (sig)
        b.string("signature", pki::hex(ASN1_STRING_get0_data(sig),
                                       static_cast<size_t>(ASN1_STRING_length(sig))));
}

void certificate(record::TreeBuilder& b, Store& store, X509* x, const std::vector<uint8_t>& der) {
    b.string("kind", "certificate");
    b.number("version", static_cast<uint64_t>(X509_get_version(x) + 1));
    b.beginObject("serial");
    integerMembers(b, X509_get0_serialNumber(x));
    b.end();
    const ASN1_BIT_STRING* sig = nullptr;
    const X509_ALGOR* alg = nullptr;
    X509_get0_signature(&sig, &alg, x);
    signatureAlgorithm(b, alg);
    nameMembers(b, "issuer", X509_get_issuer_name(x));
    nameMembers(b, "subject", X509_get_subject_name(x));
    b.beginObject("validity");
    b.string("notBefore", isoOf(X509_get0_notBefore(x)));
    b.string("notAfter", isoOf(X509_get0_notAfter(x)));
    b.end();
    publicKeyMembers(b, "publicKey", X509_get_X509_PUBKEY(x));
    extensionsMembers(b, store, "extensions", X509_get0_extensions(x));
    signatureHex(b, sig);
    b.beginObject("fingerprints");
    b.string("sha1", digestHex("SHA1", der.data(), der.size()));
    b.string("sha256", digestHex("SHA256", der.data(), der.size()));
    b.end();
    // Self-signed: its issuer is its subject, and its own key verifies its signature
    bool self = false;
    if (X509_NAME_cmp(X509_get_issuer_name(x), X509_get_subject_name(x)) == 0)
        if (EVP_PKEY* k = X509_get0_pubkey(x)) self = X509_verify(x, k) == 1;
    ERR_clear_error();
    b.boolean("selfSigned", self);
}

void crl(OpContext& ctx, record::TreeBuilder& b, Store& store, X509_CRL* c) {
    b.string("kind", "crl");
    b.number("version", static_cast<uint64_t>(X509_CRL_get_version(c) + 1));
    const ASN1_BIT_STRING* sig = nullptr;
    const X509_ALGOR* alg = nullptr;
    X509_CRL_get0_signature(c, &sig, &alg);
    signatureAlgorithm(b, alg);
    nameMembers(b, "issuer", X509_CRL_get_issuer(c));
    b.string("thisUpdate", isoOf(X509_CRL_get0_lastUpdate(c)));
    if (const ASN1_TIME* next = X509_CRL_get0_nextUpdate(c)) b.string("nextUpdate", isoOf(next));
    extensionsMembers(b, store, "extensions", X509_CRL_get0_extensions(c));
    b.beginArray("revoked");
    STACK_OF(X509_REVOKED)* revoked = X509_CRL_get_REVOKED(c);
    int count = revoked ? sk_X509_REVOKED_num(revoked) : 0;
    for (int i = 0; i < count; ++i) {
        if ((i & 4095) == 4095) ctx.checkCancel();
        X509_REVOKED* r = sk_X509_REVOKED_value(revoked, i);
        b.beginObject("");
        b.beginObject("serial");
        integerMembers(b, X509_REVOKED_get0_serialNumber(r));
        b.end();
        b.string("date", isoOf(X509_REVOKED_get0_revocationDate(r)));
        // The entry's reason and invalidity date (RFC 5280 5.3.1, 5.3.2), read from their DER
        const STACK_OF(X509_EXTENSION)* exts = X509_REVOKED_get0_extensions(r);
        int n = exts ? sk_X509_EXTENSION_num(exts) : 0;
        for (int k = 0; k < n; ++k) {
            X509_EXTENSION* e = sk_X509_EXTENSION_value(exts, k);
            int nid = OBJ_obj2nid(X509_EXTENSION_get_object(e));
            if (nid != NID_crl_reason && nid != NID_invalidity_date) continue;
            const ASN1_OCTET_STRING* v = X509_EXTENSION_get_data(e);
            const uint8_t* p = ASN1_STRING_get0_data(v);
            size_t len = static_cast<size_t>(ASN1_STRING_length(v));
            if (nid == NID_crl_reason && len == 3 && p[0] == 0x0A && p[1] == 1 && p[2] <= 10 &&
                kReasons[p[2]]) {
                b.string("reason", kReasons[p[2]]);
            } else if (nid == NID_invalidity_date && len > 2 && p[0] == 0x18 && p[1] == len - 2) {
                if (auto iso = pki::timeIso(24, p + 2, len - 2)) b.string("invalidityDate", *iso);
            }
        }
        b.end();
    }
    b.end();
    signatureHex(b, sig);
    ERR_clear_error();
}

void csr(record::TreeBuilder& b, Store& store, X509_REQ* r) {
    b.string("kind", "csr");
    b.number("version", static_cast<uint64_t>(X509_REQ_get_version(r) + 1));
    const ASN1_BIT_STRING* sig = nullptr;
    const X509_ALGOR* alg = nullptr;
    X509_REQ_get0_signature(r, &sig, &alg);
    signatureAlgorithm(b, alg);
    nameMembers(b, "subject", X509_REQ_get_subject_name(r));
    publicKeyMembers(b, "publicKey", X509_REQ_get_X509_PUBKEY(r));
    STACK_OF(X509_EXTENSION)* exts = X509_REQ_get_extensions(r);
    ERR_clear_error();
    extensionsMembers(b, store, "extensions", exts);
    if (exts) sk_X509_EXTENSION_pop_free(exts, X509_EXTENSION_free);
    signatureHex(b, sig);
    // The proof of possession: the request's own key verifies its signature
    bool valid = false;
    if (EVP_PKEY* k = X509_REQ_get0_pubkey(r)) valid = X509_REQ_verify(r, k) == 1;
    ERR_clear_error();
    b.boolean("signatureValid", valid);
}

class ParseX509 : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Rope& in = ctx.input(spec::inputs::in).rope();
        if (in.size() == 0) throw InputError(spec::errors::empty);
        std::vector<uint8_t> bytes(static_cast<size_t>(in.size()));
        in.read(0, bytes.size(), bytes.data());
        std::vector<Item> items;
        try {
            items = readItems(bytes);
        } catch (const pki::PkiError& e) {
            pki::refuse(e);
        }
        // Each item's kind and object, all read before any is written
        struct Read {
            Kind kind = Kind::certificate;
            X509Ptr cert;
            CrlPtr crl;
            ReqPtr req;
        };
        std::vector<Read> reads;
        for (Item& it : items) {
            if (it.encrypted) pki::refuse(pki::PkiError("encrypted"));
            Read r;
            std::string block = std::to_string(it.block);
            std::string said;
            const std::vector<uint8_t>& der = it.der.bytes;
            auto tryKind = [&](Kind k) {
                std::string s;
                if (k == Kind::certificate) {
                    auto x = read<X509, d2i_X509, X509_free>(der, s);
                    if (x) r.cert.reset(x.release());
                } else if (k == Kind::crl) {
                    auto x = read<X509_CRL, d2i_X509_CRL, X509_CRL_free>(der, s);
                    if (x) r.crl.reset(x.release());
                } else {
                    auto x = read<X509_REQ, d2i_X509_REQ, X509_REQ_free>(der, s);
                    if (x) r.req.reset(x.release());
                }
                if (said.empty()) said = s;
                r.kind = k;
                return r.cert || r.crl || r.req;
            };
            if (p.kind == spec::Kind::auto_) {
                Kind k;
                if (!it.label.empty()) {
                    if (!kindOfLabel(it.label, k))
                        throw InputError(spec::errors::otherLabel,
                                         {{"block", block}, {"label", it.label}});
                    if (!tryKind(k))
                        throw InputError(spec::errors::notKind,
                                         {{"block", block}, {"kind", word(k)}, {"openssl", said}});
                } else if (!tryKind(Kind::certificate) && !tryKind(Kind::crl) &&
                           !tryKind(Kind::csr)) {
                    throw InputError(spec::errors::notPki, {{"block", block}, {"openssl", said}});
                }
            } else {
                Kind k = p.kind == spec::Kind::certificate ? Kind::certificate
                         : p.kind == spec::Kind::crl       ? Kind::crl
                                                           : Kind::csr;
                if (!tryKind(k))
                    throw InputError(spec::errors::notKind,
                                     {{"block", block}, {"kind", word(k)}, {"openssl", said}});
            }
            reads.push_back(std::move(r));
        }
        record::TreeRecord tree(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder b(tree);
        bool bundle = reads.size() > 1;
        b.beginRoot(0, 0, bundle);
        for (size_t i = 0; i < reads.size(); ++i) {
            if (bundle) b.beginObject("");
            Read& r = reads[i];
            if (r.kind == Kind::certificate)
                certificate(b, ctx.store(), r.cert.get(), items[i].der.bytes);
            else if (r.kind == Kind::crl)
                crl(ctx, b, ctx.store(), r.crl.get());
            else
                csr(b, ctx.store(), r.req.get());
            if (bundle) b.end();
        }
        b.end();
        tree.finish(ctx.out(spec::outputs::out), b.item());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pki_x509_parse, ParseX509)
