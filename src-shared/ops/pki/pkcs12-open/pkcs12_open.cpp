// Open PKCS #12 (RFC 7292; ENGINE.md, "Keys with a password"): the keys and certificates of a .p12
// or .pfx file. Its check of the whole (the MAC) says first whether the password is right and the
// file as it was written; then each encrypted part is opened, and the keys inside.
//
// The file is BER, so it's made DER first (pki/ber.h), and again wherever an OCTET STRING holds
// more of it.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../password.h"
#include "pki/ber.h"

#include <openssl/x509.h>

#include <algorithm>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pki_pkcs12_open;
using namespace pkiop;

// The most iterations one file may take, its check and all its parts together
constexpr uint64_t kMostInAll = 3 * kMostIterations;

const char* const kData = "1.2.840.113549.1.7.1";
const char* const kSignedData = "1.2.840.113549.1.7.2";
const char* const kEnvelopedData = "1.2.840.113549.1.7.3";
const char* const kEncryptedData = "1.2.840.113549.1.7.6";

[[noreturn]] void broken() {
    throw pki::PkiError("badStructure");
}

// A SEQUENCE's elements, `least` of them or more
std::vector<pki::Tlv> elements(const pki::Tlv& t, size_t least) {
    std::vector<pki::Tlv> out;
    pki::Reader r(t.content, t.length);
    pki::Tlv e;
    while (r.next(e)) out.push_back(e);
    if (out.size() < least) broken();
    return out;
}
std::vector<pki::Tlv> sequence(const pki::Tlv& t, size_t least) {
    if (!isTag(t, 16) || !t.constructed) broken();
    return elements(t, least);
}

std::string oidText(const pki::Tlv& t) {
    if (!isTag(t, 6)) broken();
    return pki::oidDecode(t.content, t.length);
}

// What an EXPLICIT [0] holds
pki::Tlv explicit0(const pki::Tlv& t) {
    if (t.cls != pki::kContext || t.tag != 0 || !t.constructed) broken();
    return elements(t, 1)[0];
}

// An element's bytes, its header with them
Secret wholeOf(const pki::Tlv& t) {
    return Secret(std::vector<uint8_t>(t.content - (t.total - t.length), t.content + t.length));
}

// The DER of what an OCTET STRING holds
Secret inside(const pki::Tlv& t) {
    if (!isTag(t, 4)) broken();
    return Secret(pki::toDer(t.content, t.length));
}

// ContentInfo (RFC 7292 section 4): {the type, [0] the content}
struct Content {
    std::string type;
    std::optional<pki::Tlv> value;
};
Content contentOf(const pki::Tlv& t) {
    const std::vector<pki::Tlv> f = sequence(t, 1);
    Content c{oidText(f[0]), std::nullopt};
    if (f.size() > 1) c.value = explicit0(f[1]);
    return c;
}

// An encrypted SafeContents opened: a SEQUENCE of bags, each a SEQUENCE that starts with an OID.
// The plain bytes may be BER
bool isSafeContents(const std::vector<uint8_t>& bytes) {
    try {
        const Secret der(pki::toDer(bytes.data(), bytes.size()));
        if (der.bytes[0] != 0x30) return false;
        for (const pki::Tlv& bag : fieldsOf(der.bytes))
            if (!isTag(sequence(bag, 1)[0], 6)) return false;
        return true;
    } catch (const pki::PkiError&) {
        return false;
    }
}

const char* digestHash(const std::string& oid) {
    static const std::pair<const char*, const char*> known[] = {
        {"1.2.840.113549.2.5", "MD5"},
        {"1.3.14.3.2.26", "SHA1"},
        {"2.16.840.1.101.3.4.2.4", "SHA2-224"},
        {"2.16.840.1.101.3.4.2.1", "SHA2-256"},
        {"2.16.840.1.101.3.4.2.2", "SHA2-384"},
        {"2.16.840.1.101.3.4.2.3", "SHA2-512"},
        {"2.16.840.1.101.3.4.2.5", "SHA2-512/224"},
        {"2.16.840.1.101.3.4.2.6", "SHA2-512/256"},
    };
    for (const auto& [id, md] : known)
        if (oid == id) return md;
    return nullptr;
}

