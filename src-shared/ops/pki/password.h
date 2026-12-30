// Keys and files under a password (ENGINE.md, "Keys with a password"): the encryption an
// AlgorithmIdentifier or a PEM's DEK-Info names, its key made in steps, and the bytes decrypted.
// Shared by Open key and Open PKCS #12.
//
// - What a file asks for (iterations, scrypt's memory) has a limit, checked before anything runs.
// - None of these formats says that a password is wrong. Padding that isn't PKCS #7's, or bytes
// that
//   aren't the structure they should be, come from a wrong password or from damage alike.
#pragma once

#include "pki.h"

#include "cipher/des_keys.h"
#include "cipher/evp.h"
#include "cipher/rc2.h"
#include "engine/memory_budget.h"
#include "hash/digest.h"
#include "hash/scrypt.h"
#include "text/unicode.h"

#include <algorithm>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bineye::bitsmixer::pkiop {

// The most iterations one key may take: about 10 seconds of SHA-256 in the web engine
inline constexpr uint64_t kMostIterations = 10'000'000;
// The most bytes scrypt may mix (128 × N × r × p): about 5 seconds
inline constexpr uint64_t kMostScryptBytes = uint64_t{2} << 30;

enum class Kdf {
    pbkdf2,
    scrypt,
    pbkdf1, // PKCS #5 v1.5's, for PBES1
    pkcs12, // PKCS #12's own (RFC 7292 appendix B), over the password in UTF-16
    pem,    // OpenSSL's EVP_BytesToKey with MD5, one pass: a PEM's DEK-Info
};

enum class BlockCipher { aes, des, des3, rc2 };

// One password-based encryption, as its file says it
struct Scheme {
    std::string name;             // PBES2, or the scheme's own name
    Kdf kdf = Kdf::pbkdf2;        //
    const char* hash = "SHA1";    // hash::mdOf's name; HMAC's for PBKDF2
    std::vector<uint8_t> salt;    //
    uint64_t iterations = 1;      //
    uint64_t n = 0, r = 0, p = 0; // scrypt's
    BlockCipher cipher = BlockCipher::aes;
    size_t keyBytes = 0;     // all of RC2's bits are effective ones
    std::vector<uint8_t> iv; // empty when the KDF gives it

    size_t block() const { return cipher == BlockCipher::aes ? 16 : 8; }
    std::string cipherName() const {
        if (cipher == BlockCipher::aes) return "AES-" + std::to_string(keyBytes * 8) + "-CBC";
        if (cipher == BlockCipher::rc2) return "RC2-" + std::to_string(keyBytes * 8) + "-CBC";
        return cipher == BlockCipher::des ? "DES-CBC" : "3DES-CBC";
    }
};

inline std::string kdfName(Kdf k) {
    switch (k) {
    case Kdf::pbkdf2:
        return "PBKDF2";
    case Kdf::scrypt:
        return "scrypt";
    case Kdf::pbkdf1:
        return "PBKDF1";
    case Kdf::pkcs12:
        return "PKCS #12 KDF";
    default:
        return "EVP_BytesToKey";
    }
}

// A digest's name as people write it, from hash::mdOf's
inline std::string hashTitle(std::string_view md) {
    for (int i = 0; i < hash::kDigests; ++i)
        if (md == hash::mdOf(i)) return hash::mdTitle(i);
    return std::string(md);
}

// ---- a key's outline ----------------------------------------------------------------------------

