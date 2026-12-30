// Open key (ENGINE.md, "Keys with a password"): an encrypted private key, PKCS #8's or the older
// PEM form with its DEK-Info header, decrypted with its password. The plain key goes out as it was
// inside: nothing of it is read or written again but its structure's outline, which says whether
// the password was the right one.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../password.h"

#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pki_key_open;
using namespace pkiop;

// The elements of the SEQUENCE that is all of the bytes; empty when they aren't one
std::vector<pki::Tlv> fieldsOf(const std::vector<uint8_t>& der) {
    std::vector<pki::Tlv> fields;
    try {
        pki::Reader top(der.data(), der.size());
        const pki::Tlv outer = top.expect(16, true);
        if (!top.atEnd()) return {};
        pki::Reader in(outer.content, outer.length);
        pki::Tlv t;
        while (in.next(t)) fields.push_back(t);
    } catch (const pki::PkiError&) {
        return {};
    }
    return fields;
}

bool isTag(const pki::Tlv& t, uint64_t tag) {
    return t.cls == pki::kUniversal && t.tag == tag;
}

// PKCS #8's PrivateKeyInfo (RFC 5208 section 5): {version, algorithm, key, ...}
bool isPkcs8(const std::vector<uint8_t>& der) {
    const std::vector<pki::Tlv> f = fieldsOf(der);
    return f.size() >= 3 && isTag(f[0], 2) && isTag(f[1], 16) && isTag(f[2], 4) &&
           keyAlgorithm(der.data(), der.size(), true).has_value();
}

// The older forms' bytes: a SEQUENCE that starts with its version, 0 or 1, and goes on
bool isTraditional(const std::vector<uint8_t>& der) {
    const std::vector<pki::Tlv> f = fieldsOf(der);
    return f.size() >= 2 && isTag(f[0], 2) && f[0].length == 1 && f[0].content[0] <= 1;
}

// A PFX (RFC 7292 section 4), in BER too: a SEQUENCE that starts with version 3 and another one
bool isPkcs12(const std::vector<uint8_t>& in) {
    try {
        const pki::Header h = pki::readHeader(in.data(), 0, in.size(), false);
        const std::string_view rest(reinterpret_cast<const char*>(in.data()) + h.headerLength,
                                    in.size() - h.headerLength);
        return h.tag == 16 && h.constructed && rest.substr(0, 4) == "\x02\x01\x03\x30";
    } catch (const pki::PkiError&) {
        return false;
    }
}

const char* formName(const std::string& label) {
    if (label == "PRIVATE KEY") return "PKCS #8";
    if (label == "RSA PRIVATE KEY") return "PKCS #1";
    if (label == "EC PRIVATE KEY") return "SEC 1";
    return "OpenSSL's DSA form";
}

std::optional<Oid> traditionalAlgorithm(const std::string& label) {
    if (label == "RSA PRIVATE KEY") return Oid{"1.2.840.113549.1.1.1", "rsaEncryption"};
    if (label == "EC PRIVATE KEY") return Oid{"1.2.840.10045.2.1", "id-ecPublicKey"};
    if (label == "DSA PRIVATE KEY") return Oid{"1.2.840.10040.4.1", "dsaEncryption"};
    return std::nullopt;
}