// The check of the whole file: an HMAC under a key made from the password, by PKCS #12's own KDF
// (RFC 7292 section 4) or by PBKDF2 (PBMAC1, RFC 9579)
struct Mac {
    bool pbmac1 = false;
    const char* hash = "SHA1"; // the HMAC's
    Scheme kdf;                // its hash, salt and iterations; keyBytes the HMAC key's
    std::vector<uint8_t> digest;
};

Mac macOf(const pki::Tlv& t) {
    try {
        const std::vector<pki::Tlv> f = sequence(t, 2);
        const std::vector<pki::Tlv> info = sequence(f[0], 2);
        const Algorithm a = algorithmOf(info[0]);
        Mac m;
        if (!isTag(info[1], 4) || !isTag(f[1], 4)) broken();
        m.digest = bytesOf(info[1]);
        if (a.oid.dotted == "1.2.840.113549.1.5.14") {
            if (!a.parameters) broken();
            const std::vector<pki::Tlv> p = sequence(*a.parameters, 2);
            const Algorithm kdf = algorithmOf(p[0]), mac = algorithmOf(p[1]);
            if (kdf.oid.dotted != "1.2.840.113549.1.5.12") unknownScheme(kdf.oid);
            m.pbmac1 = true;
            m.hash = hmacHash(mac.oid.dotted);
            if (!m.hash) unknownScheme(mac.oid);
            if (!kdf.parameters) broken();
            const std::optional<uint64_t> length = readPbkdf2(*kdf.parameters, m.kdf);
            if (!length || *length == 0 || *length > 1024) broken();
            m.kdf.keyBytes = static_cast<size_t>(*length);
        } else {
            m.hash = digestHash(a.oid.dotted);
            if (!m.hash) unknownScheme(a.oid);
            m.kdf.kdf = Kdf::pkcs12;
            m.kdf.hash = m.hash;
            m.kdf.salt = bytesOf(f[1]);
            m.kdf.iterations = f.size() > 2 ? iterationsOf(f[2]) : 1;
            m.kdf.keyBytes = hash::mdSize(m.hash);
        }
        if (m.digest.size() != hash::mdSize(m.hash)) broken();
        return m;
    } catch (const pki::PkiError& e) {
        const std::string_view why = e.why;
        if (why == "unknownScheme" || why == "iterations") throw;
        throw pki::PkiError("badMac");
    }
}

std::unique_ptr<KeyWork> macWork(const Mac& m, const std::vector<uint8_t>& password) {
    if (m.pbmac1)
        return std::make_unique<Pbkdf2Work>(m.kdf.hash, password, m.kdf.salt, m.kdf.iterations,
                                            m.kdf.keyBytes);
    return std::make_unique<Pkcs12Work>(m.hash, password, m.kdf.salt, m.kdf.iterations,
                                        std::vector<Pkcs12Work::Part>{{3, m.kdf.keyBytes}});
}

// What a bag's attributes say of it (RFC 7292 section 4.2)
struct Named {
    std::optional<std::string> name;
    std::string keyId; // hex
};
struct Key : Named {
    std::optional<Scheme> scheme;
    Secret der;
    bool opened = true;
};
struct Certificate : Named {
    std::vector<uint8_t> der;
};
struct Other : Named {
    std::string type;
};
struct Part {
    std::optional<Scheme> scheme;
    size_t bags = 0;
};