// The elements of the SEQUENCE that is all of the bytes; empty when they aren't one
inline std::vector<pki::Tlv> fieldsOf(const std::vector<uint8_t>& der) {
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

inline bool isTag(const pki::Tlv& t, uint64_t tag) {
    return t.cls == pki::kUniversal && t.tag == tag;
}

// PKCS #8's PrivateKeyInfo (RFC 5208 section 5): {version, algorithm, key, ...}
inline bool isPkcs8(const std::vector<uint8_t>& der) {
    const std::vector<pki::Tlv> f = fieldsOf(der);
    return f.size() >= 3 && isTag(f[0], 2) && isTag(f[1], 16) && isTag(f[2], 4) &&
           keyAlgorithm(der.data(), der.size(), true).has_value();
}

// ---- the scheme read ----------------------------------------------------------------------------

// The settings aren't the structure their scheme has
[[noreturn]] inline void badScheme(const std::string& scheme) {
    throw pki::PkiError("badScheme", {{"scheme", scheme}});
}
[[noreturn]] inline void unknownScheme(const Oid& o) {
    throw pki::PkiError("unknownScheme", {{"scheme", algorithmWords(o)}});
}

// {OID, parameters}: an AlgorithmIdentifier's
struct Algorithm {
    Oid oid;
    std::optional<pki::Tlv> parameters;
};
inline Algorithm algorithmOf(const pki::Tlv& t) {
    pki::Reader r(t.content, t.length);
    const pki::Tlv oid = r.expect(6, false);
    Algorithm a{oidOfContent(oid.content, oid.length), std::nullopt};
    pki::Tlv p;
    if (r.next(p)) a.parameters = p;
    return a;
}

// An INTEGER that is no key's: 0 to 2^64 - 1, a larger one as the largest
inline uint64_t countOf(const pki::Tlv& t) {
    if (t.length == 0 || (t.content[0] & 0x80)) throw pki::PkiError("badStructure");
    uint64_t v = 0;
    for (size_t i = 0; i < t.length; ++i) {
        if (v >> 56) return UINT64_MAX;
        v = v << 8 | t.content[i];
    }
    return v;
}

inline std::vector<uint8_t> bytesOf(const pki::Tlv& t) {
    return {t.content, t.content + t.length};
}

inline uint64_t iterationsOf(const pki::Tlv& t) {
    const uint64_t n = countOf(t);
    if (n == 0) throw pki::PkiError("badStructure");
    if (n > kMostIterations)
        throw pki::PkiError("iterations", {{"count", std::to_string(n)},
                                           {"limit", std::to_string(kMostIterations)}});
    return n;
}

// PBKDF2's hash by its HMAC's OID (RFC 8018 B.1.2, and NIST's for SHA-3); nullptr for another
inline const char* hmacHash(const std::string& oid) {
    static const std::pair<const char*, const char*> known[] = {
        {"1.2.840.113549.2.6", "MD5"},           {"1.2.840.113549.2.7", "SHA1"},
        {"1.2.840.113549.2.8", "SHA2-224"},      {"1.2.840.113549.2.9", "SHA2-256"},
        {"1.2.840.113549.2.10", "SHA2-384"},     {"1.2.840.113549.2.11", "SHA2-512"},
        {"1.2.840.113549.2.12", "SHA2-512/224"}, {"1.2.840.113549.2.13", "SHA2-512/256"},
        {"2.16.840.1.101.3.4.2.13", "SHA3-224"}, {"2.16.840.1.101.3.4.2.14", "SHA3-256"},
        {"2.16.840.1.101.3.4.2.15", "SHA3-384"}, {"2.16.840.1.101.3.4.2.16", "SHA3-512"},
    };
    for (const auto& [id, md] : known)
        if (oid == id) return md;
    return nullptr;
}

// PBKDF2-params (RFC 8018 A.2) into the scheme; the key's length when they say it
inline std::optional<uint64_t> readPbkdf2(const pki::Tlv& parameters, Scheme& s) {
    pki::Reader r(parameters.content, parameters.length);
    pki::Tlv t = r.expect(4, false);
    s.kdf = Kdf::pbkdf2;
    s.salt = bytesOf(t);
    s.iterations = iterationsOf(r.expect(2, false));
    s.hash = "SHA1";
    std::optional<uint64_t> length;
    if (!r.next(t)) return length;
    if (t.cls == pki::kUniversal && t.tag == 2) {
        length = countOf(t);
        if (!r.next(t)) return length;
    }
    const Algorithm prf = algorithmOf(t);
    s.hash = hmacHash(prf.oid.dotted);
    if (!s.hash) unknownScheme(prf.oid);
    return length;
}

// An AlgorithmIdentifier's encryption. Throws PkiError: unknownScheme {scheme}, badScheme {scheme},
// iterations {count, limit}, scryptNumbers {n, r, p}, scryptWork {needed, limit}
inline Scheme schemeOf(const pki::Tlv& identifier) {
    Scheme s;
    s.name = "an encryption";
    try {
        const Algorithm a = algorithmOf(identifier);
        const std::string& id = a.oid.dotted;
        s.name = a.oid.name.empty() ? id : a.oid.name;
        // PBES1 (RFC 8018 6.1) and PKCS #12's own (RFC 7292 appendix C): {salt, iterations}
        struct Old {
            const char* id;
            Kdf kdf;
            const char* hash;
            BlockCipher cipher;
            size_t keyBytes;
        };
        static const Old old[] = {
            {"1.2.840.113549.1.5.3", Kdf::pbkdf1, "MD5", BlockCipher::des, 8},
            {"1.2.840.113549.1.5.10", Kdf::pbkdf1, "SHA1", BlockCipher::des, 8},
            {"1.2.840.113549.1.12.1.3", Kdf::pkcs12, "SHA1", BlockCipher::des3, 24},
            {"1.2.840.113549.1.12.1.4", Kdf::pkcs12, "SHA1", BlockCipher::des3, 16},
            {"1.2.840.113549.1.12.1.5", Kdf::pkcs12, "SHA1", BlockCipher::rc2, 16},
            {"1.2.840.113549.1.12.1.6", Kdf::pkcs12, "SHA1", BlockCipher::rc2, 5},
        };
        for (const Old& o : old) {
            if (id != o.id) continue;
            if (!a.parameters) badScheme(s.name);
            pki::Reader r(a.parameters->content, a.parameters->length);
            s.kdf = o.kdf;
            s.hash = o.hash;
            s.salt = bytesOf(r.expect(4, false));
            s.iterations = iterationsOf(r.expect(2, false));
            s.cipher = o.cipher;
            s.keyBytes = o.keyBytes;
            return s;
        }
        if (id != "1.2.840.113549.1.5.13") unknownScheme(a.oid);
        // PBES2 (RFC 8018 6.2): {the KDF, the cipher}, each an AlgorithmIdentifier
        if (!a.parameters) badScheme(s.name);
        pki::Reader r(a.parameters->content, a.parameters->length);
        const Algorithm kdf = algorithmOf(r.expect(16, true));
        const Algorithm cipher = algorithmOf(r.expect(16, true));
        const std::string& c = cipher.oid.dotted;
        if (c == "2.16.840.1.101.3.4.1.2")
            s.keyBytes = 16;
        else if (c == "2.16.840.1.101.3.4.1.22")
            s.keyBytes = 24;
        else if (c == "2.16.840.1.101.3.4.1.42")
            s.keyBytes = 32;
        else if (c == "1.2.840.113549.3.7") {
            s.cipher = BlockCipher::des3;
            s.keyBytes = 24;
        } else {
            unknownScheme(cipher.oid);
        }
        if (!cipher.parameters || !kdf.parameters || cipher.parameters->tag != 4 ||
            cipher.parameters->length != s.block())
            badScheme(s.name);
        s.iv = bytesOf(*cipher.parameters);
        std::optional<uint64_t> length;
        if (kdf.oid.dotted == "1.2.840.113549.1.5.12") {
            length = readPbkdf2(*kdf.parameters, s);
        } else if (kdf.oid.dotted == "1.3.6.1.4.1.11591.4.11") {
            // scrypt-params (RFC 7914 section 7)
            pki::Reader k(kdf.parameters->content, kdf.parameters->length);
            s.kdf = Kdf::scrypt;
            s.salt = bytesOf(k.expect(4, false));
            s.n = countOf(k.expect(2, false));
            s.r = countOf(k.expect(2, false));
            s.p = countOf(k.expect(2, false));
            pki::Tlv t;
            if (k.next(t)) length = countOf(t);
            const uint64_t most = uint64_t{1} << 30;
            if (s.r == 0 || s.p == 0 || s.r >= most || s.p >= most ||
                hash::Scrypt::limitOf(s.n, s.r, s.p) != hash::ScryptLimit::none)
                throw pki::PkiError("scryptNumbers", {{"n", std::to_string(s.n)},
                                                      {"r", std::to_string(s.r)},
                                                      {"p", std::to_string(s.p)}});
            const uint64_t rp = 128 * s.r * s.p; // under 2^37
            if (s.n > kMostScryptBytes / rp)
                throw pki::PkiError("scryptWork", {{"n", std::to_string(s.n)},
                                                   {"r", std::to_string(s.r)},
                                                   {"p", std::to_string(s.p)}});
        } else {
            unknownScheme(kdf.oid);
        }
        if (length && *length != s.keyBytes) badScheme(s.name);
        return s;
    } catch (const pki::PkiError& e) {
        const std::string_view why = e.why;
        if (why == "unknownScheme" || why == "badScheme" || why == "iterations" ||
            why == "scryptNumbers" || why == "scryptWork")
            throw;
        badScheme(s.name);
    }
}

// The scheme as a member of the open object
inline void schemeMembers(record::TreeBuilder& b, std::string_view member, const Scheme& s) {
    b.beginObject(member);
    b.string("scheme", s.name);
    b.string("kdf", kdfName(s.kdf));
    if (s.kdf == Kdf::scrypt) {
        b.number("n", s.n);
        b.number("r", s.r);
        b.number("p", s.p);
    } else {
        b.string("hash", (s.kdf == Kdf::pbkdf2 ? "HMAC-" : "") + hashTitle(s.hash));
        b.number("iterations", s.iterations);
    }
    b.string("salt", pki::hex(s.salt.data(), s.salt.size()));
    b.string("cipher", s.cipherName());
    b.end();
}

// ---- the key, in steps --------------------------------------------------------------------------

// The bytes a key's work hashes in all, known before it runs: its iterations are the cost
inline uint64_t costOf(const Scheme& s) {
    auto blocks = [&s](size_t n) {
        const size_t u = hash::mdSize(s.hash);
        return (n + u - 1) / u;
    };
    const uint64_t each = s.iterations * hash::mdBlock(s.hash);
    switch (s.kdf) {
    case Kdf::pbkdf2:
        return blocks(s.keyBytes) * 2 * each;
    case Kdf::scrypt:
        return 256 * s.r * s.p * s.n;
    case Kdf::pkcs12:
        return (blocks(s.keyBytes) + blocks(s.block())) * each;
    case Kdf::pbkdf1:
        return each;
    default:
        return 1;
    }
}

// Key material made a step at a time. A budget is bytes hashed, as WholeOp::step's
class KeyWork {
public:
    virtual ~KeyWork() = default;
    // Runs until the bytes are ready (true) or the budget is used up
    virtual bool run(uint64_t& budget) = 0;
    virtual uint64_t done() const = 0;
    virtual uint64_t total() const = 0;
    Secret bytes;
};

class Pbkdf2Work : public KeyWork {
public:
    Pbkdf2Work(const char* md, const std::vector<uint8_t>& password, std::vector<uint8_t> salt,
               uint64_t iterations, size_t length)
        : cost_(2 * hash::mdBlock(md)), k_(md, password, std::move(salt), iterations, length) {}
    bool run(uint64_t& budget) override {
        const uint64_t now = std::max<uint64_t>(1, budget / cost_);
        const uint64_t before = k_.done();
        const bool ready = k_.run(now);
        budget -= std::min(budget, (k_.done() - before) * cost_);
        if (ready) bytes = Secret(k_.key());
        return ready;
    }
    uint64_t done() const override { return k_.done() * cost_; }
    uint64_t total() const override { return k_.total() * cost_; }

private:
    uint64_t cost_;
    hash::Pbkdf2 k_;
};

class ScryptWork : public KeyWork {
public:
    ScryptWork(const Scheme& s, const std::vector<uint8_t>& password)
        : cost_(128 * s.r),
          k_(password, s.salt, s.n, static_cast<size_t>(s.r), static_cast<size_t>(s.p),
             s.keyBytes) {}
    bool run(uint64_t& budget) override {
        const uint64_t before = k_.done();
        const bool ready = k_.run(std::max<uint64_t>(1, budget / cost_));
        budget -= std::min(budget, (k_.done() - before) * cost_);
        if (ready) bytes = Secret(k_.key());
        return ready;
    }
    uint64_t done() const override { return k_.done() * cost_; }
    uint64_t total() const override { return k_.total() * cost_; }

private:
    uint64_t cost_;
    hash::Scrypt k_;
};

// The hash of the hash, `iterations` times over a first message: PBKDF1 (RFC 8018 section 5.1),
// and the inner loop of PKCS #12's KDF
class HashChain {
public:
    HashChain(const char* md, const std::vector<uint8_t>& first, uint64_t iterations)
        : own_(hash::ownHash(md)), iterations_(iterations), cost_(hash::mdBlock(md)) {
        if (own_ == hash::OwnHash::none) md_.emplace(md);
        h_.emplace(md_ ? &*md_ : nullptr, own_);
        value.bytes.resize(hash::mdSize(md));
        h_->update(first.data(), first.size());
        h_->final(value.bytes.data());
        done_ = 1;
    }
    bool run(uint64_t& budget) {
        uint64_t now = std::min(iterations_ - done_, std::max<uint64_t>(1, budget / cost_));
        budget -= std::min(budget, now * cost_);
        for (; now; --now, ++done_) {
            h_->init();
            h_->update(value.bytes.data(), value.bytes.size());
            h_->final(value.bytes.data());
        }
        return done_ == iterations_;
    }
    uint64_t done() const { return done_ * cost_; }
    Secret value;

private:
    hash::OwnHash own_;
    std::optional<hash::Md> md_;
    std::optional<hash::HashCtx> h_;
    uint64_t iterations_, cost_, done_ = 0;
};

class Pbkdf1Work : public KeyWork {
public:
    Pbkdf1Work(const Scheme& s, const std::vector<uint8_t>& password)
        : total_(s.iterations * hash::mdBlock(s.hash)) {
        Secret first(password);
        first.bytes.insert(first.bytes.end(), s.salt.begin(), s.salt.end());
        chain_.emplace(s.hash, first.bytes, s.iterations);
    }
    bool run(uint64_t& budget) override {
        if (!chain_->run(budget)) return false;
        bytes = Secret(chain_->value.bytes);
        return true;
    }
    uint64_t done() const override { return chain_->done(); }
    uint64_t total() const override { return total_; }

private:
    uint64_t total_;
    std::optional<HashChain> chain_;
};

// PKCS #12's KDF (RFC 7292 appendix B.2): a key, an IV and a MAC's key each from its own run, told
// apart by an ID (1, 2 and 3). `password` is already UTF-16BE with its two zero bytes, or empty
class Pkcs12Work : public KeyWork {
public:
    struct Part {
        uint8_t id;
        size_t length;
    };
    Pkcs12Work(const char* md, const std::vector<uint8_t>& password,
               const std::vector<uint8_t>& salt, uint64_t iterations, std::vector<Part> parts)
        : md_(md),
          iterations_(iterations),
          parts_(std::move(parts)),
          v_(hash::mdBlock(md)),
          u_(hash::mdSize(md)) {
        size_t length = 0;
        for (const Part& p : parts_) {
            total_ += (p.length + u_ - 1) / u_ * iterations_ * v_;
            length += p.length;
        }
        // I = S || P, each repeated to whole blocks
        auto repeat = [this](const std::vector<uint8_t>& b) {
            for (size_t i = 0; i < (b.size() + v_ - 1) / v_ * v_; ++i)
                start_.bytes.push_back(b[i % b.size()]);
        };
        start_.bytes.reserve(salt.size() + password.size() + 2 * v_);
        repeat(salt);
        repeat(password);
        out_.bytes.reserve(length + u_);
        begin();
    }
    bool run(uint64_t& budget) override {
        while (part_ < parts_.size()) {
            if (!chain_) {
                Secret first(std::vector<uint8_t>(v_, parts_[part_].id));
                first.bytes.insert(first.bytes.end(), i_.bytes.begin(), i_.bytes.end());
                chain_.emplace(md_, first.bytes, iterations_);
            }
            if (!chain_->run(budget)) return false;
            const std::vector<uint8_t>& a = chain_->value.bytes;
            const size_t take = std::min(u_, end_ - out_.bytes.size());
            out_.bytes.insert(out_.bytes.end(), a.begin(),
                              a.begin() + static_cast<std::ptrdiff_t>(take));
            done_ += iterations_ * v_;
            if (out_.bytes.size() == end_) {
                ++part_;
                begin();
            } else {
                // Each block of I plus B plus 1, B being A repeated to a block
                for (size_t at = 0; at < i_.bytes.size(); at += v_) {
                    unsigned carry = 1;
                    for (size_t k = v_; k-- > 0;) {
                        carry += unsigned{i_.bytes[at + k]} + a[k % u_];
                        i_.bytes[at + k] = static_cast<uint8_t>(carry);
                        carry >>= 8;
                    }
                }
            }
            chain_.reset();
        }
        bytes = Secret(out_.bytes);
        return true;
    }
    uint64_t done() const override { return done_ + (chain_ ? chain_->done() : 0); }
    uint64_t total() const override { return total_; }

private:
    void begin() {
        if (part_ == parts_.size()) return;
        end_ += parts_[part_].length;
        i_ = Secret(start_.bytes);
    }

    const char* md_;
    uint64_t iterations_;
    std::vector<Part> parts_;
    size_t v_, u_, part_ = 0, end_ = 0;
    Secret start_, i_, out_;
    std::optional<HashChain> chain_;
    uint64_t done_ = 0, total_ = 0;
};

// OpenSSL's EVP_BytesToKey with MD5 and one pass: D_i = MD5(D_(i-1) || password || salt)
class PemKeyWork : public KeyWork {
public:
    PemKeyWork(const Scheme& s, const std::vector<uint8_t>& password) {
        std::vector<uint8_t> key;
        key.reserve(s.keyBytes + 16);
        Secret last;
        while (key.size() < s.keyBytes) {
            hash::Digest h("MD5");
            h.update(last.bytes.data(), last.bytes.size());
            h.update(password.data(), password.size());
            h.update(s.salt.data(), s.salt.size());
            last = Secret(h.final());
            key.insert(key.end(), last.bytes.begin(), last.bytes.end());
        }
        bytes = Secret(std::move(key));
    }
    bool run(uint64_t&) override { return true; }
    uint64_t done() const override { return 1; }
    uint64_t total() const override { return 1; }
};

// The work that makes a scheme's key (and its IV after it, when the scheme has none of its own).
// scrypt's memory is held to the run's budget: `memory`, as scrypt's own op refuses it
inline std::unique_ptr<KeyWork> keyWork(OpContext& ctx, const Scheme& s,
                                        const std::vector<uint8_t>& password) {
    switch (s.kdf) {
    case Kdf::pbkdf2:
        return std::make_unique<Pbkdf2Work>(s.hash, password, s.salt, s.iterations, s.keyBytes);
    case Kdf::pbkdf1:
        return std::make_unique<Pbkdf1Work>(s, password);
    case Kdf::pkcs12:
        return std::make_unique<Pkcs12Work>(
            s.hash, password, s.salt, s.iterations,
            std::vector<Pkcs12Work::Part>{{1, s.keyBytes}, {2, s.block()}});
    case Kdf::scrypt: {
        const uint64_t budget = memoryBudget(ctx);
        const uint64_t needed = 128 * s.r * s.n;
        auto refuse = [&] {
            throw LimitError(ErrorId{"memory", false},
                             {{"needed", byteCount(needed)}, {"budget", byteCount(budget)}});
        };
        if (needed > budget) refuse();
        try {
            return std::make_unique<ScryptWork>(s, password);
        } catch (const std::bad_alloc&) {
            refuse();
        }
        [[fallthrough]];
    }
    default:
        return std::make_unique<PemKeyWork>(s, password);
    }
}

// ---- the bytes
// ------------------------------------------------------------------------------------

// Whether data can be the scheme's: whole blocks, one at least (PKCS #7 always pads)
inline bool wholeBlocks(const Scheme& s, size_t n) {
    return n > 0 && n % s.block() == 0;
}

// The data decrypted with the key a scheme's work made, its padding taken off; nullopt when the
// padding isn't PKCS #7's
inline std::optional<Secret> decrypted(const Scheme& s, const Secret& key, const uint8_t* data,
                                       size_t n) {
    const uint8_t* iv = s.iv.empty() ? key.bytes.data() + s.keyBytes : s.iv.data();
    Secret plain{std::vector<uint8_t>(n)};
    if (s.cipher == BlockCipher::rc2) {
        cipher::Rc2Cbc(key.bytes.data(), s.keyBytes, s.keyBytes * 8, iv)
            .decrypt(plain.bytes.data(), data, n);
    } else {
        cipher::Cipher c;
        if (s.cipher == BlockCipher::aes) {
            c.init(cipher::aesName("CBC", s.keyBytes), false, key.bytes.data(), iv);
        } else {
            Secret ede{std::vector<uint8_t>(24)};
            cipher::desEde3Key(key.bytes.data(), s.keyBytes, ede.bytes.data());
            c.init("DES-EDE3-CBC", false, ede.bytes.data(), iv);
        }
        c.update(plain.bytes.data(), data, n);
    }
    const size_t pad = plain.bytes.back();
    if (pad == 0 || pad > s.block()) return std::nullopt;
    for (size_t i = n - pad; i < n; ++i)
        if (plain.bytes[i] != pad) return std::nullopt;
    plain.bytes.resize(n - pad);
    return plain;
}

// A password's UTF-8 text as PKCS #12 hashes it (RFC 7292 appendix B.1): UTF-16BE and two zero
// bytes. Older OpenSSL widened each byte of the text instead, so a text past ASCII has that form
// too; an empty password is either the two zero bytes or, as Windows wrote it, nothing
inline std::vector<Secret> pkcs12Forms(const std::string& text) {
    std::vector<Secret> forms;
    Secret utf16, widened;
    utf16.bytes.reserve(2 * text.size() + 2);
    widened.bytes.reserve(2 * text.size() + 2);
    auto put = [](Secret& s, uint32_t unit) {
        s.bytes.push_back(static_cast<uint8_t>(unit >> 8));
        s.bytes.push_back(static_cast<uint8_t>(unit));
    };
    for (uint32_t c : unicode::codePoints(text)) {
        if (c >= 0x10000) {
            put(utf16, 0xD800 + ((c - 0x10000) >> 10));
            put(utf16, 0xDC00 + ((c - 0x10000) & 0x3FF));
        } else {
            put(utf16, c);
        }
    }
    for (char c : text) put(widened, static_cast<uint8_t>(c));
    put(utf16, 0);
    put(widened, 0);
    const bool same = utf16.bytes == widened.bytes;
    forms.push_back(std::move(utf16));
    if (!same) forms.push_back(std::move(widened));
    if (text.empty()) forms.emplace_back();
    return forms;
}

// The bytes a scheme makes its key from, for a password's text: what it says in UTF-8, or
// PKCS #12's forms of it
inline std::vector<Secret> formsOf(const Scheme& s, const std::string& text) {
    if (s.kdf == Kdf::pkcs12) return pkcs12Forms(text);
    std::vector<Secret> forms;
    forms.emplace_back(std::vector<uint8_t>(text.begin(), text.end()));
    return forms;
}

// Encrypted bytes being opened in steps: with each form of the password until one gives what
// `accept` takes. `data` stays the caller's
class Opening {
public:
    using Accept = bool (*)(const std::vector<uint8_t>&);
    Opening(const Scheme& s, std::vector<Secret> forms, const uint8_t* data, size_t n,
            Accept accept)
        : s_(s), forms_(std::move(forms)), data_(data), n_(n), accept_(accept) {}

    // Runs until it's over (true: `plain` has the bytes, or no form opened them) or the budget is
    // used up
    bool run(OpContext& ctx, uint64_t& budget) {
        while (!plain && form_ < forms_.size()) {
            if (!work_) work_ = keyWork(ctx, s_, forms_[form_].bytes);
            if (!work_->run(budget)) return false;
            plain = decrypted(s_, work_->bytes, data_, n_);
            if (plain && !accept_(plain->bytes)) plain.reset();
            work_.reset();
            ++form_;
        }
        return true;
    }
    uint64_t done() const { return form_ * costOf(s_) + (work_ ? work_->done() : 0); }
    uint64_t total() const { return forms_.size() * costOf(s_); }

    std::optional<Secret> plain;

private:
    Scheme s_;
    std::vector<Secret> forms_;
    const uint8_t* data_;
    size_t n_;
    Accept accept_;
    size_t form_ = 0;
    std::unique_ptr<KeyWork> work_;
};

// One step of about `bytes` of hashing: `run(budget)` in pieces, a cancel seen between them. True
// once run() is
template <typename Run, typename Progress>
bool inPieces(OpContext& ctx, uint64_t bytes, Run run, Progress progress) {
    static constexpr uint64_t kPiece = uint64_t{1} << 20;
    while (bytes) {
        uint64_t piece = std::min(bytes, kPiece);
        bytes -= piece;
        const bool over = run(piece);
        progress();
        if (over) return true;
        ctx.checkCancel();
    }
    return false;
}

} // namespace bineye::bitsmixer::pkiop