// A PEM's encryption by its DEK-Info header (RFC 1421 section 4.6.1.3, with OpenSSL's names): the
// cipher and its IV in hex, whose first 8 bytes are the salt too. Throws badDekInfo, unknownScheme
Scheme dekInfo(std::string_view body) {
    const size_t at = body.find("DEK-Info:");
    if (at == std::string_view::npos) throw pki::PkiError("badDekInfo");
    std::string_view line = body.substr(at + 9);
    line = line.substr(0, line.find_first_of("\r\n"));
    std::string words;
    for (char c : line)
        if (c != ' ' && c != '\t') words.push_back(c);
    const size_t comma = words.find(',');
    const std::string name = words.substr(0, comma);
    Scheme s;
    s.name = "DEK-Info";
    s.kdf = Kdf::pem;
    s.hash = "MD5";
    if (name == cipher::aesName("CBC", 16)) {
        s.keyBytes = 16;
    } else if (name == cipher::aesName("CBC", 24)) {
        s.keyBytes = 24;
    } else if (name == cipher::aesName("CBC", 32)) {
        s.keyBytes = 32;
    } else if (name == "DES-EDE3-CBC") {
        s.cipher = BlockCipher::des3;
        s.keyBytes = 24;
    } else if (name == "DES-CBC") {
        s.cipher = BlockCipher::des;
        s.keyBytes = 8;
    } else {
        if (name.empty()) throw pki::PkiError("badDekInfo");
        unknownScheme(Oid{name, ""});
    }
    const std::string iv = comma == std::string::npos ? "" : words.substr(comma + 1);
    if (iv.size() != 2 * s.block()) throw pki::PkiError("badDekInfo");
    auto digit = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        throw pki::PkiError("badDekInfo");
    };
    for (size_t i = 0; i < iv.size(); i += 2)
        s.iv.push_back(static_cast<uint8_t>(digit(iv[i]) << 4 | digit(iv[i + 1])));
    s.salt.assign(s.iv.begin(), s.iv.begin() + 8);
    return s;
}

class KeyOpen : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }
    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!started_) {
            started_ = true;
            const Rope& in = ctx.input(spec::inputs::in).rope();
            if (in.size() == 0) throw InputError(spec::errors::empty);
            Secret all(std::vector<uint8_t>(static_cast<size_t>(in.size())));
            in.read(0, all.bytes.size(), all.bytes.data());
            password_ = spec::readParams(ctx.params).password;
            try {
                find(all.bytes);
            } catch (const pki::PkiError& e) {
                pki::refuse(e);
            }
            if (!scheme_) {
                finish(ctx, key_.bytes);
                return true;
            }
            opening_.emplace(*scheme_, formsOf(*scheme_, password_), key_.bytes.data() + from_,
                             length_, label_ == "PRIVATE KEY" ? isPkcs8 : isTraditional);
        }
        const bool over = inPieces(
            ctx, bytes, [&](uint64_t& budget) { return opening_->run(ctx, budget); },
            [&] { ctx.progress.set(opening_->done(), opening_->total()); });
        if (!over) return false;
        if (!opening_->plain) {
            if (password_.empty())
                throw InputError(spec::errors::noPassword, {{"scheme", schemeWords()}});
            throw InputError(spec::errors::wrongPassword);
        }
        finish(ctx, opening_->plain->bytes);
        return true;
    }