class Pkcs12Open : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }
    bool step(OpContext& ctx, uint64_t bytes) override {
        try {
            if (!started_) {
                started_ = true;
                start(ctx);
            }
            const bool over = inPieces(
                ctx, bytes, [&](uint64_t& budget) { return advance(ctx, budget); },
                [&] { ctx.progress.set(std::min(done_ + doing(), total_), total_); });
            if (over) finish(ctx);
            return over;
        } catch (const pki::PkiError& e) {
            const std::string_view why = e.why;
            for (const char* known :
                 {"unknownScheme", "badScheme", "iterations", "iterationsInAll", "scryptNumbers",
                  "scryptWork", "cutData", "badMac", "signedFile", "envelopedPart", "otherItem",
                  "notPkcs12", "version", "trailingBytes", "cut", "encryptedKey"})
                if (why == known) pki::refuse(e);
            throw InputError(spec::errors::badStructure);
        }
    }

private:
    // An encrypted part or key waiting to be opened
    struct Job {
        Scheme scheme;
        std::vector<uint8_t> data;
        std::optional<size_t> key; // keys_'s; none: a SafeContents
    };

    void start(OpContext& ctx) {
        const Rope& in = ctx.input(spec::inputs::in).rope();
        if (in.size() == 0) throw InputError(spec::errors::empty);
        Secret all(std::vector<uint8_t>(static_cast<size_t>(in.size())));
        in.read(0, all.bytes.size(), all.bytes.data());
        password_ = spec::readParams(ctx.params).password;
        const std::string_view text(reinterpret_cast<const char*>(all.bytes.data()),
                                    all.bytes.size());
        if (pki::holdsAnyPem(text)) throw InputError(spec::errors::isPem);
        if (all.bytes[0] != 0x30) {
            const std::vector<uint8_t> first(all.bytes.begin(), all.bytes.begin() + 1);
            throw InputError(spec::errors::notDer, {{"byte", pki::hex(first.data(), 1)}});
        }
        Secret file;
        try {
            file = Secret(pki::toDer(all.bytes.data(), all.bytes.size()));
        } catch (const pki::PkiError& e) {
            const std::string_view why = e.why;
            if (why == "lengthPastEnd" || why == "headerCut") throw pki::PkiError("cut");
            throw;
        }
        // PFX (RFC 7292 section 4): {version, the content, its check}
        const std::vector<pki::Tlv> f = fieldsOf(file.bytes);
        if (f.size() < 2 || !isTag(f[0], 2) || !isTag(f[1], 16)) {
            if (encryptedPkcs8(file.bytes.data(), file.bytes.size()))
                throw pki::PkiError("encryptedKey");
            const char* what = shapeWords(shapeOf(file.bytes.data(), file.bytes.size()));
            if (*what) throw pki::PkiError("otherItem", {{"what", what}});
            throw pki::PkiError("notPkcs12");
        }
        if (isPkcs8(file.bytes))
            throw pki::PkiError("otherItem", {{"what", shapeWords(ItemShape::privateKey)}});
        const uint64_t version = countOf(f[0]);
        if (version != 3) throw pki::PkiError("version", {{"version", std::to_string(version)}});
        const Content c = contentOf(f[1]);
        if (c.type == kSignedData) throw pki::PkiError("signedFile");
        if (c.type != kData || !c.value || !isTag(*c.value, 4)) broken();
        safes_ = Secret(bytesOf(*c.value));
        if (f.size() > 2) {
            mac_ = macOf(f[2]);
            forms_ = mac_->pbmac1 ? formsOf(mac_->kdf, password_) : pkcs12Forms(password_);
            count(mac_->kdf, macWork(*mac_, {})->total() * forms_.size());
        }
        Secret safes(pki::toDer(safes_.bytes.data(), safes_.bytes.size()));
        for (const pki::Tlv& t : fieldsOf(safes.bytes)) {
            const Content part = contentOf(t);
            if (part.type == kEnvelopedData) throw pki::PkiError("envelopedPart");
            if (!part.value) broken();
            if (part.type == kData) {
                parts_.emplace_back();
                read(inside(*part.value), parts_.size() - 1);
            } else if (part.type == kEncryptedData) {
                // {version, {the type, the encryption, [0] the data}}, the data in one piece or,
                // from BER, in several
                const std::vector<pki::Tlv> e = sequence(sequence(*part.value, 2)[1], 3);
                Scheme s = schemeOf(e[1]);
                if (e[2].cls != pki::kContext || e[2].tag != 0) broken();
                std::vector<uint8_t> data;
                if (e[2].constructed) {
                    for (const pki::Tlv& piece : elements(e[2], 0)) {
                        if (!isTag(piece, 4)) broken();
                        data.insert(data.end(), piece.content, piece.content + piece.length);
                    }
                } else {
                    data = bytesOf(e[2]);
                }
                parts_.push_back({s, 0});
                partOfJob_.push_back(parts_.size() - 1);
                add(std::move(s), std::move(data), std::nullopt);
            } else {
                broken();
            }
        }
    }

    // A file's work in all has a limit too: many parts can each ask for the most
    void count(const Scheme& s, uint64_t cost) {
        total_ += cost;
        iterations_ += s.kdf == Kdf::scrypt ? s.n * s.r * s.p : s.iterations;
        if (iterations_ > kMostInAll)
            throw pki::PkiError("iterationsInAll", {{"count", std::to_string(iterations_)},
                                                    {"limit", std::to_string(kMostInAll)}});
    }

    void add(Scheme s, std::vector<uint8_t> data, std::optional<size_t> key) {
        if (!wholeBlocks(s, data.size()))
            throw pki::PkiError("cutData", {{"length", std::to_string(data.size())},
                                            {"block", std::to_string(s.block())}});
        count(s, costOf(s) * formsFor(s).size());
        jobs_.push_back({std::move(s), std::move(data), key});
    }

    // The password for a scheme; once the check fits one of PKCS #12's forms, that one alone
    std::vector<Secret> formsFor(const Scheme& s) const {
        std::vector<Secret> forms = formsOf(s, password_);
        if (s.kdf == Kdf::pkcs12 && fits_ && mac_ && !mac_->pbmac1) {
            std::swap(forms[0], forms[form_]);
            forms.resize(1);
        }
        return forms;
    }

    // A SafeContents' bags (RFC 7292 section 4.2)
    void read(const Secret& der, size_t part, int depth = 0) {
        if (depth > 8) broken();
        for (const pki::Tlv& t : fieldsOf(der.bytes)) {
            const std::vector<pki::Tlv> bag = sequence(t, 2);
            const std::string id = oidText(bag[0]);
            const pki::Tlv value = explicit0(bag[1]);
            const Named named = bag.size() > 2 ? attributes(bag[2]) : Named{};
            ++parts_[part].bags;
            if (id == "1.2.840.113549.1.12.10.1.1") {
                Secret key = wholeOf(value);
                if (!isPkcs8(key.bytes)) broken();
                keys_.push_back({named, std::nullopt, std::move(key), true});
            } else if (id == "1.2.840.113549.1.12.10.1.2") {
                const std::vector<pki::Tlv> e = sequence(value, 2);
                if (!isTag(e[1], 4)) broken();
                Scheme s = schemeOf(e[0]);
                keys_.push_back({named, s, Secret(), false});
                add(std::move(s), bytesOf(e[1]), keys_.size() - 1);
            } else if (id == "1.2.840.113549.1.12.10.1.3" || id == "1.2.840.113549.1.12.10.1.4") {
                const std::vector<pki::Tlv> c = sequence(value, 2);
                const std::string type = oidText(c[0]);
                const pki::Tlv bytes = explicit0(c[1]);
                if (type == "1.2.840.113549.1.9.22.1") {
                    if (!isTag(bytes, 4)) broken();
                    certificates_.push_back({named, bytesOf(bytes)});
                } else if (type == "1.2.840.113549.1.9.23.1") {
                    others_.push_back({named, "CRL"});
                } else {
                    others_.push_back(
                        {named, algorithmWords(oidOfContent(c[0].content, c[0].length))});
                }
            } else if (id == "1.2.840.113549.1.12.10.1.5") {
                others_.push_back({named, "secret"});
            } else if (id == "1.2.840.113549.1.12.10.1.6") {
                --parts_[part].bags;
                read(wholeOf(value), part, depth + 1);
            } else {
                others_.push_back({named, id});
            }
        }
    }

    static Named attributes(const pki::Tlv& t) {
        Named n;
        if (!isTag(t, 17)) broken();
        for (const pki::Tlv& a : elements(t, 0)) {
            const std::vector<pki::Tlv> f = sequence(a, 2);
            const std::string id = oidText(f[0]);
            if (!isTag(f[1], 17)) broken();
            const std::vector<pki::Tlv> values = elements(f[1], 0);
            if (values.empty()) continue;
            const pki::Tlv& v = values[0];
            if (id == "1.2.840.113549.1.9.20")
                n.name = pki::stringText(v.tag, v.content, v.length);
            else if (id == "1.2.840.113549.1.9.21")
                n.keyId = pki::hex(v.content, v.length);
        }
        return n;
    }

    uint64_t doing() const { return macWork_ ? macWork_->done() : opening_ ? opening_->done() : 0; }

    // The check, then each job; true once there is nothing left to open
    bool advance(OpContext& ctx, uint64_t& budget) {
        while (mac_ && !fits_ && form_ < forms_.size()) {
            if (!macWork_) macWork_ = macWork(*mac_, forms_[form_].bytes);
            if (!macWork_->run(budget)) return false;
            std::vector<uint8_t> got(mac_->digest.size());
            hash::Hmac(mac_->hash, macWork_->bytes.bytes.data(), macWork_->bytes.bytes.size())
                .mac(safes_.bytes.data(), safes_.bytes.size(), got.data());
            done_ += macWork_->total();
            macWork_.reset();
            if (got == mac_->digest)
                fits_ = true;
            else
                ++form_;
        }
        while (job_ < jobs_.size()) {
            Job& j = jobs_[job_];
            if (!opening_)
                opening_.emplace(j.scheme, formsFor(j.scheme), j.data.data(), j.data.size(),
                                 j.key ? isPkcs8 : isSafeContents);
            if (!opening_->run(ctx, budget)) return false;
            done_ += opening_->total();
            std::optional<Secret> plain = std::move(opening_->plain);
            opening_.reset();
            const std::optional<size_t> key = j.key;
            const size_t part = key ? 0 : partOfJob_[opened_++];
            ++job_;
            if (!plain) {
                if (!fits_) wrongPassword();
                if (!key) throw InputError(spec::errors::partNotOpened);
                continue;
            }
            // It opens, and the check didn't fit: the file isn't as it was written
            if (mac_ && !fits_) throw InputError(spec::errors::damaged);
            fits_ = true;
            if (key) {
                keys_[*key].der = std::move(*plain);
                keys_[*key].opened = true;
            } else {
                read(Secret(pki::toDer(plain->bytes.data(), plain->bytes.size())), part);
            }
        }
        if (mac_ && !fits_) wrongPassword();
        return true;
    }

    [[noreturn]] void wrongPassword() const {
        if (password_.empty()) throw InputError(spec::errors::noPassword);
        throw InputError(spec::errors::wrongPassword);
    }

    void finish(OpContext& ctx) {
        const auto closed =
            std::find_if(keys_.begin(), keys_.end(), [](const Key& k) { return !k.opened; });
        if (closed != keys_.end()) {
            ctx.failOutput(spec::outputs::key,
                           InputError(spec::errors::keyNotOpened,
                                      {{"index", std::to_string(closed - keys_.begin())}}));
        } else if (keys_.empty()) {
            ctx.failOutput(spec::outputs::key, InputError(spec::errors::noKeys));
        }
        for (const Key& k : keys_) {
            if (closed != keys_.end()) break;
            write(ctx, spec::outputs::key, "PRIVATE KEY", k.der.bytes);
        }
        if (certificates_.empty())
            ctx.failOutput(spec::outputs::certificates, InputError(spec::errors::noCertificates));
        for (const Certificate& c : certificates_)
            write(ctx, spec::outputs::certificates, "CERTIFICATE", c.der);
        record::TreeRecord tree(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder b(tree);
        b.beginRoot(0, 0);
        b.beginArray("keys");
        for (const Key& k : keys_) {
            begin(b, k);
            if (k.opened) {
                b.beginObject("algorithm");
                oidMembers(b, *keyAlgorithm(k.der.bytes.data(), k.der.bytes.size(), true));
                b.end();
            }
            b.boolean("opened", k.opened);
            if (k.scheme) schemeMembers(b, "encryption", *k.scheme);
            b.end();
        }
        b.end();
        b.beginArray("certificates");
        for (const Certificate& c : certificates_) {
            ctx.checkCancel();
            begin(b, c);
            const unsigned char* q = c.der.data();
            const X509Ptr x(d2i_X509(nullptr, &q, static_cast<long>(c.der.size())));
            if (x) b.string("subject", nameText(X509_get_subject_name(x.get())));
            ERR_clear_error();
            b.end();
        }
        b.end();
        if (!others_.empty()) {
            b.beginArray("others");
            for (const Other& o : others_) {
                begin(b, o);
                b.string("type", o.type);
                b.end();
            }
            b.end();
        }
        if (mac_) {
            b.beginObject("mac");
            b.string("algorithm", "HMAC-" + hashTitle(mac_->hash));
            b.string("kdf", kdfName(mac_->kdf.kdf));
            if (mac_->pbmac1) b.string("hash", "HMAC-" + hashTitle(mac_->kdf.hash));
            b.number("iterations", mac_->kdf.iterations);
            b.string("salt", pki::hex(mac_->kdf.salt.data(), mac_->kdf.salt.size()));
            b.end();
        }
        b.beginArray("parts");
        for (const Part& p : parts_) {
            b.beginObject("");
            b.number("items", p.bags);
            if (p.scheme) schemeMembers(b, "encryption", *p.scheme);
            b.end();
        }
        b.end();
        b.end();
        tree.finish(ctx.out(spec::outputs::info), b.item());
    }

    static void begin(record::TreeBuilder& b, const Named& n) {
        b.beginObject("");
        if (n.name) b.string("name", *n.name);
        if (!n.keyId.empty()) b.string("localKeyId", n.keyId);
    }

    static void write(OpContext& ctx, size_t output, const char* label,
                      const std::vector<uint8_t>& der) {
        std::string pem = pki::encode(label, der.data(), der.size());
        ctx.out(output).write(reinterpret_cast<const uint8_t*>(pem.data()), pem.size());
        OPENSSL_cleanse(pem.data(), pem.size());
    }

    bool started_ = false;
    std::string password_;
    Secret safes_; // the bytes the check is over: the AuthenticatedSafe
    std::optional<Mac> mac_;
    std::vector<Secret> forms_; // the password's, for the check
    size_t form_ = 0;           // the form tried, then the one that fits
    bool fits_ = false;         // the password is known to be right
    std::unique_ptr<KeyWork> macWork_;
    std::vector<Job> jobs_;
    size_t job_ = 0;
    std::optional<Opening> opening_;
    std::vector<size_t> partOfJob_; // parts_'s, for each encrypted part in turn
    size_t opened_ = 0;
    std::vector<Part> parts_;
    std::vector<Key> keys_;
    std::vector<Certificate> certificates_;
    std::vector<Other> others_;
    uint64_t done_ = 0, total_ = 0, iterations_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pki_pkcs12_open, Pkcs12Open)
