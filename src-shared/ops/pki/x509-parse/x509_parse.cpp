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

// A kind's words, with its article
const char* word(Kind k) {
    return k == Kind::certificate ? "a certificate" : k == Kind::crl ? "a CRL" : "a CSR";
}

// A shape's kind, when it's one this op reads
bool kindOfShape(ItemShape s, Kind& k) {
    if (s == ItemShape::certificate)
        k = Kind::certificate;
    else if (s == ItemShape::crl)
        k = Kind::crl;
    else if (s == ItemShape::csr)
        k = Kind::csr;
    else
        return false;
    return true;
}

// One item read as a kind, its DER whole: nullptr (and why) when it isn't one
template <typename T, T* (*D2i)(T**, const unsigned char**, long), void (*Free)(T*)>
std::unique_ptr<T, void (*)(T*)> read(const std::vector<uint8_t>& der, std::string& said) {
    const unsigned char* q = der.data();
    T* x = D2i(nullptr, &q, static_cast<long>(der.size()));
    if (x && q != der.data() + der.size()) {
        Free(x);
        x = nullptr;
        ERR_clear_error();
        said = "it ends at byte " + std::to_string(q - der.data()) + " of the item's " +
               std::to_string(der.size());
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

// A TRUSTED CERTIFICATE's trust settings (OpenSSL's X509_CERT_AUX after the certificate): the uses
// trusted and rejected, and the alias
void trustMembers(record::TreeBuilder& b, X509* x) {
    b.beginObject("trust");
    auto uses = [&](std::string_view member, STACK_OF(ASN1_OBJECT) * objects) {
        b.beginArray(member);
        int n = objects ? sk_ASN1_OBJECT_num(objects) : 0;
        for (int i = 0; i < n; ++i) {
            b.beginObject("");
            oidMembers(b, oidOf(sk_ASN1_OBJECT_value(objects, i)));
            b.end();
        }
        b.end();
    };
    uses("trusted", X509_get0_trust_objects(x));
    uses("rejected", X509_get0_reject_objects(x));
    int len = 0;
    if (const unsigned char* alias = X509_alias_get0(x, &len); alias && len > 0) {
        auto text = pki::stringText(12, alias, static_cast<size_t>(len));
        if (text) b.string("alias", *text);
    }
    b.end();
    ERR_clear_error();
}

void certificate(record::TreeBuilder& b, Store& store, X509* x, bool trusted) {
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
    // Over the certificate alone: a TRUSTED CERTIFICATE's trust settings aren't part of it
    int len = i2d_X509(x, nullptr);
    if (len <= 0) {
        ERR_clear_error();
        throw std::runtime_error("a certificate OpenSSL can't write");
    }
    std::vector<uint8_t> der(static_cast<size_t>(len));
    unsigned char* w = der.data();
    i2d_X509(x, &w);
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
    if (trusted) trustMembers(b, x);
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
    // The requested extensions are a copy this op owns: freed however the record's writing ends
    struct FreeExtensions {
        void operator()(STACK_OF(X509_EXTENSION) * s) const {
            sk_X509_EXTENSION_pop_free(s, X509_EXTENSION_free);
        }
    };
    std::unique_ptr<STACK_OF(X509_EXTENSION), FreeExtensions> exts(X509_REQ_get_extensions(r));
    ERR_clear_error();
    extensionsMembers(b, store, "extensions", exts.get());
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
        // Cleansed when it goes: a private key may be fed in
        Secret bytes(std::vector<uint8_t>(static_cast<size_t>(in.size())));
        in.read(0, bytes.bytes.size(), bytes.bytes.data());
        std::vector<Item> items;
        try {
            items = readItems(bytes.bytes);
        } catch (const pki::PkiError& e) {
            pki::refuse(e);
        }
        bool autoKind = p.kind == spec::Kind::auto_;
        // Auto with PEM: the blocks that aren't certificates, CRLs or CSRs (a server's key beside
        // its certificate) are skipped, named by label and number, when any block is one
        std::vector<const Item*> skipped;
        if (autoKind && !items.front().label.empty()) {
            bool any = false;
            Kind k;
            for (const Item& it : items) any = any || kindOfShape(shapeOfLabel(it.label), k);
            if (any)
                for (const Item& it : items)
                    if (!kindOfShape(shapeOfLabel(it.label), k)) skipped.push_back(&it);
        }
        // Each item's kind and object, all read before any is written
        struct Read {
            const Item* item = nullptr;
            Kind kind = Kind::certificate;
            bool trusted = false;
            X509Ptr cert;
            CrlPtr crl;
            ReqPtr req;
        };
        std::vector<Read> reads;
        for (const Item& it : items) {
            bool skip = false;
            for (const Item* s : skipped) skip = skip || s == &it;
            if (skip) continue;
            Read r;
            r.item = &it;
            std::string block = std::to_string(it.block);
            bool pem = !it.label.empty();
            ItemShape shape = pem ? shapeOfLabel(it.label) : ItemShape::unknown;
            if (it.encrypted || shape == ItemShape::encryptedKey)
                pki::refuse(pki::PkiError("encrypted"));
            // A key is Public key's input, never read here
            if (shape == ItemShape::privateKey || shape == ItemShape::publicKey)
                throw InputError(spec::errors::isKey,
                                 {{"block", block}, {"what", shapeWords(shape)}});
            const std::vector<uint8_t>& der = it.der.bytes;
            std::string said;
            std::string saidOf[3]; // by kind
            auto tryKind = [&](Kind k) {
                std::string s;
                if (k == Kind::certificate) {
                    r.trusted = it.label == "TRUSTED CERTIFICATE";
                    auto x = r.trusted ? read<X509, d2i_X509_AUX, X509_free>(der, s)
                                       : read<X509, d2i_X509, X509_free>(der, s);
                    if (x) r.cert.reset(x.release());
                } else if (k == Kind::crl) {
                    auto x = read<X509_CRL, d2i_X509_CRL, X509_CRL_free>(der, s);
                    if (x) r.crl.reset(x.release());
                } else {
                    auto x = read<X509_REQ, d2i_X509_REQ, X509_REQ_free>(der, s);
                    if (x) r.req.reset(x.release());
                }
                if (said.empty()) said = s;
                saidOf[static_cast<int>(k)] = s;
                r.kind = k;
                return r.cert || r.crl || r.req;
            };
            // Not the kind wanted: what it is instead, by its label or its DER's layout
            auto refuse = [&](Kind wanted, bool anyKind) {
                ItemShape is = pem ? shape : shapeOf(der.data(), der.size());
                Kind k;
                if (is == ItemShape::privateKey || is == ItemShape::publicKey)
                    throw InputError(spec::errors::isKey,
                                     {{"block", block}, {"what", shapeWords(is)}});
                if (is == ItemShape::encryptedKey) pki::refuse(pki::PkiError("encrypted"));
                // DER laid out as a kind every reading refused: that kind's reason
                if (anyKind && kindOfShape(is, k))
                    throw InputError(spec::errors::notKind,
                                     {{"block", block},
                                      {"kind", word(k)},
                                      {"reason", saidOf[static_cast<int>(k)]}});
                if (kindOfShape(is, k) && k != wanted)
                    throw InputError(
                        spec::errors::otherKind,
                        {{"block", block},
                         {"what", shapeWords(is)},
                         {"how", pem ? "its PEM label says " + it.label : "by its DER's layout"},
                         {"kind", word(wanted)}});
                if (anyKind)
                    throw InputError(spec::errors::notPki, {{"block", block}, {"reason", said}});
                throw InputError(spec::errors::notKind,
                                 {{"block", block}, {"kind", word(wanted)}, {"reason", said}});
            };
            if (autoKind) {
                Kind k;
                if (pem) {
                    if (!kindOfShape(shape, k))
                        throw InputError(spec::errors::otherLabel,
                                         {{"block", block}, {"label", it.label}});
                    if (!tryKind(k))
                        throw InputError(spec::errors::notKind,
                                         {{"block", block}, {"kind", word(k)}, {"reason", said}});
                } else if (!tryKind(Kind::certificate) && !tryKind(Kind::crl) &&
                           !tryKind(Kind::csr)) {
                    refuse(Kind::certificate, true);
                }
            } else {
                Kind k = p.kind == spec::Kind::certificate ? Kind::certificate
                         : p.kind == spec::Kind::crl       ? Kind::crl
                                                           : Kind::csr;
                Kind labelled;
                if (pem && kindOfShape(shape, labelled) && labelled != k) refuse(k, false);
                if (!tryKind(k)) refuse(k, false);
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
                certificate(b, ctx.store(), r.cert.get(), r.trusted);
            else if (r.kind == Kind::crl)
                crl(ctx, b, ctx.store(), r.crl.get());
            else
                csr(b, ctx.store(), r.req.get());
            // The skipped blocks, by number and label only (never their contents), on the first
            if (i == 0 && !skipped.empty()) {
                b.beginArray("skipped");
                for (const Item* s : skipped) {
                    b.beginObject("");
                    b.number("block", static_cast<uint64_t>(s->block));
                    b.string("label", s->label);
                    b.end();
                }
                b.end();
            }
            if (bundle) b.end();
        }
        b.end();
        tree.finish(ctx.out(spec::outputs::out), b.item());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pki_x509_parse, ParseX509)