private:
    std::string schemeWords() const {
        return scheme_->name == "DEK-Info" ? scheme_->cipherName()
                                           : scheme_->name + ", " + scheme_->cipherName();
    }

    // The key in the input: key_, its label, and its encryption when it has one. PEM's first
    // private key, or DER that is one
    void find(const std::vector<uint8_t>& in) {
        const std::string_view text(reinterpret_cast<const char*>(in.data()), in.size());
        if (pki::holdsAnyPem(text) ||
            (in[0] != 0x30 && text.find("-----BEGIN ") != std::string_view::npos)) {
            std::string labels;
            for (pki::Block& b : pki::blocks(text)) {
                labels += (labels.empty() ? "" : ", ") + b.label;
                if (b.label == "OPENSSH PRIVATE KEY") throw pki::PkiError("openssh");
                const bool encryptedLabel = b.label == "ENCRYPTED PRIVATE KEY";
                if (!encryptedLabel && b.label != "PRIVATE KEY" && !traditionalAlgorithm(b.label))
                    continue;
                const bool header = b.encrypted && !encryptedLabel;
                b.encrypted = false;
                key_ = Secret(pki::decode(text, b));
                label_ = encryptedLabel ? "PRIVATE KEY" : b.label;
                if (header) {
                    scheme_ = dekInfo(text.substr(b.bodyOffset, b.bodyEnd - b.bodyOffset));
                    whole(0, key_.bytes.size());
                } else if (encryptedLabel) {
                    readEncrypted();
                } else if (label_ == "PRIVATE KEY" ? !isPkcs8(key_.bytes)
                                                   : !isTraditional(key_.bytes)) {
                    throw pki::PkiError("badKey", {{"label", b.label}});
                }
                return;
            }
            throw pki::PkiError("noKey", {{"labels", labels}});
        }
        if (isPkcs12(in)) throw pki::PkiError("isPkcs12");
        std::vector<Item> items = readItems(in);
        if (items.size() > 1)
            throw pki::PkiError("trailingBytes",
                                {{"offset", std::to_string(items.front().der.bytes.size())}});
        key_ = std::move(items.front().der);
        const std::vector<pki::Tlv> f = fieldsOf(key_.bytes);
        if (f.size() == 2 && isTag(f[0], 16) && isTag(f[1], 4)) {
            label_ = "PRIVATE KEY";
            readEncrypted();
            return;
        }
        const ItemShape shape = shapeOf(key_.bytes.data(), key_.bytes.size());
        if (isPkcs8(key_.bytes))
            label_ = "PRIVATE KEY";
        else if (shape == ItemShape::privateKey && isTraditional(key_.bytes))
            label_ = isTag(f[1], 4) ? "EC PRIVATE KEY" : "RSA PRIVATE KEY";
        else if (*shapeWords(shape))
            throw pki::PkiError("otherItem", {{"what", shapeWords(shape)}});
        else
            throw pki::PkiError("notKey");
    }

    // PKCS #8's EncryptedPrivateKeyInfo (RFC 5208 section 6): {the encryption, the data}
    void readEncrypted() {
        const std::vector<pki::Tlv> f = fieldsOf(key_.bytes);
        if (f.size() != 2 || !isTag(f[0], 16) || !isTag(f[1], 4))
            throw pki::PkiError("badKey", {{"label", "ENCRYPTED PRIVATE KEY"}});
        scheme_ = schemeOf(f[0]);
        whole(static_cast<size_t>(f[1].content - key_.bytes.data()), f[1].length);
    }

    void whole(size_t from, size_t length) {
        from_ = from;
        length_ = length;
        if (!wholeBlocks(*scheme_, length))
            throw pki::PkiError("cutData", {{"length", std::to_string(length)},
                                            {"block", std::to_string(scheme_->block())}});
    }

    void finish(OpContext& ctx, const std::vector<uint8_t>& key) {
        std::string pem = pki::encode(label_, key.data(), key.size());
        ctx.out(spec::outputs::pem).write(reinterpret_cast<const uint8_t*>(pem.data()), pem.size());
        OPENSSL_cleanse(pem.data(), pem.size());
        ctx.out(spec::outputs::der).write(key.data(), key.size());
        record::TreeRecord tree(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder b(tree);
        b.beginRoot(0, 0);
        b.string("form", formName(label_));
        const std::optional<Oid> algorithm = label_ == "PRIVATE KEY"
                                                 ? keyAlgorithm(key.data(), key.size(), true)
                                                 : traditionalAlgorithm(label_);
        b.beginObject("algorithm");
        oidMembers(b, *algorithm);
        b.end();
        b.boolean("encrypted", scheme_.has_value());
        if (scheme_) schemeMembers(b, "encryption", *scheme_);
        b.end();
        tree.finish(ctx.out(spec::outputs::info), b.item());
    }

    bool started_ = false;
    std::string password_, label_;
    Secret key_; // the plain key's DER, or the whole of the encrypted one's
    size_t from_ = 0, length_ = 0;
    std::optional<Scheme> scheme_;
    std::optional<Opening> opening_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pki_key_open, KeyOpen)
