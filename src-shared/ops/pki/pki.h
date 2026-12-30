// The PKI ops' shared pieces (ENGINE.md, "Keys and certificates"): the input read as PEM or DER,
// OpenSSL's objects freed by their owners, names and times as the records write them, and the
// common X.509 extensions decoded from their DER (pki/der.h), the same for a certificate, a CRL
// and a CSR.
//
// - Read only: nothing here validates a chain, fetches a URL, or verifies a signature but the ones
//   the ops name (a certificate's own, a CSR's proof of possession).
// - An encrypted private key is refused with PEM decode's words, but by the ops that take its
//   password (password.h).
// - A private key's bytes never reach an error, nor an output but those two ops', and are cleansed
//   after use.
#pragma once

#include "engine/op.h"

#include "pki/der.h"
#include "pki/oid.h"
#include "pki/pem.h"
#include "record/tree_record.h"

#include <openssl/asn1.h>
#include <openssl/bio.h>
#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/objects.h>
#include <openssl/x509.h>

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::bitsmixer::pkiop {

// ---- OpenSSL's objects ------------------------------------------------------------------------

struct FreeX509 {
    void operator()(X509* x) const { X509_free(x); }
};
struct FreeCrl {
    void operator()(X509_CRL* x) const { X509_CRL_free(x); }
};
struct FreeReq {
    void operator()(X509_REQ* x) const { X509_REQ_free(x); }
};
struct FreePkey {
    void operator()(EVP_PKEY* k) const { EVP_PKEY_free(k); }
};
struct FreeBio {
    void operator()(BIO* b) const { BIO_free(b); }
};
struct FreeName {
    void operator()(X509_NAME* n) const { X509_NAME_free(n); }
};
using X509Ptr = std::unique_ptr<X509, FreeX509>;
using CrlPtr = std::unique_ptr<X509_CRL, FreeCrl>;
using ReqPtr = std::unique_ptr<X509_REQ, FreeReq>;
using PkeyPtr = std::unique_ptr<EVP_PKEY, FreePkey>;
using BioPtr = std::unique_ptr<BIO, FreeBio>;
using NamePtr = std::unique_ptr<X509_NAME, FreeName>;

// Bytes cleansed when they go: a private key's text and DER
struct Secret {
    std::vector<uint8_t> bytes;
    Secret() = default;
    explicit Secret(std::vector<uint8_t> b) : bytes(std::move(b)) {}
    Secret(Secret&&) = default;
    Secret& operator=(Secret&& o) noexcept {
        wipe();
        bytes = std::move(o.bytes);
        return *this;
    }
    Secret(const Secret&) = delete;
    Secret& operator=(const Secret&) = delete;
    ~Secret() { wipe(); }
    void wipe() {
        if (!bytes.empty()) OPENSSL_cleanse(bytes.data(), bytes.size());
    }
};

// Why OpenSSL refused, its error queue then cleared: "OpenSSL said <words> (<code>)". This build
// has no error strings (no-err), so the code is the packed one with the library's and the
// reason's numbers; the common ASN.1 reasons get words here, any other stays a code. `otherwise`
// is the reason when nothing is queued (a refusal of the ops' own, such as bytes left over)
inline std::string opensslSaid(const std::string& otherwise = "it can't read these bytes") {
    unsigned long code = ERR_peek_error();
    ERR_clear_error();
    if (code == 0) return otherwise;
    char buf[256] = {};
    ERR_error_string_n(code, buf, sizeof buf);
    const char* words = nullptr;
    if (ERR_GET_LIB(code) == ERR_LIB_ASN1) {
        switch (ERR_GET_REASON(code)) {
        case ASN1_R_WRONG_TAG:
            words = "a field has another ASN.1 tag than the structure needs";
            break;
        case ASN1_R_HEADER_TOO_LONG:
            words = "an element's header runs past the bytes";
            break;
        case ASN1_R_TOO_LONG:
            words = "an element is longer than the bytes that hold it";
            break;
        case ASN1_R_NOT_ENOUGH_DATA:
            words = "the bytes end inside an element";
            break;
        case ERR_R_NESTED_ASN1_ERROR:
            words = "a field inside doesn't read";
            break;
        default:
            break;
        }
    }
    return std::string("OpenSSL said ") + (words ? std::string(words) + " (" + buf + ")" : buf);
}

// ---- the input ----------------------------------------------------------------------------------

// One item of the input: a PEM block's bytes and label, or a DER element's bytes
struct Item {
    std::string label; // empty for DER
    size_t block = 0;  // 1-based, for a PEM block or a DER element
    bool encrypted = false;
    Secret der; // cleansed when it goes: it may be a private key's
};

// The input's items. A text with a BEGIN marker anywhere is PEM (its blocks, each decoded:
// pki/pem.h's words); else the bytes are DER, split into their top-level elements. An encrypted
// block is listed, not decoded. Throws PkiError: PEM's; notDer {byte} when the first byte isn't a
// SEQUENCE's 30 (every certificate, CRL, CSR and key starts with one); derHeader {offset} when the
// first element's header can't be read; derCut {offset, length, have} when its length runs past
// the input; trailingBytes {offset} when the bytes after an element aren't one
inline std::vector<Item> readItems(const std::vector<uint8_t>& in) {
    std::string_view text(reinterpret_cast<const char*>(in.data()), in.size());
    std::vector<Item> items;
    // holdsAnyPem misses a label with a hyphen; blocks() reads it, or names a label that isn't
    // one (badLabel) where text would otherwise be called neither PEM nor DER (DER, starting 30,
    // keeps its own reading)
    bool marker =
        !in.empty() && in[0] != 0x30 && text.find("-----BEGIN ") != std::string_view::npos;
    if (pki::holdsAnyPem(text) || marker) {
        std::vector<pki::Block> blocks;
        try {
            blocks = pki::blocks(text);
        } catch (const pki::PkiError& e) {
            if (pki::holdsAnyPem(text) || std::string_view(e.why) != "noBegin") throw;
        }
        for (size_t i = 0; i < blocks.size(); ++i) {
            Item it;
            it.label = blocks[i].label;
            it.block = i + 1;
            it.encrypted = blocks[i].encrypted;
            if (!it.encrypted) it.der = Secret(pki::decode(text, blocks[i]));
            items.push_back(std::move(it));
        }
        if (!items.empty()) return items;
    }
    if (!in.empty() && in[0] != 0x30) {
        static const char* kHex = "0123456789ABCDEF";
        throw pki::PkiError("notDer", {{"byte", std::string{kHex[in[0] >> 4], kHex[in[0] & 15]}}});
    }
    size_t at = 0;
    while (at < in.size()) {
        size_t total = in.size() - at;
        try {
            pki::Header h = pki::readHeader(in.data(), at, in.size(), false);
            if (!h.indefinite) total = h.headerLength + static_cast<size_t>(h.length);
        } catch (const pki::PkiError& e) {
            if (at > 0) throw pki::PkiError("trailingBytes", {{"offset", std::to_string(at)}});
            if (std::string_view(e.why) != "lengthPastEnd")
                throw pki::PkiError("derHeader", {{"offset", "0"}});
            // The header reads: its length, and the bytes after it
            size_t header = in.size() > 1 && in[1] >= 0x80 ? 2 + (in[1] & 0x7F) : 2;
            throw pki::PkiError("derCut", {{"offset", "0"},
                                           {"length", e.values[1].second},
                                           {"have", std::to_string(in.size() - header)}});
        }
        Item it;
        it.block = items.size() + 1;
        it.der = Secret(std::vector<uint8_t>(in.begin() + static_cast<long>(at),
                                             in.begin() + static_cast<long>(at + total)));
        items.push_back(std::move(it));
        at += total;
    }
    return items;
}

// What DER holds by the outer SEQUENCE's layout, for a refusal's words: OpenSSL's own reading
// says only that the bytes aren't the kind it tried
enum class ItemShape { unknown, certificate, crl, csr, privateKey, publicKey, encryptedKey };

inline const char* shapeWords(ItemShape s) {
    switch (s) {
    case ItemShape::certificate:
        return "a certificate";
    case ItemShape::crl:
        return "a CRL";
    case ItemShape::csr:
        return "a CSR";
    case ItemShape::privateKey:
        return "a private key";
    case ItemShape::publicKey:
        return "a public key";
    case ItemShape::encryptedKey:
        return "an encrypted private key";
    default:
        return "";
    }
}

// A PEM label's shape (RFC 7468's labels, and OpenSSL's traditional key labels)
inline ItemShape shapeOfLabel(const std::string& l) {
    if (l == "CERTIFICATE" || l == "TRUSTED CERTIFICATE" || l == "X509 CERTIFICATE")
        return ItemShape::certificate;
    if (l == "X509 CRL") return ItemShape::crl;
    if (l == "CERTIFICATE REQUEST" || l == "NEW CERTIFICATE REQUEST") return ItemShape::csr;
    if (l == "PRIVATE KEY" || l == "RSA PRIVATE KEY" || l == "EC PRIVATE KEY")
        return ItemShape::privateKey;
    if (l == "PUBLIC KEY" || l == "RSA PUBLIC KEY") return ItemShape::publicKey;
    if (l == "ENCRYPTED PRIVATE KEY") return ItemShape::encryptedKey;
    return ItemShape::unknown;
}

// DER's shape. Signed objects are a SEQUENCE of three (the signed part, the algorithm, the
// signature's BIT STRING), told apart by the signed part: a certificate's starts with [0] (its
// version) or has six or more fields; a CRL's holds a time (thisUpdate) right after a SEQUENCE
// (the issuer's Name: an OCSP response's producedAt follows a [1] or [2] responder instead); a
// CSR's is four fields ending with [0] (its attributes). Keys: SubjectPublicKeyInfo {algorithm,
// BIT STRING}, EncryptedPrivateKeyInfo {algorithm, OCTET STRING}, PKCS #8 {INTEGER, algorithm,
// OCTET STRING}, SEC 1 {INTEGER, OCTET STRING, ...}, PKCS #1's private key (nine INTEGERs or more)
// and public key (two INTEGERs: an RSA modulus, positive, odd, 512 bits or more, then an odd
// exponent above 1; DH parameters, a prime and its generator 2, and an ECDSA signature are two
// INTEGERs too)
// An INTEGER that can be an RSA modulus: positive, odd, 512 bits or more
inline bool rsaModulus(const pki::Tlv& t) {
    const uint8_t* q = t.content;
    size_t n = static_cast<size_t>(t.length);
    if (n == 0 || (q[0] & 0x80)) return false;
    while (n > 0 && q[0] == 0) {
        ++q;
        --n;
    }
    if (n == 0 || !(q[n - 1] & 1)) return false;
    unsigned top = 0;
    for (unsigned v = q[0]; v; v >>= 1) ++top;
    return (n - 1) * 8 + top >= 512;
}

// An INTEGER that can be an RSA public exponent: positive, odd, above 1
inline bool rsaExponent(const pki::Tlv& t) {
    const uint8_t* q = t.content;
    size_t n = static_cast<size_t>(t.length);
    if (n == 0 || (q[0] & 0x80) || !(q[n - 1] & 1)) return false;
    for (size_t i = 0; i + 1 < n; ++i)
        if (q[i]) return true;
    return q[n - 1] > 1;
}

inline ItemShape shapeOf(const uint8_t* p, size_t n) {
    auto fields = [](const pki::Tlv& t) {
        std::vector<pki::Tlv> out;
        pki::Reader r(t.content, t.length);
        pki::Tlv c;
        while (r.next(c)) out.push_back(c);
        return out;
    };
    auto is = [](const pki::Tlv& t, uint64_t tag) {
        return t.cls == pki::kUniversal && t.tag == tag;
    };
    try {
        pki::Reader top(p, n);
        pki::Tlv outer = top.expect(16, true);
        std::vector<pki::Tlv> c = fields(outer);
        if (c.size() == 3 && is(c[0], 16) && is(c[1], 16) && is(c[2], 3)) {
            std::vector<pki::Tlv> t = fields(c[0]);
            if (t.empty()) return ItemShape::unknown;
            if (t[0].cls == pki::kContext && t[0].tag == 0) return ItemShape::certificate;
            for (size_t i = 1; i < t.size(); ++i)
                if ((is(t[i], 23) || is(t[i], 24)) && is(t[i - 1], 16)) return ItemShape::crl;
            if (t.size() == 4 && is(t[0], 2) && t[3].cls == pki::kContext && t[3].tag == 0)
                return ItemShape::csr;
            if (t.size() >= 6 && is(t[0], 2)) return ItemShape::certificate;
            return ItemShape::unknown;
        }
        if (c.size() == 2 && is(c[0], 16) && is(c[1], 3)) return ItemShape::publicKey;
        if (c.size() == 2 && is(c[0], 16) && is(c[1], 4)) return ItemShape::encryptedKey;
        if (c.size() >= 3 && is(c[0], 2) && is(c[1], 16) && is(c[2], 4))
            return ItemShape::privateKey;
        if (c.size() >= 2 && is(c[0], 2) && is(c[1], 4)) return ItemShape::privateKey;
        bool integers = !c.empty();
        for (const pki::Tlv& f : c) integers = integers && is(f, 2);
        if (integers && c.size() >= 9) return ItemShape::privateKey;
        if (integers && c.size() == 2 && rsaModulus(c[0]) && rsaExponent(c[1]))
            return ItemShape::publicKey;
    } catch (const pki::PkiError&) {
    }
    return ItemShape::unknown;
}

// ---- names, numbers and times
// ---------------------------------------------------------------------

// An OID's dotted text (pki/oid.h, from its DER) and OpenSSL's long name for it
struct Oid {
    std::string dotted, name;
};
inline Oid oidOf(const ASN1_OBJECT* o) {
    Oid r;
    if (!o) return r;
    int len = i2d_ASN1_OBJECT(o, nullptr);
    if (len > 2) {
        std::vector<uint8_t> der(static_cast<size_t>(len));
        unsigned char* p = der.data();
        i2d_ASN1_OBJECT(o, &p);
        pki::Header h = pki::readHeader(der.data(), 0, der.size(), false);
        try {
            r.dotted = pki::oidDecode(der.data() + h.headerLength, static_cast<size_t>(h.length));
        } catch (const pki::PkiError&) {
            r.dotted = pki::hex(der.data(), der.size());
        }
    }
    int nid = OBJ_obj2nid(o);
    if (nid != NID_undef)
        if (const char* ln = OBJ_nid2ln(nid)) r.name = ln;
    ERR_clear_error();
    return r;
}

// {oid, name} as members of the open object
inline void oidMembers(record::TreeBuilder& b, const Oid& o) {
    b.string("oid", o.dotted);
    if (!o.name.empty()) b.string("name", o.name);
}

// An OID's DER content (from a Reader) as {oid, name}
inline Oid oidOfContent(const uint8_t* p, size_t n) {
    Oid r;
    r.dotted = pki::oidDecode(p, n);
    std::vector<uint8_t> der = pki::derLength(n);
    der.insert(der.begin(), 0x06);
    der.insert(der.end(), p, p + n);
    const unsigned char* q = der.data();
    if (ASN1_OBJECT* o = d2i_ASN1_OBJECT(nullptr, &q, static_cast<long>(der.size()))) {
        int nid = OBJ_obj2nid(o);
        if (nid != NID_undef)
            if (const char* ln = OBJ_nid2ln(nid)) r.name = ln;
        ASN1_OBJECT_free(o);
    }
    ERR_clear_error();
    return r;
}

// An ASN1_TIME as the date ops write a date (pki/der.h's timeIso)
inline std::string isoOf(const ASN1_TIME* t) {
    if (!t) return "";
    auto iso = pki::timeIso(static_cast<uint64_t>(ASN1_STRING_type(t)), ASN1_STRING_get0_data(t),
                            static_cast<size_t>(ASN1_STRING_length(t)));
    return iso ? *iso
               : std::string(reinterpret_cast<const char*>(ASN1_STRING_get0_data(t)),
                             static_cast<size_t>(ASN1_STRING_length(t)));
}

// An INTEGER as {hex, decimal}: its DER content's hex (two's complement, as written) and its value
inline void integerMembers(record::TreeBuilder& b, const ASN1_INTEGER* i) {
    int len = i2d_ASN1_INTEGER(i, nullptr);
    if (len <= 0) {
        ERR_clear_error();
        return;
    }
    std::vector<uint8_t> der(static_cast<size_t>(len));
    unsigned char* p = der.data();
    i2d_ASN1_INTEGER(i, &p);
    pki::Header h = pki::readHeader(der.data(), 0, der.size(), false);
    const uint8_t* c = der.data() + h.headerLength;
    size_t n = static_cast<size_t>(h.length);
    b.string("hex", pki::hex(c, n));
    if (auto d = pki::integerDecimal(c, n)) b.string("decimal", *d);
}

// A Name as RFC 4514 text (OpenSSL's RFC 2253 form, which RFC 4514 keeps: the last RDN first,
// short names, UTF-8 left as it is)
inline std::string nameText(const X509_NAME* n) {
    BioPtr bio(BIO_new(BIO_s_mem()));
    if (!bio) throw std::runtime_error("no memory for a buffer");
    unsigned long flags = XN_FLAG_RFC2253 & ~static_cast<unsigned long>(ASN1_STRFLGS_ESC_MSB);
    if (X509_NAME_print_ex(bio.get(), n, 0, flags) < 0) {
        ERR_clear_error();
        return "";
    }
    char* data = nullptr;
    long len = BIO_get_mem_data(bio.get(), &data);
    // An empty name (a certificate whose subject is all in its SAN) writes nothing
    if (len <= 0 || !data) return "";
    return std::string(data, static_cast<size_t>(len));
}

// A Name: {text, attributes: [{oid, name, short, value}]}, the attributes in the order written
inline void nameMembers(record::TreeBuilder& b, std::string_view member, const X509_NAME* n) {
    b.beginObject(member);
    b.string("text", nameText(n));
    b.beginArray("attributes");
    int count = X509_NAME_entry_count(n);
    for (int i = 0; i < count; ++i) {
        const X509_NAME_ENTRY* e = X509_NAME_get_entry(n, i);
        b.beginObject("");
        const ASN1_OBJECT* o = X509_NAME_ENTRY_get_object(e);
        Oid oid = oidOf(o);
        b.string("oid", oid.dotted);
        if (!oid.name.empty()) b.string("name", oid.name);
        int nid = OBJ_obj2nid(o);
        if (const char* sn = nid != NID_undef ? OBJ_nid2sn(nid) : nullptr) b.string("short", sn);
        const ASN1_STRING* v = X509_NAME_ENTRY_get_data(e);
        auto text =
            pki::stringText(static_cast<uint64_t>(ASN1_STRING_type(v)), ASN1_STRING_get0_data(v),
                            static_cast<size_t>(ASN1_STRING_length(v)));
        if (text)
            b.string("value", *text);
        else
            b.string("hex", pki::hex(ASN1_STRING_get0_data(v),
                                     static_cast<size_t>(ASN1_STRING_length(v))));
        b.end();
    }
    b.end();
    b.end();
    ERR_clear_error();
}

// ---- the public key
// -------------------------------------------------------------------------------

// A curve's name: the NIST name when it has one (P-256), else OpenSSL's group name (secp256k1)
inline std::string curveOf(EVP_PKEY* k) {
    char name[80] = {};
    size_t len = 0;
    if (EVP_PKEY_get_utf8_string_param(k, "group", name, sizeof name, &len) != 1) {
        ERR_clear_error();
        return "";
    }
    std::string g(name, len);
    if (g == "prime256v1" || g == "P-256") return "P-256";
    if (g == "secp384r1" || g == "P-384") return "P-384";
    if (g == "secp521r1" || g == "P-521") return "P-521";
    return g;
}

// A key's algorithm as OpenSSL names its type (RSA, RSA-PSS, EC, ED25519, ED448, X25519, X448)
inline std::string algorithmOf(EVP_PKEY* k) {
    const char* t = EVP_PKEY_get0_type_name(k);
    return t ? t : "unknown";
}

// The key's SubjectPublicKeyInfo DER
inline std::vector<uint8_t> spkiOf(EVP_PKEY* k) {
    int len = i2d_PUBKEY(k, nullptr);
    if (len <= 0) {
        ERR_clear_error();
        throw std::runtime_error("a public key OpenSSL can't write");
    }
    std::vector<uint8_t> der(static_cast<size_t>(len));
    unsigned char* p = der.data();
    i2d_PUBKEY(k, &p);
    return der;
}

// The algorithms whose keys this build's OpenSSL reads, by their OIDs (RFC 8017, RFC 5480,
// RFC 8410)
inline bool supportedKeyOid(const std::string& dotted) {
    return dotted == "1.2.840.113549.1.1.1" || dotted == "1.2.840.113549.1.1.10" ||
           dotted == "1.2.840.10045.2.1" || dotted == "1.3.101.110" || dotted == "1.3.101.111" ||
           dotted == "1.3.101.112" || dotted == "1.3.101.113";
}

// An algorithm's words for a refusal: OpenSSL's long name, else the dotted OID
inline std::string algorithmWords(const Oid& o) {
    return o.name.empty() ? o.dotted : o.name + " (" + o.dotted + ")";
}

// A SubjectPublicKeyInfo's or a PKCS #8 PrivateKeyInfo's algorithm OID, read from its DER (nullopt
// when the bytes aren't that shape)
inline std::optional<Oid> keyAlgorithm(const uint8_t* p, size_t n, bool privateInfo) {
    try {
        pki::Reader top(p, n);
        pki::Tlv outer = top.expect(16, true);
        pki::Reader in(outer.content, outer.length);
        if (privateInfo) in.expect(2, false); // the version
        pki::Tlv alg = in.expect(16, true);
        pki::Reader a(alg.content, alg.length);
        pki::Tlv oid = a.expect(6, false);
        return oidOfContent(oid.content, oid.length);
    } catch (const pki::PkiError&) {
        return std::nullopt;
    }
}

// Whether DER bytes are PKCS #8's EncryptedPrivateKeyInfo: a SEQUENCE of an AlgorithmIdentifier
// naming a password-based scheme (PKCS #5's PBES1 and PBES2, PKCS #12's PBEs) and an OCTET STRING
inline bool encryptedPkcs8(const uint8_t* p, size_t n) {
    try {
        pki::Reader top(p, n);
        pki::Tlv outer = top.expect(16, true);
        if (!top.atEnd()) return false;
        pki::Reader in(outer.content, outer.length);
        pki::Tlv alg = in.expect(16, true);
        in.expect(4, false);
        if (!in.atEnd()) return false;
        pki::Reader a(alg.content, alg.length);
        pki::Tlv oid = a.expect(6, false);
        std::string d = pki::oidDecode(oid.content, oid.length);
        return d.rfind("1.2.840.113549.1.5.", 0) == 0 || d.rfind("1.2.840.113549.1.12.1.", 0) == 0;
    } catch (const pki::PkiError&) {
        return false;
    }
}

// The public key's members: {algorithm, oid, name, bits, curve, pem}, or {oid, name, note} when
// this build's OpenSSL doesn't read the key
inline void publicKeyMembers(record::TreeBuilder& b, std::string_view member, X509_PUBKEY* pub) {
    b.beginObject(member);
    ASN1_OBJECT* alg = nullptr;
    X509_PUBKEY_get0_param(&alg, nullptr, nullptr, nullptr, pub);
    Oid o = oidOf(alg);
    EVP_PKEY* k = X509_PUBKEY_get0(pub);
    ERR_clear_error();
    if (k) {
        b.string("algorithm", algorithmOf(k));
        oidMembers(b, o);
        b.number("bits", static_cast<uint64_t>(EVP_PKEY_get_bits(k)));
        std::string curve = EVP_PKEY_is_a(k, "EC") ? curveOf(k) : "";
        if (!curve.empty()) b.string("curve", curve);
    } else {
        oidMembers(b, o);
        b.string("note", "This build's OpenSSL doesn't read " + algorithmWords(o) + " keys");
    }
    int len = i2d_X509_PUBKEY(pub, nullptr);
    if (len > 0) {
        std::vector<uint8_t> der(static_cast<size_t>(len));
        unsigned char* p = der.data();
        i2d_X509_PUBKEY(pub, &p);
        b.string("pem", pki::encode("PUBLIC KEY", der.data(), der.size()));
    }
    ERR_clear_error();
    b.end();
}

// ---- extensions ---------------------------------------------------------------------------------

// RFC 5280 4.2.1.3's bits, in order
inline const char* const kKeyUsage[] = {"digitalSignature", "nonRepudiation", "keyEncipherment",
                                        "dataEncipherment", "keyAgreement",   "keyCertSign",
                                        "cRLSign",          "encipherOnly",   "decipherOnly"};
// RFC 5280 5.3.1's reasons; 7 is unused
inline const char* const kReasons[] = {
    "unspecified",   "keyCompromise",        "cACompromise",    "affiliationChanged",
    "superseded",    "cessationOfOperation", "certificateHold", nullptr,
    "removeFromCRL", "privilegeWithdrawn",   "aACompromise"};

// RFC 5280 4.2.1.13's ReasonFlags bits (a distribution point's reasons), in order
inline const char* const kReasonFlags[] = {
    "unused",      "keyCompromise",        "cACompromise",    "affiliationChanged",
    "superseded",  "cessationOfOperation", "certificateHold", "privilegeWithdrawn",
    "aACompromise"};

// A BIT STRING's named bits that are set (the first content byte counts the unused bits)
inline void bitNames(record::TreeBuilder& b, std::string_view member, const pki::Tlv& t,
                     const char* const* names, size_t count) {
    b.beginArray(member);
    if (t.length > 1) {
        size_t bits = (t.length - 1) * 8 - (t.content[0] & 7);
        for (size_t i = 0; i < bits && i < count; ++i)
            if (t.content[1 + i / 8] & (0x80 >> (i % 8))) b.string("", names[i]);
    }
    b.end();
}

// An IP address's text: dotted IPv4, RFC 5952's IPv6; anything else in hex
inline std::string ipText(const uint8_t* p, size_t n) {
    if (n == 4)
        return std::to_string(p[0]) + "." + std::to_string(p[1]) + "." + std::to_string(p[2]) +
               "." + std::to_string(p[3]);
    if (n != 16) return pki::hex(p, n);
    uint16_t w[8];
    for (int i = 0; i < 8; ++i) w[i] = static_cast<uint16_t>((p[2 * i] << 8) | p[2 * i + 1]);
    // The longest run of two or more zero groups, the first of equal runs, becomes "::"
    int best = -1, bestLen = 0;
    for (int i = 0; i < 8;) {
        if (w[i]) {
            ++i;
            continue;
        }
        int j = i;
        while (j < 8 && !w[j]) ++j;
        if (j - i > bestLen && j - i >= 2) {
            best = i;
            bestLen = j - i;
        }
        i = j;
    }
    static const char* kHex = "0123456789abcdef";
    std::string out;
    for (int i = 0; i < 8; ++i) {
        if (i == best) {
            out += "::";
            i += bestLen - 1;
            continue;
        }
        if (!out.empty() && out.back() != ':') out.push_back(':');
        std::string g;
        uint16_t v = w[i];
        do {
            g.insert(g.begin(), kHex[v & 15]);
            v = static_cast<uint16_t>(v >> 4);
        } while (v);
        out += g;
    }
    return out;
}

// A GeneralName (RFC 5280 4.2.1.6) as {type, value}: email, dns, uri, ip, directoryName (RFC 4514
// text), registeredId (dotted), otherName ({typeId, hex}); x400Address and ediPartyName in hex
inline void generalName(record::TreeBuilder& b, const pki::Tlv& t) {
    b.beginObject("");
    auto text = [&](const char* type) {
        b.string("type", type);
        auto s = pki::stringText(22, t.content, t.length);
        if (s)
            b.string("value", *s);
        else
            b.string("hex", pki::hex(t.content, t.length));
    };
    if (t.cls != pki::kContext) {
        b.string("type", "unknown");
        b.string("hex", pki::hex(t.content, t.length));
    } else if (t.tag == 1) {
        text("email");
    } else if (t.tag == 2) {
        text("dns");
    } else if (t.tag == 6) {
        text("uri");
    } else if (t.tag == 7) {
        b.string("type", "ip");
        b.string("value", ipText(t.content, t.length));
    } else if (t.tag == 4) {
        b.string("type", "directoryName");
        const unsigned char* q = t.content;
        NamePtr n(d2i_X509_NAME(nullptr, &q, static_cast<long>(t.length)));
        if (n)
            b.string("value", nameText(n.get()));
        else
            b.string("hex", pki::hex(t.content, t.length));
        ERR_clear_error();
    } else if (t.tag == 8) {
        b.string("type", "registeredId");
        b.string("value", pki::oidDecode(t.content, t.length));
    } else if (t.tag == 0) {
        b.string("type", "otherName");
        pki::Reader r(t.content, t.length);
        pki::Tlv id = r.expect(6, false);
        b.string("typeId", pki::oidDecode(id.content, id.length));
        b.string("hex", pki::hex(t.content + id.total, t.length - id.total));
    } else {
        b.string("type", t.tag == 3 ? "x400Address" : "ediPartyName");
        b.string("hex", pki::hex(t.content, t.length));
    }
    b.end();
}

inline void generalNames(record::TreeBuilder& b, std::string_view member, const uint8_t* p,
                         size_t n) {
    b.beginArray(member);
    pki::Reader r(p, n);
    pki::Tlv t;
    while (r.next(t)) generalName(b, t);
    b.end();
}

// One extension's value decoded, as members of the open `value` object. Throws PkiError when the
// bytes aren't the extension's structure
inline void decodeExtension(record::TreeBuilder& b, const std::string& oid, const uint8_t* p,
                            size_t n) {
    pki::Reader top(p, n);
    auto whole = [&](uint64_t tag, bool constructed) {
        pki::Tlv t = top.expect(tag, constructed);
        if (!top.atEnd())
            throw pki::PkiError("badStructure", {{"offset", std::to_string(t.total)}});
        return t;
    };
    if (oid == "2.5.29.17" || oid == "2.5.29.18") { // subject and issuer alternative names
        pki::Tlv s = whole(16, true);
        generalNames(b, "names", s.content, s.length);
    } else if (oid == "2.5.29.15") { // key usage
        pki::Tlv s = whole(3, false);
        bitNames(b, "usages", s, kKeyUsage, 9);
    } else if (oid == "2.5.29.37") { // extended key usage
        pki::Tlv s = whole(16, true);
        b.beginArray("usages");
        pki::Reader r(s.content, s.length);
        pki::Tlv t;
        while (r.next(t)) {
            if (t.cls != pki::kUniversal || t.tag != 6) throw pki::PkiError("badStructure");
            b.beginObject("");
            oidMembers(b, oidOfContent(t.content, t.length));
            b.end();
        }
        b.end();
    } else if (oid == "2.5.29.19") { // basic constraints
        pki::Tlv s = whole(16, true);
        pki::Reader r(s.content, s.length);
        pki::Tlv t;
        bool ca = false;
        std::optional<std::string> path;
        while (r.next(t)) {
            if (t.cls == pki::kUniversal && t.tag == 1 && t.length == 1)
                ca = t.content[0] != 0;
            else if (t.cls == pki::kUniversal && t.tag == 2)
                path = pki::integerDecimal(t.content, t.length);
            else
                throw pki::PkiError("badStructure");
        }
        b.boolean("ca", ca);
        if (path) b.string("pathLength", *path);
    } else if (oid == "2.5.29.14") { // subject key identifier
        pki::Tlv s = whole(4, false);
        b.string("keyId", pki::hex(s.content, s.length));
    } else if (oid == "2.5.29.35") { // authority key identifier
        pki::Tlv s = whole(16, true);
        pki::Reader r(s.content, s.length);
        pki::Tlv t;
        while (r.next(t)) {
            if (t.cls != pki::kContext) throw pki::PkiError("badStructure");
            if (t.tag == 0)
                b.string("keyId", pki::hex(t.content, t.length));
            else if (t.tag == 1)
                generalNames(b, "issuer", t.content, t.length);
            else if (t.tag == 2)
                b.string("serial", pki::hex(t.content, t.length));
            else
                throw pki::PkiError("badStructure");
        }
    } else if (oid == "2.5.29.31" || oid == "2.5.29.46") { // CRL distribution points, freshest CRL
        pki::Tlv s = whole(16, true);
        b.beginArray("points");
        pki::Reader r(s.content, s.length);
        pki::Tlv dp;
        while (r.next(dp)) {
            if (dp.cls != pki::kUniversal || dp.tag != 16) throw pki::PkiError("badStructure");
            b.beginObject("");
            pki::Reader f(dp.content, dp.length);
            pki::Tlv t;
            while (f.next(t)) {
                if (t.cls != pki::kContext) throw pki::PkiError("badStructure");
                if (t.tag == 0) {
                    pki::Reader nm(t.content, t.length);
                    pki::Tlv name;
                    if (!nm.next(name)) throw pki::PkiError("badStructure");
                    if (name.tag == 0)
                        generalNames(b, "names", name.content, name.length);
                    else
                        b.string("relativeName", pki::hex(name.content, name.length));
                } else if (t.tag == 1) {
                    t.tag = 3;
                    bitNames(b, "reasons", t, kReasonFlags, 9);
                } else if (t.tag == 2) {
                    generalNames(b, "crlIssuer", t.content, t.length);
                }
            }
            b.end();
        }
        b.end();
    } else if (oid == "1.3.6.1.5.5.7.1.1" || oid == "1.3.6.1.5.5.7.1.11") { // AIA, SIA
        pki::Tlv s = whole(16, true);
        b.beginArray("access");
        pki::Reader r(s.content, s.length);
        pki::Tlv ad;
        while (r.next(ad)) {
            pki::Reader f(ad.content, ad.length);
            pki::Tlv m = f.expect(6, false);
            pki::Tlv loc;
            if (!f.next(loc)) throw pki::PkiError("badStructure");
            b.beginObject("");
            b.beginObject("method");
            oidMembers(b, oidOfContent(m.content, m.length));
            b.end();
            b.beginArray("location");
            generalName(b, loc);
            b.end();
            b.end();
        }
        b.end();
    } else if (oid == "2.5.29.32") { // certificate policies
        pki::Tlv s = whole(16, true);
        b.beginArray("policies");
        pki::Reader r(s.content, s.length);
        pki::Tlv pi;
        while (r.next(pi)) {
            pki::Reader f(pi.content, pi.length);
            pki::Tlv id = f.expect(6, false);
            b.beginObject("");
            oidMembers(b, oidOfContent(id.content, id.length));
            pki::Tlv qs;
            if (f.next(qs)) {
                b.beginArray("qualifiers");
                pki::Reader q(qs.content, qs.length);
                pki::Tlv qi;
                while (q.next(qi)) {
                    pki::Reader g(qi.content, qi.length);
                    pki::Tlv qid = g.expect(6, false);
                    b.beginObject("");
                    Oid qo = oidOfContent(qid.content, qid.length);
                    oidMembers(b, qo);
                    pki::Tlv v;
                    if (g.next(v)) {
                        auto text = qo.dotted == "1.3.6.1.5.5.7.2.1" && v.tag == 22
                                        ? pki::stringText(22, v.content, v.length)
                                        : std::nullopt;
                        if (text)
                            b.string("cps", *text);
                        else
                            b.string("hex", pki::hex(v.content - (v.total - v.length), v.total));
                    }
                    b.end();
                }
                b.end();
            }
            b.end();
        }
        b.end();
    } else if (oid == "2.5.29.20" || oid == "2.5.29.27") { // CRL number, delta CRL indicator
        pki::Tlv s = whole(2, false);
        auto d = pki::integerDecimal(s.content, s.length);
        if (!d) throw pki::PkiError("badStructure");
        b.string("number", *d);
    } else if (oid == "2.5.29.21") { // a CRL entry's reason
        pki::Tlv s = whole(10, false);
        if (s.length != 1 || s.content[0] > 10 || !kReasons[s.content[0]])
            throw pki::PkiError("badStructure");
        b.string("reason", kReasons[s.content[0]]);
    } else if (oid == "2.5.29.24") { // a CRL entry's invalidity date
        pki::Tlv s = whole(24, false);
        auto iso = pki::timeIso(24, s.content, s.length);
        if (!iso) throw pki::PkiError("badStructure");
        b.string("date", *iso);
    } else {
        throw pki::PkiError("unknown");
    }
}

// Whether the extension's OID is one decodeExtension reads
inline bool knownExtension(const std::string& oid) {
    static const char* const kKnown[] = {
        "2.5.29.17", "2.5.29.18",         "2.5.29.15",          "2.5.29.37",
        "2.5.29.19", "2.5.29.14",         "2.5.29.35",          "2.5.29.31",
        "2.5.29.46", "1.3.6.1.5.5.7.1.1", "1.3.6.1.5.5.7.1.11", "2.5.29.32",
        "2.5.29.20", "2.5.29.27",         "2.5.29.21",          "2.5.29.24"};
    for (const char* k : kKnown)
        if (oid == k) return true;
    return false;
}

// One extension: {oid, name, critical, hex, value} (value when decoded; a known one that doesn't
// decode has a note instead). `store` holds a dry run's scratch record
inline void extensionMembers(record::TreeBuilder& b, Store& store, const X509_EXTENSION* e) {
    b.beginObject("");
    Oid o = oidOf(X509_EXTENSION_get_object(const_cast<X509_EXTENSION*>(e)));
    oidMembers(b, o);
    b.boolean("critical", X509_EXTENSION_get_critical(e) != 0);
    const ASN1_OCTET_STRING* v = X509_EXTENSION_get_data(const_cast<X509_EXTENSION*>(e));
    const uint8_t* p = ASN1_STRING_get0_data(v);
    size_t n = static_cast<size_t>(ASN1_STRING_length(v));
    b.string("hex", pki::hex(p, n));
    if (knownExtension(o.dotted)) {
        try {
            // A dry run into a scratch record first, so a value that turns out malformed leaves
            // nothing half written in the record
            record::TreeRecord scratch(store, Rope(), UINT64_MAX);
            record::TreeBuilder dry(scratch);
            dry.beginRoot(0, 0);
            decodeExtension(dry, o.dotted, p, n);
            dry.end();
            b.beginObject("value");
            decodeExtension(b, o.dotted, p, n);
            b.end();
        } catch (const pki::PkiError&) {
            b.string("note", "Its value isn't this extension's structure");
        }
    }
    b.end();
}

inline void extensionsMembers(record::TreeBuilder& b, Store& store, std::string_view member,
                              const STACK_OF(X509_EXTENSION) * exts) {
    b.beginArray(member);
    int count = exts ? sk_X509_EXTENSION_num(exts) : 0;
    for (int i = 0; i < count; ++i) extensionMembers(b, store, sk_X509_EXTENSION_value(exts, i));
    b.end();
}

// The digest of bytes, lower-case hex
inline std::string digestHex(const char* md, const uint8_t* p, size_t n) {
    std::unique_ptr<EVP_MD, decltype(&EVP_MD_free)> m(EVP_MD_fetch(nullptr, md, nullptr),
                                                      &EVP_MD_free);
    if (!m) {
        ERR_clear_error();
        throw std::runtime_error("a digest the build lacks");
    }
    unsigned char out[EVP_MAX_MD_SIZE];
    unsigned int len = 0;
    if (EVP_Digest(p, n, out, &len, m.get(), nullptr) != 1) {
        ERR_clear_error();
        throw std::runtime_error("a digest failed");
    }
    return pki::hex(out, len);
}

} // namespace bineye::bitsmixer::pkiop
