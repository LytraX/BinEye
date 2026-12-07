// The JWT ops' shared pieces (ENGINE.md, "JWT"): a compact JWS (RFC 7515 7.1) split into its
// parts, base64url read and written (RFC 7515 2: the URL alphabet, no padding, nothing else),
// records made of the JSON parts by Parse JSON's indexer, the keys (PEM, a JWK, a JWK Set, a
// secret), the algorithms of RFC 7518 3 and RFC 8037 3.1 on OpenSSL's EVP, and the claims of
// RFC 7519 4.1 checked against a given time.
//
// - Nothing here reads a clock or draws a random value: the time to check against and RSA-PSS's
//   salt are parameters, ECDSA's nonces are RFC 6979's (OpenSSL's "nonce-type" 1), so the same
//   inputs give the same outputs.
// - Every OpenSSL call is checked; OpenSSL's error queue is cleared after a failure, and no
//   OpenSSL text reaches a message: the words are the ops' own.
// - A key never reaches an error or a reason: only its kind and size.
#pragma once

#include "engine/op.h"

#include "core/alphabet.h"
#include "core/floats.h"
#include "date/date.h"
#include "hash/digest.h"
#include "record/format.h"
#include "record/json_index.h"
#include "record/json_value.h"
#include "record/parse_error.h"
#include "record/record.h"

#include <openssl/bn.h>
#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/decoder.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/param_build.h>
#include <openssl/params.h>
#include <openssl/pem.h>
#include <openssl/x509.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <list>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::bitsmixer::jwt {

// The most bytes a key input is read to (a JWK Set of many keys fits easily)
inline constexpr size_t kMaxKey = size_t{1} << 20;
// A token's JSON parts are nested at most this deep
inline constexpr uint32_t kMaxDepth = 256;
// A time to check against, and a claim's time, is within this many seconds of 1970 (about
// 31,700 years): far past any token, and small enough for exact sums
inline constexpr int64_t kMaxSeconds = 1000000000000;

// ---- base64url ------------------------------------------------------------------------------

// RFC 7515 2's base64url: the URL alphabet, no padding, no white space, and the bits past the
// last whole byte zero (the one way to write the bytes). False for anything else: nothing is
// repaired or read as plain Base64
inline bool base64urlDecode(std::string_view s, std::vector<uint8_t>& out) {
    static const std::array<int8_t, 256> table = [] {
        std::array<int8_t, 256> t{};
        t.fill(-1);
        for (int i = 0; i < 64; ++i)
            t[static_cast<uint8_t>(alphabet::kBase64Url[i])] = static_cast<int8_t>(i);
        return t;
    }();
    out.clear();
    if (s.size() % 4 == 1) return false;
    out.reserve(s.size() / 4 * 3 + 2);
    uint32_t acc = 0;
    int bits = 0;
    for (char c : s) {
        int8_t v = table[static_cast<uint8_t>(c)];
        if (v < 0) return false;
        acc = (acc << 6) | static_cast<uint32_t>(v);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push_back(static_cast<uint8_t>(acc >> bits));
            acc &= (1u << bits) - 1;
        }
    }
    return acc == 0;
}

inline std::string base64url(const uint8_t* p, size_t n) {
    std::string out;
    out.reserve((n + 2) / 3 * 4);
    size_t i = 0;
    for (; i + 3 <= n; i += 3) {
        uint32_t v = (uint32_t{p[i]} << 16) | (uint32_t{p[i + 1]} << 8) | p[i + 2];
        out += alphabet::kBase64Url[v >> 18];
        out += alphabet::kBase64Url[(v >> 12) & 63];
        out += alphabet::kBase64Url[(v >> 6) & 63];
        out += alphabet::kBase64Url[v & 63];
    }
    if (n - i == 1) {
        uint32_t v = uint32_t{p[i]} << 16;
        out += alphabet::kBase64Url[v >> 18];
        out += alphabet::kBase64Url[(v >> 12) & 63];
    } else if (n - i == 2) {
        uint32_t v = (uint32_t{p[i]} << 16) | (uint32_t{p[i + 1]} << 8);
        out += alphabet::kBase64Url[v >> 18];
        out += alphabet::kBase64Url[(v >> 12) & 63];
        out += alphabet::kBase64Url[(v >> 6) & 63];
    }
    return out;
}
inline std::string base64url(std::string_view s) {
    return base64url(reinterpret_cast<const uint8_t*>(s.data()), s.size());
}
inline std::string base64url(const std::vector<uint8_t>& b) {
    return base64url(b.data(), b.size());
}

// ---- the token's parts ----------------------------------------------------------------------

// Why a token can't be read, as an op's error (its id and values) and in words (Verify's reason)
struct Refusal {
    const char* id = nullptr;
    std::vector<ErrorValue> values;
    std::string words;
};

struct Token {
    std::string text;         // the token, trimmed, without "Bearer "
    std::string signingInput; // header.payload, as written
    std::vector<uint8_t> header, payload, signature;
};

inline bool isSpace(char c) {
    return c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

// The token in a text: white space around it and a leading "Bearer " (any case, RFC 6750 2.1's
// scheme) are left out; inside, nothing is
inline std::string trimmedToken(std::string_view s) {
    while (!s.empty() && isSpace(s.front())) s.remove_prefix(1);
    while (!s.empty() && isSpace(s.back())) s.remove_suffix(1);
    static constexpr std::string_view kBearer = "bearer";
    if (s.size() > kBearer.size() && isSpace(s[kBearer.size()])) {
        bool same = true;
        for (size_t i = 0; i < kBearer.size(); ++i) {
            char c = s[i];
            if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
            if (c != kBearer[i]) same = false;
        }
        if (same) {
            s.remove_prefix(kBearer.size());
            while (!s.empty() && isSpace(s.front())) s.remove_prefix(1);
        }
    }
    return std::string(s);
}

// The three parts, each read from base64url. The header's JSON is checked by the caller (it makes
// the record); an empty optional with `why` set when the token can't be read
inline std::optional<Token> split(std::string_view in, Refusal& why) {
    Token t;
    t.text = trimmedToken(in);
    size_t dots = static_cast<size_t>(std::count(t.text.begin(), t.text.end(), '.'));
    if (dots == 4) {
        why = {"encrypted", {}, "an encrypted token (JWE) can't be read"};
        return std::nullopt;
    }
    if (dots != 2) {
        std::string n = std::to_string(dots + 1);
        why = {"notThreeParts",
               {{"count", n}},
               "a JWT has three parts separated by dots; this has " + n};
        return std::nullopt;
    }
    size_t a = t.text.find('.'), b = t.text.find('.', a + 1);
    std::string_view all(t.text);
    struct Part {
        std::string_view text;
        std::vector<uint8_t>* out;
        const char* name;
    } parts[] = {{all.substr(0, a), &t.header, "header"},
                 {all.substr(a + 1, b - a - 1), &t.payload, "payload"},
                 {all.substr(b + 1), &t.signature, "signature"}};
    for (auto& p : parts) {
        if (!base64urlDecode(p.text, *p.out)) {
            why = {"badPart",
                   {{"part", p.name}},
                   std::string("the ") + p.name +
                       " isn't base64url (the URL alphabet, no padding, no spaces)"};
            return std::nullopt;
        }
    }
    t.signingInput = std::string(all.substr(0, b));
    return t;
}

// ---- records --------------------------------------------------------------------------------

// JSON bytes as a record (Parse JSON's: the bytes, then the items). Throws record::ParseError
inline Rope jsonRecord(Store& store, const uint8_t* p, size_t n, uint64_t budget) {
    Rope in = ropeFromBytes(store, p, n);
    ChunkSink sink(store, budget);
    sink.appendShared(in);
    record::JsonOptions o;
    o.maxDepth = kMaxDepth;
    record::JsonIndexer ix(in, sink, o);
    while (!ix.step(uint64_t{1} << 20)) {
    }
    ix.finish();
    return sink.finish();
}
inline Rope jsonRecord(Store& store, const std::string& s, uint64_t budget) {
    return jsonRecord(store, reinterpret_cast<const uint8_t*>(s.data()), s.size(), budget);
}
inline Rope jsonRecord(Store& store, const std::vector<uint8_t>& b, uint64_t budget) {
    return jsonRecord(store, b.data(), b.size(), budget);
}

// The record of JSON bytes, or an empty optional when they aren't JSON (nested past kMaxDepth
// included)
inline std::optional<Rope> tryJsonRecord(Store& store, const std::vector<uint8_t>& b,
                                         uint64_t budget) {
    try {
        return jsonRecord(store, b, budget);
    } catch (const record::ParseError&) {
        return std::nullopt;
    }
}

// An object's members by name, read from a record's root
class Members {
public:
    explicit Members(const Rope& rec) : r_(rec) {
        if (!r_.valid()) return;
        root_ = r_.root();
        object_ = root_.kind == record::Kind::Object;
    }
    bool object() const { return object_; }
    const record::Reader& reader() const { return r_; }
    // How many members have the name
    int count(std::string_view name) const {
        int n = 0;
        each([&](const record::Item& it) {
            if (r_.key(it) == name) ++n;
        });
        return n;
    }
    // The member's item (the last one of the name)
    std::optional<record::Item> find(std::string_view name) const {
        std::optional<record::Item> got;
        each([&](const record::Item& it) {
            if (r_.key(it) == name) got = it;
        });
        return got;
    }
    // A string member's text; empty optional when it's missing or not a string
    std::optional<std::string> string(std::string_view name) const {
        auto it = find(name);
        if (!it || it->kind != record::Kind::String) return std::nullopt;
        return r_.text(*it);
    }
    template <typename F>
    void each(F f) const {
        if (!object_) return;
        for (uint64_t k = 0; k < root_.count; ++k) f(r_.child(root_, k));
    }

private:
    record::Reader r_;
    record::Item root_;
    bool object_ = false;
};

// ---- JSON text ------------------------------------------------------------------------------

// A JSON value written compactly: strings and names quoted as Format JSON quotes them, numbers as
// written, members in their order
inline void writeJson(const record::JsonValue& v, std::string& out) {
    using T = record::JsonValue::Type;
    switch (v.type) {
    case T::Null:
        out += "null";
        return;
    case T::False:
        out += "false";
        return;
    case T::True:
        out += "true";
        return;
    case T::Number:
        out += v.text;
        return;
    case T::String:
        out += record::quotedKept(v.text);
        return;
    case T::Array:
        out += '[';
        for (size_t i = 0; i < v.items.size(); ++i) {
            if (i) out += ',';
            writeJson(v.items[i], out);
        }
        out += ']';
        return;
    case T::Object:
        out += '{';
        for (size_t i = 0; i < v.members.size(); ++i) {
            if (i) out += ',';
            out += record::quotedKept(v.members[i].first);
            out += ':';
            writeJson(v.members[i].second, out);
        }
        out += '}';
        return;
    }
}

// A record's value as compact JSON text: each value's own text as written (Format JSON's
// minified layout). Throws record::FormatError
inline void writeItem(const record::Reader& r, const record::Item& it, std::string& out) {
    record::FormatOptions o;
    o.pretty = false;
    record::FormatRun run(r, o, it, "$");
    while (!run.stepText(uint64_t{1} << 16, out)) {
    }
}

// ---- time -----------------------------------------------------------------------------------

// An instant: seconds since 1970 (UTC) and nanoseconds, 0 to 999,999,999
struct Instant {
    int64_t sec = 0;
    int64_t nano = 0;
};
inline bool operator<(const Instant& a, const Instant& b) {
    return a.sec != b.sec ? a.sec < b.sec : a.nano < b.nano;
}
inline bool operator==(const Instant& a, const Instant& b) {
    return a.sec == b.sec && a.nano == b.nano;
}

// The time parameter: empty (none), Unix seconds (digits, a minus, a fraction of up to nine
// digits), or an ISO 8601 date and time with Z or an offset, as the Now op writes it. Throws
// InputError (badTime) for anything else
inline std::optional<Instant> readTime(std::string_view text) {
    while (!text.empty() && isSpace(text.front())) text.remove_prefix(1);
    while (!text.empty() && isSpace(text.back())) text.remove_suffix(1);
    if (text.empty()) return std::nullopt;
    const ErrorId bad{"badTime", false};
    size_t i = text[0] == '-' ? 1 : 0;
    size_t digits = 0;
    while (i + digits < text.size() && text[i + digits] >= '0' && text[i + digits] <= '9') ++digits;
    if (digits && (i + digits == text.size() || text[i + digits] == '.')) {
        // Unix seconds
        if (digits > 13) throw InputError(bad);
        int64_t sec = 0;
        for (size_t k = i; k < i + digits; ++k) sec = sec * 10 + (text[k] - '0');
        int64_t nano = 0;
        size_t at = i + digits;
        if (at < text.size()) {
            std::string_view frac = text.substr(at + 1);
            if (frac.empty() || frac.size() > 9) throw InputError(bad);
            for (size_t k = 0; k < 9; ++k) {
                char c = k < frac.size() ? frac[k] : '0';
                if (c < '0' || c > '9') throw InputError(bad);
                nano = nano * 10 + (c - '0');
            }
        }
        if (sec > kMaxSeconds) throw InputError(bad);
        Instant t{i ? -sec : sec, 0};
        if (nano) {
            if (i) {
                t.sec -= 1;
                t.nano = date::kSecond - nano;
            } else {
                t.nano = nano;
            }
        }
        return t;
    }
    date::Date d;
    try {
        d = date::wire(text);
    } catch (const date::Error&) {
        throw InputError(bad);
    }
    if (!d.offset) throw InputError(bad);
    if (d.day > kMaxSeconds / 86400 || d.day < -kMaxSeconds / 86400) throw InputError(bad);
    Instant t;
    t.sec = d.day * 86400 + d.nano / date::kSecond - *d.offset;
    t.nano = d.nano % date::kSecond;
    return t;
}

// An instant as ISO 8601 UTC text, the Now op's form
inline std::string isoOf(const Instant& t) {
    date::Date d;
    d.day = date::floorDiv(t.sec, 86400);
    d.nano = date::floorMod(t.sec, 86400) * date::kSecond + t.nano;
    d.offset = 0;
    return date::iso(d);
}

// A length of time in words: "3 h 4 min", "45 s", "2 d 3 h", "less than a second"
inline std::string spanWords(Instant a, Instant b) {
    if (b < a) std::swap(a, b);
    int64_t s = b.sec - a.sec - (b.nano < a.nano ? 1 : 0);
    if (s <= 0) return "less than a second";
    struct Unit {
        int64_t size;
        const char* name;
    } units[] = {{86400, "d"}, {3600, "h"}, {60, "min"}, {1, "s"}};
    std::string out;
    int shown = 0;
    for (const auto& u : units) {
        if (s >= u.size || shown) {
            int64_t n = s / u.size;
            s %= u.size;
            if (n) {
                if (!out.empty()) out += ' ';
                out += std::to_string(n) + " " + u.name;
            }
            if (++shown == 2) break;
        }
    }
    return out;
}

// A claim's NumericDate (RFC 7519 2: seconds since 1970, maybe with a fraction): an integer's
// text exactly, any other number through a double; clamped to kMaxSeconds, past which any
// comparison comes out the same
inline Instant numericDate(const std::string& text) {
    bool plain = !text.empty() && text.find_first_of(".eE") == std::string::npos &&
                 text.size() <= (text[0] == '-' ? 14u : 13u);
    if (plain) {
        bool neg = text[0] == '-';
        int64_t v = 0;
        for (size_t k = neg ? 1 : 0; k < text.size(); ++k) v = v * 10 + (text[k] - '0');
        v = std::min(v, kMaxSeconds);
        return {neg ? -v : v, 0};
    }
    double d = 0;
    auto r = floats::parse(text.data(), text.data() + text.size(), d);
    if (r.ec == std::errc::result_out_of_range) d = text[0] == '-' ? -1e300 : 1e300;
    if (!(d == d)) d = 0;
    d = std::clamp(d, -static_cast<double>(kMaxSeconds), static_cast<double>(kMaxSeconds));
    double whole = std::floor(d);
    Instant t{static_cast<int64_t>(whole), static_cast<int64_t>((d - whole) * 1e9)};
    t.nano = std::clamp<int64_t>(t.nano, 0, date::kSecond - 1);
    return t;
}

// ---- algorithms -----------------------------------------------------------------------------

enum class Family { hmac, rsa, pss, ecdsa, eddsa };

struct Alg {
    const char* name; // as JOSE writes it
    Family family;
    const char* md;    // the digest's OpenSSL name; null for EdDSA
    size_t hashLen;    // the digest's size
    const char* group; // ECDSA's curve, as OpenSSL names it
    const char* crv;   // the same as a JWK writes it ("P-256"), and EdDSA's "Ed25519"
    size_t coord;      // ECDSA's r and s, each this many bytes; EdDSA's signature is 64
    const char* order; // ECDSA's group order, hex, `coord` bytes
};

// RFC 7518 3.1's and RFC 8812 3.2's (ES256K) and RFC 8037 3.1's, in the ops' order: Sign's alg
// values are these, Verify's are "by key" then these
inline const Alg kAlgs[] = {
    {"HS256", Family::hmac, "SHA2-256", 32, nullptr, nullptr, 0, nullptr},
    {"HS384", Family::hmac, "SHA2-384", 48, nullptr, nullptr, 0, nullptr},
    {"HS512", Family::hmac, "SHA2-512", 64, nullptr, nullptr, 0, nullptr},
    {"RS256", Family::rsa, "SHA2-256", 32, nullptr, nullptr, 0, nullptr},
    {"RS384", Family::rsa, "SHA2-384", 48, nullptr, nullptr, 0, nullptr},
    {"RS512", Family::rsa, "SHA2-512", 64, nullptr, nullptr, 0, nullptr},
    {"PS256", Family::pss, "SHA2-256", 32, nullptr, nullptr, 0, nullptr},
    {"PS384", Family::pss, "SHA2-384", 48, nullptr, nullptr, 0, nullptr},
    {"PS512", Family::pss, "SHA2-512", 64, nullptr, nullptr, 0, nullptr},
    {"ES256", Family::ecdsa, "SHA2-256", 32, "prime256v1", "P-256", 32,
     "FFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551"},
    {"ES384", Family::ecdsa, "SHA2-384", 48, "secp384r1", "P-384", 48,
     "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFC7634D81F4372DDF581A0DB248B0A77AECEC196ACCC52"
     "973"},
    {"ES512", Family::ecdsa, "SHA2-512", 64, "secp521r1", "P-521", 66,
     "01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF"
     "A51868783BF2F966B7FCC0148F709A5D03BB5C9B8899C47AEBB6FB71E91386409"},
    {"ES256K", Family::ecdsa, "SHA2-256", 32, "secp256k1", "secp256k1", 32,
     "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141"},
    {"EdDSA", Family::eddsa, nullptr, 0, nullptr, "Ed25519", 64, nullptr},
};
inline constexpr size_t kAlgCount = sizeof kAlgs / sizeof kAlgs[0];

// An algorithm's name with its article, as it's read aloud: "an HS256", "a PS256"
inline std::string article(const char* name) {
    return std::string(name[0] == 'P' ? "a " : "an ") + name;
}

inline const Alg* algNamed(std::string_view name) {
    for (const auto& a : kAlgs)
        if (name == a.name) return &a;
    return nullptr;
}

// ---- OpenSSL's objects ----------------------------------------------------------------------

struct FreePkey {
    void operator()(EVP_PKEY* k) const { EVP_PKEY_free(k); }
};
struct FreePkeyCtx {
    void operator()(EVP_PKEY_CTX* c) const { EVP_PKEY_CTX_free(c); }
};
struct FreeMdCtx {
    void operator()(EVP_MD_CTX* c) const { EVP_MD_CTX_free(c); }
};
struct FreeMd {
    void operator()(EVP_MD* m) const { EVP_MD_free(m); }
};
struct FreeBn {
    void operator()(BIGNUM* b) const { BN_clear_free(b); }
};
struct FreeBld {
    void operator()(OSSL_PARAM_BLD* b) const { OSSL_PARAM_BLD_free(b); }
};
struct FreeParams {
    void operator()(OSSL_PARAM* p) const { OSSL_PARAM_free(p); }
};
struct FreeDecoder {
    void operator()(OSSL_DECODER_CTX* d) const { OSSL_DECODER_CTX_free(d); }
};
struct FreeBio {
    void operator()(BIO* b) const { BIO_free(b); }
};
struct FreeX509 {
    void operator()(X509* x) const { X509_free(x); }
};
using PkeyPtr = std::unique_ptr<EVP_PKEY, FreePkey>;
using PkeyCtxPtr = std::unique_ptr<EVP_PKEY_CTX, FreePkeyCtx>;
using MdCtxPtr = std::unique_ptr<EVP_MD_CTX, FreeMdCtx>;
using MdPtr = std::unique_ptr<EVP_MD, FreeMd>;
using BnPtr = std::unique_ptr<BIGNUM, FreeBn>;

// An OpenSSL failure the op's own words describe: the error queue is cleared
inline void cleared() {
    ERR_clear_error();
}

// One digest of the bytes
inline std::vector<uint8_t> digest(const char* md, const uint8_t* p, size_t n) {
    MdPtr m(EVP_MD_fetch(nullptr, md, nullptr));
    if (!m) {
        cleared();
        throw std::runtime_error("a digest the build lacks");
    }
    std::vector<uint8_t> out(static_cast<size_t>(EVP_MD_get_size(m.get())));
    unsigned int len = 0;
    if (EVP_Digest(p, n, out.data(), &len, m.get(), nullptr) != 1 || len != out.size()) {
        cleared();
        throw std::runtime_error("a digest failed");
    }
    return out;
}

// ---- keys -----------------------------------------------------------------------------------

enum class KeyKind { secret, rsa, rsaPss, ec, ed25519, other };

struct Key {
    KeyKind kind = KeyKind::secret;
    std::vector<uint8_t> secret;
    PkeyPtr pkey;
    bool isPrivate = false;
    std::string group; // an EC key's curve, as OpenSSL names it
    int bits = 0;      // an RSA key's modulus size
    std::string type;  // another key's type, as OpenSSL names it
    // From a JWK
    std::string kid, use, alg;
    bool fromSet = false;

    Key() = default;
    Key(Key&&) = default;
    Key& operator=(Key&&) = default;
    ~Key() {
        if (!secret.empty()) OPENSSL_cleanse(secret.data(), secret.size());
    }
};

// A curve's name as JOSE writes it ("P-256"), from OpenSSL's
inline std::string crvOf(const std::string& group) {
    for (const auto& a : kAlgs)
        if (a.group && group == a.group) return a.crv;
    return group;
}

// A key in words, for a reason or an error: never its bytes
inline std::string describe(const Key& k) {
    std::string pub = k.isPrivate ? "private" : "public";
    switch (k.kind) {
    case KeyKind::secret:
        return "a secret of " + std::to_string(k.secret.size()) + " bytes";
    case KeyKind::rsa:
        return "an RSA " + pub + " key of " + std::to_string(k.bits) + " bits";
    case KeyKind::rsaPss:
        return "an RSA-PSS " + pub + " key of " + std::to_string(k.bits) + " bits";
    case KeyKind::ec:
        return "an EC " + crvOf(k.group) + " " + pub + " key";
    case KeyKind::ed25519:
        return "an Ed25519 " + pub + " key";
    case KeyKind::other:
        return "a key of type " + k.type;
    }
    return "a key";
}

// What an algorithm needs, in words
inline std::string needs(const Alg& a) {
    switch (a.family) {
    case Family::hmac:
        return "a secret";
    case Family::rsa:
    case Family::pss:
        return "an RSA key";
    case Family::ecdsa:
        return std::string("an EC ") + a.crv + " key";
    case Family::eddsa:
        return "an Ed25519 key";
    }
    return "a key";
}

// Whether the key's type is the algorithm's (RFC 8725 3.1: one key, one kind of algorithm)
inline bool fits(const Alg& a, const Key& k) {
    switch (a.family) {
    case Family::hmac:
        return k.kind == KeyKind::secret;
    case Family::rsa:
        return k.kind == KeyKind::rsa;
    case Family::pss:
        return k.kind == KeyKind::rsa || k.kind == KeyKind::rsaPss;
    case Family::ecdsa:
        return k.kind == KeyKind::ec && k.group == a.group;
    case Family::eddsa:
        return k.kind == KeyKind::ed25519;
    }
    return false;
}

// An OpenSSL key's kind, curve and size
inline void classify(Key& k) {
    EVP_PKEY* p = k.pkey.get();
    if (EVP_PKEY_is_a(p, "RSA")) {
        k.kind = KeyKind::rsa;
        k.bits = EVP_PKEY_get_bits(p);
    } else if (EVP_PKEY_is_a(p, "RSA-PSS")) {
        k.kind = KeyKind::rsaPss;
        k.bits = EVP_PKEY_get_bits(p);
    } else if (EVP_PKEY_is_a(p, "EC")) {
        k.kind = KeyKind::ec;
        char name[64] = {};
        size_t len = 0;
        if (EVP_PKEY_get_utf8_string_param(p, OSSL_PKEY_PARAM_GROUP_NAME, name, sizeof name,
                                           &len) == 1) {
            k.group.assign(name, len);
        } else {
            cleared();
            k.group = "an unnamed curve";
        }
    } else if (EVP_PKEY_is_a(p, "ED25519")) {
        k.kind = KeyKind::ed25519;
    } else {
        k.kind = KeyKind::other;
        const char* t = EVP_PKEY_get0_type_name(p);
        k.type = t ? t : "unknown";
    }
}

inline const ErrorId kKeyPem{"keyPem", false};
inline const ErrorId kKeyPemEncrypted{"keyPemEncrypted", false};
inline const ErrorId kKeyPemNone{"keyPemNone", false};
inline const ErrorId kKeyJwk{"keyJwk", false};
inline const ErrorId kKeyJwkMember{"keyJwkMember", false};
inline const ErrorId kKeyJwkKty{"keyJwkKty", false};
inline const ErrorId kKeyJwkCrv{"keyJwkCrv", false};
inline const ErrorId kKeyJwkValues{"keyJwkValues", false};
inline const ErrorId kKeyNotPem{"keyNotPem", false};
inline const ErrorId kKeyNotJwk{"keyNotJwk", false};
inline const ErrorId kKeyTooLarge{"keyTooLarge", false};

inline std::string_view trimmed(std::string_view s) {
    while (!s.empty() && isSpace(s.front())) s.remove_prefix(1);
    while (!s.empty() && isSpace(s.back())) s.remove_suffix(1);
    return s;
}

// A key's text without a leading UTF-8 byte order mark, which editors write at a file's start
inline std::string_view withoutBom(std::string_view s) {
    if (s.size() >= 3 && static_cast<uint8_t>(s[0]) == 0xEF && static_cast<uint8_t>(s[1]) == 0xBB &&
        static_cast<uint8_t>(s[2]) == 0xBF)
        s.remove_prefix(3);
    return s;
}

// The PEM labels (RFC 7468) that carry a key, a certificate's included
inline constexpr std::string_view kKeyPemLabels[] = {
    "PUBLIC KEY",      "RSA PUBLIC KEY", "CERTIFICATE",          "PRIVATE KEY",
    "RSA PRIVATE KEY", "EC PRIVATE KEY", "ENCRYPTED PRIVATE KEY"};

// Whether the text holds a key's BEGIN line anywhere: real files put text before the block
// (openssl pkcs12's Bag Attributes, x509 -text's dump, comment lines)
inline bool holdsKeyPem(std::string_view s) {
    for (std::string_view label : kKeyPemLabels) {
        std::string line = "-----BEGIN " + std::string(label) + "-----";
        if (s.find(line) != std::string_view::npos) return true;
    }
    return false;
}

// Whether the text holds a PEM BEGIN line of any label (RFC 7468's labelchars and spaces, between
// "-----BEGIN " and "-----"): every PEM block is public text, whatever it carries, so none is a
// secret
inline bool holdsAnyPem(std::string_view s) {
    constexpr std::string_view kBegin = "-----BEGIN ";
    for (size_t at = s.find(kBegin); at != std::string_view::npos; at = s.find(kBegin, at + 1)) {
        size_t i = at + kBegin.size();
        size_t start = i;
        while (i < s.size() && s[i] >= 0x20 && s[i] <= 0x7E && s[i] != '-') ++i;
        if (i > start && s.substr(i, 5) == "-----") return true;
    }
    return false;
}

// Whether the text is a JWK or a JWK Set: a JSON object with kty or keys. White space may stand
// before a byte order mark as well as after it
inline bool looksJwk(std::string_view s) {
    s = trimmed(withoutBom(trimmed(s)));
    if (s.empty() || s.front() != '{') return false;
    try {
        record::JsonValue v = record::parseJsonValue(s, 16);
        return v.isObject() && (v.find("kty") || v.find("keys"));
    } catch (const record::JsonValueError&) {
        return false;
    }
}

// What an HMAC secret really is when it's a key: "a PEM", "a JWK", or empty for a secret. An HS*
// token is never checked or made with one (RFC 8725 3.1): a public key's bytes are no secret
inline std::string secretIsKey(const std::vector<uint8_t>& secret) {
    std::string_view s(reinterpret_cast<const char*>(secret.data()), secret.size());
    if (holdsAnyPem(s)) return "a PEM";
    if (looksJwk(s)) return "a JWK";
    return {};
}

// Whether an HMAC secret holds nothing: no bytes, or only white space (a key file of a line
// break). Any other secret is used byte for byte
inline bool secretIsEmpty(const std::vector<uint8_t>& secret) {
    return trimmed(std::string_view(reinterpret_cast<const char*>(secret.data()), secret.size()))
        .empty();
}

// The key labels a PEM block may carry (RFC 7468), and whether each holds a private key
struct PemBlock {
    std::string label;
    std::string_view text; // BEGIN line to END line
};

inline std::vector<PemBlock> pemBlocks(std::string_view s) {
    std::vector<PemBlock> out;
    size_t at = 0;
    while (true) {
        size_t b = s.find("-----BEGIN ", at);
        if (b == std::string_view::npos) break;
        size_t le = s.find("-----", b + 11);
        if (le == std::string_view::npos) break;
        std::string label(s.substr(b + 11, le - b - 11));
        std::string end = "-----END " + label + "-----";
        size_t e = s.find(end, le + 5);
        if (e == std::string_view::npos) break;
        out.push_back({label, s.substr(b, e + end.size() - b)});
        at = e + end.size();
    }
    return out;
}

// A key from a PEM: the first block that holds a public key, a certificate or a private key. An
// encrypted private key is refused: it would need a password
inline Key keyFromPem(std::string_view s) {
    auto blocks = pemBlocks(s);
    if (blocks.empty()) throw InputError(kKeyPem);
    const PemBlock* use = nullptr;
    for (const auto& b : blocks) {
        if (b.label == "ENCRYPTED PRIVATE KEY") throw InputError(kKeyPemEncrypted);
        if (b.label == "PUBLIC KEY" || b.label == "RSA PUBLIC KEY" || b.label == "CERTIFICATE" ||
            b.label == "PRIVATE KEY" || b.label == "RSA PRIVATE KEY" ||
            b.label == "EC PRIVATE KEY") {
            use = &b;
            break;
        }
    }
    if (!use) {
        std::string labels;
        for (const auto& b : blocks) labels += (labels.empty() ? "" : ", ") + b.label;
        throw InputError(kKeyPemNone, {{"labels", labels}});
    }
    // A traditional private key under a password (RFC 1421's headers)
    if (use->text.find("Proc-Type: 4,ENCRYPTED") != std::string_view::npos)
        throw InputError(kKeyPemEncrypted);
    Key k;
    k.isPrivate = use->label.find("PRIVATE") != std::string::npos;
    if (use->label == "CERTIFICATE") {
        std::unique_ptr<BIO, FreeBio> bio(
            BIO_new_mem_buf(use->text.data(), static_cast<int>(use->text.size())));
        if (!bio) {
            cleared();
            throw std::runtime_error("no memory for a buffer");
        }
        std::unique_ptr<X509, FreeX509> x(PEM_read_bio_X509(bio.get(), nullptr, nullptr, nullptr));
        if (!x) {
            cleared();
            throw InputError(kKeyPem);
        }
        k.pkey.reset(X509_get_pubkey(x.get()));
        if (!k.pkey) {
            cleared();
            throw InputError(kKeyPem);
        }
    } else {
        EVP_PKEY* pk = nullptr;
        std::unique_ptr<OSSL_DECODER_CTX, FreeDecoder> d(OSSL_DECODER_CTX_new_for_pkey(
            &pk, "PEM", nullptr, nullptr, k.isPrivate ? EVP_PKEY_KEYPAIR : EVP_PKEY_PUBLIC_KEY,
            nullptr, nullptr));
        if (!d) {
            cleared();
            throw InputError(kKeyPem);
        }
        const unsigned char* data = reinterpret_cast<const unsigned char*>(use->text.data());
        size_t len = use->text.size();
        int ok = OSSL_DECODER_from_data(d.get(), &data, &len);
        if (ok != 1 || !pk) {
            if (pk) EVP_PKEY_free(pk);
            cleared();
            throw InputError(kKeyPem);
        }
        k.pkey.reset(pk);
    }
    classify(k);
    return k;
}

// ---- JWKs (RFC 7517, RFC 7518 6, RFC 8037 2) -------------------------------------------------

inline std::string jwkString(const record::JsonValue& v, const char* name) {
    const record::JsonValue* m = v.find(name);
    return m && m->isString() ? m->text : std::string();
}

// A member's bytes from base64url; refused when it's missing (and required) or not base64url
inline std::vector<uint8_t> jwkBytes(const record::JsonValue& v, const char* name, bool required,
                                     bool& present) {
    std::vector<uint8_t> out;
    const record::JsonValue* m = v.find(name);
    present = m != nullptr;
    if (!m) {
        if (required) throw InputError(kKeyJwkMember, {{"member", name}});
        return out;
    }
    if (!m->isString() || !base64urlDecode(m->text, out))
        throw InputError(kKeyJwkMember, {{"member", name}});
    return out;
}
inline std::vector<uint8_t> jwkBytes(const record::JsonValue& v, const char* name) {
    bool present = false;
    return jwkBytes(v, name, true, present);
}

// A key's parameters, built for EVP_PKEY_fromdata
class Params {
public:
    Params() : b_(OSSL_PARAM_BLD_new()) {
        if (!b_) throw std::runtime_error("no memory for parameters");
    }
    void bn(const char* name, const std::vector<uint8_t>& big) {
        BnPtr n(BN_bin2bn(big.data(), static_cast<int>(big.size()), nullptr));
        if (!n || OSSL_PARAM_BLD_push_BN(b_.get(), name, n.get()) != 1) fail();
        bns_.push_back(std::move(n));
    }
    // The builder keeps a pointer to the bytes until make(): a copy is kept here (the caller's
    // may be cleansed first), cleansed when the builder goes
    void octets(const char* name, const std::vector<uint8_t>& b) {
        octets_.push_back(b);
        const auto& kept = octets_.back();
        if (OSSL_PARAM_BLD_push_octet_string(b_.get(), name, kept.data(), kept.size()) != 1) fail();
    }
    ~Params() {
        for (auto& o : octets_) OPENSSL_cleanse(o.data(), o.size());
        for (auto& n : bns_) BN_clear(n.get());
    }
    Params(const Params&) = delete;
    Params& operator=(const Params&) = delete;
    void utf8(const char* name, const char* s) {
        if (OSSL_PARAM_BLD_push_utf8_string(b_.get(), name, s, 0) != 1) fail();
    }
    // The key, or an empty one when OpenSSL refuses the values
    PkeyPtr make(const char* type, bool isPrivate) {
        std::unique_ptr<OSSL_PARAM, FreeParams> ps(OSSL_PARAM_BLD_to_param(b_.get()));
        if (!ps) fail();
        PkeyCtxPtr c(EVP_PKEY_CTX_new_from_name(nullptr, type, nullptr));
        if (!c || EVP_PKEY_fromdata_init(c.get()) != 1) {
            cleared();
            throw std::runtime_error("a key type the build lacks");
        }
        EVP_PKEY* k = nullptr;
        if (EVP_PKEY_fromdata(c.get(), &k, isPrivate ? EVP_PKEY_KEYPAIR : EVP_PKEY_PUBLIC_KEY,
                              ps.get()) != 1 ||
            !k) {
            cleared();
            return PkeyPtr();
        }
        return PkeyPtr(k);
    }

private:
    [[noreturn]] static void fail() {
        cleared();
        throw std::runtime_error("no memory for parameters");
    }
    std::unique_ptr<OSSL_PARAM_BLD, FreeBld> b_;
    std::vector<BnPtr> bns_;
    std::list<std::vector<uint8_t>> octets_;
};

// Whether an EC public key is a point of its curve's group (an invalid-curve key is refused)
inline bool publicKeyChecks(const Key& k) {
    PkeyCtxPtr c(EVP_PKEY_CTX_new_from_pkey(nullptr, k.pkey.get(), nullptr));
    if (!c) {
        cleared();
        return false;
    }
    int ok = EVP_PKEY_public_check(c.get());
    if (ok != 1) cleared();
    return ok == 1;
}

// The JWK's kind, without making its key: kty, and crv for EC and OKP. Refused for a kty or a
// crv these ops don't read
struct JwkKind {
    KeyKind kind = KeyKind::secret;
    std::string group; // EC's, OpenSSL's name
};

inline std::optional<JwkKind> jwkKind(const record::JsonValue& v, bool refuse) {
    std::string kty = jwkString(v, "kty");
    JwkKind out;
    if (kty == "oct") {
        out.kind = KeyKind::secret;
    } else if (kty == "RSA") {
        out.kind = KeyKind::rsa;
    } else if (kty == "EC") {
        std::string crv = jwkString(v, "crv");
        for (const auto& a : kAlgs)
            if (a.family == Family::ecdsa && crv == a.crv) out.group = a.group;
        if (out.group.empty()) {
            if (refuse) throw InputError(kKeyJwkCrv, {{"crv", crv}});
            return std::nullopt;
        }
        out.kind = KeyKind::ec;
    } else if (kty == "OKP") {
        std::string crv = jwkString(v, "crv");
        if (crv != "Ed25519") {
            if (refuse) throw InputError(kKeyJwkCrv, {{"crv", crv}});
            return std::nullopt;
        }
        out.kind = KeyKind::ed25519;
    } else {
        if (refuse) throw InputError(kKeyJwkKty, {{"kty", kty}});
        return std::nullopt;
    }
    return out;
}

// A key from one JWK. `forSigning`: its private part is read (and needed); otherwise only the
// public part is, whatever else the JWK holds
inline Key keyFromJwk(const record::JsonValue& v, bool forSigning) {
    JwkKind kind = *jwkKind(v, true);
    Key k;
    k.kind = kind.kind;
    k.group = kind.group;
    k.kid = jwkString(v, "kid");
    k.use = jwkString(v, "use");
    k.alg = jwkString(v, "alg");
    bool hasD = v.find("d") != nullptr;
    switch (kind.kind) {
    case KeyKind::secret:
        k.secret = jwkBytes(v, "k");
        k.isPrivate = true;
        return k;
    case KeyKind::rsa: {
        Params p;
        auto n = jwkBytes(v, "n"), e = jwkBytes(v, "e");
        p.bn(OSSL_PKEY_PARAM_RSA_N, n);
        p.bn(OSSL_PKEY_PARAM_RSA_E, e);
        bool priv = forSigning && hasD;
        if (priv) {
            p.bn(OSSL_PKEY_PARAM_RSA_D, jwkBytes(v, "d"));
            // The CRT values when all are there (RFC 7518 6.3.2); n, e and d alone also sign
            bool all = true;
            for (const char* m : {"p", "q", "dp", "dq", "qi"}) all = all && v.find(m);
            if (all) {
                p.bn(OSSL_PKEY_PARAM_RSA_FACTOR1, jwkBytes(v, "p"));
                p.bn(OSSL_PKEY_PARAM_RSA_FACTOR2, jwkBytes(v, "q"));
                p.bn(OSSL_PKEY_PARAM_RSA_EXPONENT1, jwkBytes(v, "dp"));
                p.bn(OSSL_PKEY_PARAM_RSA_EXPONENT2, jwkBytes(v, "dq"));
                p.bn(OSSL_PKEY_PARAM_RSA_COEFFICIENT1, jwkBytes(v, "qi"));
            }
        }
        k.pkey = p.make("RSA", priv);
        k.isPrivate = priv;
        break;
    }
    case KeyKind::ec: {
        const Alg* a = nullptr;
        for (const auto& x : kAlgs)
            if (x.group && kind.group == x.group) a = &x;
        auto x = jwkBytes(v, "x"), y = jwkBytes(v, "y");
        if (x.size() != a->coord) throw InputError(kKeyJwkMember, {{"member", "x"}});
        if (y.size() != a->coord) throw InputError(kKeyJwkMember, {{"member", "y"}});
        std::vector<uint8_t> point{0x04};
        point.insert(point.end(), x.begin(), x.end());
        point.insert(point.end(), y.begin(), y.end());
        Params p;
        p.utf8(OSSL_PKEY_PARAM_GROUP_NAME, a->group);
        p.octets(OSSL_PKEY_PARAM_PUB_KEY, point);
        bool priv = forSigning && hasD;
        if (priv) {
            auto d = jwkBytes(v, "d");
            if (d.size() != a->coord) throw InputError(kKeyJwkMember, {{"member", "d"}});
            p.bn(OSSL_PKEY_PARAM_PRIV_KEY, d);
            OPENSSL_cleanse(d.data(), d.size());
        }
        k.pkey = p.make("EC", priv);
        k.isPrivate = priv;
        break;
    }
    case KeyKind::ed25519: {
        Params p;
        bool priv = forSigning && hasD;
        if (priv) {
            auto d = jwkBytes(v, "d");
            if (d.size() != 32) throw InputError(kKeyJwkMember, {{"member", "d"}});
            p.octets(OSSL_PKEY_PARAM_PRIV_KEY, d);
            OPENSSL_cleanse(d.data(), d.size());
        } else {
            auto x = jwkBytes(v, "x");
            if (x.size() != 32) throw InputError(kKeyJwkMember, {{"member", "x"}});
            p.octets(OSSL_PKEY_PARAM_PUB_KEY, x);
        }
        k.pkey = p.make("ED25519", priv);
        k.isPrivate = priv;
        break;
    }
    default:
        break;
    }
    if (!k.pkey) throw InputError(kKeyJwkValues, {{"kty", jwkString(v, "kty")}});
    std::string kid = k.kid, use = k.use, alg = k.alg;
    classify(k);
    k.kid = kid;
    k.use = use;
    k.alg = alg;
    if (k.kind == KeyKind::ec && !publicKeyChecks(k))
        throw InputError(kKeyJwkValues, {{"kty", "EC"}});
    return k;
}

// The key input's JSON: one JWK or a JWK Set. Refused when it isn't JSON or has neither
inline record::JsonValue keyJson(std::string_view s) {
    record::JsonValue v;
    try {
        v = record::parseJsonValue(s, 16);
    } catch (const record::JsonValueError&) {
        throw InputError(kKeyNotJwk);
    }
    if (!v.isObject() || (!v.find("kty") && !v.find("keys"))) throw InputError(kKeyNotJwk);
    if (const auto* keys = v.find("keys"); keys && !keys->isArray()) throw InputError(kKeyNotJwk);
    return v;
}

// The key formats Verify's keyFormat names; Sign reads its key by content
enum class KeyFormat { automatic, secret, pem, jwk };

// What the key input holds: a secret, a PEM's key, one JWK, or a JWK Set (whose key is picked
// for each token)
struct KeyInput {
    std::optional<Key> key;
    std::optional<record::JsonValue> set;
};

inline KeyInput readKeyInput(const std::vector<uint8_t>& bytes, KeyFormat f, bool forSigning) {
    if (bytes.size() > kMaxKey)
        throw InputError(kKeyTooLarge, {{"max", std::to_string(kMaxKey >> 20) + " MiB"}});
    std::string_view s =
        withoutBom(std::string_view(reinterpret_cast<const char*>(bytes.data()), bytes.size()));
    std::string_view t = trimmed(s);
    KeyInput in;
    if (f == KeyFormat::automatic) {
        // A key's block anywhere, or any block first (refused below with its label's words)
        if (holdsKeyPem(t) || t.substr(0, 11) == "-----BEGIN ")
            f = KeyFormat::pem;
        else if (looksJwk(t))
            f = KeyFormat::jwk;
        else
            f = KeyFormat::secret;
    }
    switch (f) {
    case KeyFormat::pem:
        if (t.find("-----BEGIN ") == std::string_view::npos) throw InputError(kKeyNotPem);
        in.key = keyFromPem(t);
        break;
    case KeyFormat::jwk: {
        // A byte order mark may follow white space as well as lead
        record::JsonValue v = keyJson(trimmed(withoutBom(t)));
        if (v.find("keys"))
            in.set = std::move(v);
        else
            in.key = keyFromJwk(v, forSigning);
        break;
    }
    default: {
        Key k;
        k.kind = KeyKind::secret;
        k.isPrivate = true;
        k.secret.assign(s.begin(), s.end());
        in.key = std::move(k);
        break;
    }
    }
    return in;
}

// ---- signatures ---------------------------------------------------------------------------

// A DER INTEGER of big-endian bytes
inline void derInteger(std::vector<uint8_t>& out, const uint8_t* p, size_t n) {
    while (n > 1 && p[0] == 0) {
        ++p;
        --n;
    }
    bool pad = (p[0] & 0x80) != 0;
    out.push_back(0x02);
    out.push_back(static_cast<uint8_t>(n + (pad ? 1 : 0)));
    if (pad) out.push_back(0);
    out.insert(out.end(), p, p + n);
}

// JOSE's r ‖ s (RFC 7518 3.4) as the DER SEQUENCE OpenSSL takes
inline std::vector<uint8_t> derOfJose(const std::vector<uint8_t>& sig, size_t coord) {
    std::vector<uint8_t> body;
    derInteger(body, sig.data(), coord);
    derInteger(body, sig.data() + coord, coord);
    std::vector<uint8_t> out{0x30};
    if (body.size() >= 0x80) out.push_back(0x81);
    out.push_back(static_cast<uint8_t>(body.size()));
    out.insert(out.end(), body.begin(), body.end());
    return out;
}

// OpenSSL's DER ECDSA signature as JOSE's r ‖ s, each left-padded to `coord` bytes
inline std::vector<uint8_t> joseOfDer(const std::vector<uint8_t>& der, size_t coord) {
    auto bad = [] { return std::runtime_error("an ECDSA signature OpenSSL wrote can't be read"); };
    size_t at = 0;
    auto byte = [&]() -> uint8_t {
        if (at >= der.size()) throw bad();
        return der[at++];
    };
    auto length = [&]() -> size_t {
        uint8_t l = byte();
        if (l < 0x80) return l;
        if (l != 0x81) throw bad();
        return byte();
    };
    if (byte() != 0x30) throw bad();
    size_t total = length();
    if (at + total != der.size()) throw bad();
    std::vector<uint8_t> out(2 * coord, 0);
    for (int i = 0; i < 2; ++i) {
        if (byte() != 0x02) throw bad();
        size_t n = length();
        if (at + n > der.size()) throw bad();
        const uint8_t* p = der.data() + at;
        at += n;
        while (n && *p == 0) {
            ++p;
            --n;
        }
        if (n > coord) throw bad();
        std::memcpy(out.data() + static_cast<size_t>(i) * coord + (coord - n), p, n);
    }
    return out;
}

// r and s, each in 1 to n - 1 (FIPS 186-5 6.4.2's first step)
inline bool inRange(const uint8_t* v, const Alg& a) {
    bool zero = true;
    for (size_t i = 0; i < a.coord; ++i) zero = zero && v[i] == 0;
    if (zero) return false;
    for (size_t i = 0; i < a.coord; ++i) {
        auto hex = [](char c) { return static_cast<uint8_t>(c <= '9' ? c - '0' : c - 'A' + 10); };
        uint8_t o = static_cast<uint8_t>(hex(a.order[2 * i]) << 4 | hex(a.order[2 * i + 1]));
        if (v[i] != o) return v[i] < o;
    }
    return false; // equal to the order
}

// The parameters EVP takes for the algorithm: the padding for RSA, PSS's salt length and MGF1,
// RFC 6979's nonces for ECDSA (when signing)
class SigParams {
public:
    SigParams(const Alg& a, bool signing) {
        switch (a.family) {
        case Family::rsa:
            ps_[n_++] = OSSL_PARAM_construct_utf8_string(OSSL_SIGNATURE_PARAM_PAD_MODE,
                                                         const_cast<char*>("pkcs1"), 0);
            break;
        case Family::pss:
            ps_[n_++] = OSSL_PARAM_construct_utf8_string(OSSL_SIGNATURE_PARAM_PAD_MODE,
                                                         const_cast<char*>("pss"), 0);
            // RFC 7518 3.5: the salt is as long as the hash, MGF1 on the same hash
            ps_[n_++] = OSSL_PARAM_construct_utf8_string(OSSL_SIGNATURE_PARAM_PSS_SALTLEN,
                                                         const_cast<char*>("digest"), 0);
            ps_[n_++] = OSSL_PARAM_construct_utf8_string(OSSL_SIGNATURE_PARAM_MGF1_DIGEST,
                                                         const_cast<char*>(a.md), 0);
            break;
        case Family::ecdsa:
            if (signing)
                ps_[n_++] = OSSL_PARAM_construct_uint(OSSL_SIGNATURE_PARAM_NONCE_TYPE, &one_);
            break;
        default:
            break;
        }
        ps_[n_] = OSSL_PARAM_construct_end();
    }
    SigParams(const SigParams&) = delete;
    SigParams& operator=(const SigParams&) = delete;
    OSSL_PARAM* get() { return ps_; }

private:
    unsigned int one_ = 1;
    OSSL_PARAM ps_[4];
    size_t n_ = 0;
};

// The signature checks out with EVP (RS, PS, ES with a DER signature, EdDSA). False for a
// signature that doesn't verify; an empty optional when the key can't be used for the algorithm
inline std::optional<bool> evpVerifies(const Alg& a, EVP_PKEY* k, std::string_view msg,
                                       const std::vector<uint8_t>& sig) {
    MdCtxPtr c(EVP_MD_CTX_new());
    if (!c) throw std::runtime_error("no memory for a digest");
    SigParams ps(a, false);
    if (EVP_DigestVerifyInit_ex(c.get(), nullptr, a.md, nullptr, nullptr, k, ps.get()) != 1) {
        cleared();
        return std::nullopt;
    }
    int ok = EVP_DigestVerify(c.get(), sig.data(), sig.size(),
                              reinterpret_cast<const unsigned char*>(msg.data()), msg.size());
    if (ok != 1) cleared();
    return ok == 1;
}

// A signature with EVP (RS, ES in DER, EdDSA); throws InputError(keyRefused) when OpenSSL won't
// sign with the key
inline std::vector<uint8_t> evpSign(const Alg& a, EVP_PKEY* k, std::string_view msg) {
    const ErrorId refused{"keyRefused", false};
    MdCtxPtr c(EVP_MD_CTX_new());
    if (!c) throw std::runtime_error("no memory for a digest");
    SigParams ps(a, true);
    if (EVP_DigestSignInit_ex(c.get(), nullptr, a.md, nullptr, nullptr, k, ps.get()) != 1) {
        cleared();
        throw InputError(refused, {{"alg", a.name}});
    }
    int size = EVP_PKEY_get_size(k);
    if (size <= 0) {
        cleared();
        throw InputError(refused, {{"alg", a.name}});
    }
    std::vector<uint8_t> sig(static_cast<size_t>(size));
    size_t len = sig.size();
    if (EVP_DigestSign(c.get(), sig.data(), &len,
                       reinterpret_cast<const unsigned char*>(msg.data()), msg.size()) != 1) {
        cleared();
        throw InputError(refused, {{"alg", a.name}});
    }
    sig.resize(len);
    return sig;
}

// MGF1 (RFC 8017 B.2.1) of `seed`, `n` bytes
inline std::vector<uint8_t> mgf1(const char* md, const std::vector<uint8_t>& seed, size_t n) {
    std::vector<uint8_t> out;
    std::vector<uint8_t> in(seed);
    in.resize(seed.size() + 4);
    for (uint32_t counter = 0; out.size() < n; ++counter) {
        for (int i = 0; i < 4; ++i)
            in[seed.size() + static_cast<size_t>(i)] =
                static_cast<uint8_t>(counter >> (24 - 8 * i));
        auto h = digest(md, in.data(), in.size());
        out.insert(out.end(), h.begin(), h.end());
    }
    out.resize(n);
    return out;
}

// RSASSA-PSS-SIGN (RFC 8017 8.1.1) with the given salt: EMSA-PSS-ENCODE (9.1.1) here, then
// OpenSSL's RSA private operation on it with no padding. OpenSSL's own PSS draws its salt, so a
// salt that is an input is encoded here
inline std::vector<uint8_t> pssSign(const Alg& a, EVP_PKEY* k, std::string_view msg,
                                    const uint8_t* salt) {
    const ErrorId refused{"keyRefused", false};
    int bits = EVP_PKEY_get_bits(k);
    size_t modBytes = static_cast<size_t>((bits + 7) / 8);
    size_t emBits = static_cast<size_t>(bits - 1);
    size_t emLen = (emBits + 7) / 8;
    size_t hLen = a.hashLen, sLen = a.hashLen;
    if (bits <= 0 || emLen < hLen + sLen + 2) {
        cleared();
        throw InputError(refused, {{"alg", a.name}});
    }
    auto mHash = digest(a.md, reinterpret_cast<const uint8_t*>(msg.data()), msg.size());
    std::vector<uint8_t> m2(8, 0);
    m2.insert(m2.end(), mHash.begin(), mHash.end());
    m2.insert(m2.end(), salt, salt + sLen);
    auto h = digest(a.md, m2.data(), m2.size());
    std::vector<uint8_t> db(emLen - hLen - 1, 0);
    db[emLen - sLen - hLen - 2] = 0x01;
    std::memcpy(db.data() + (db.size() - sLen), salt, sLen);
    auto mask = mgf1(a.md, h, db.size());
    for (size_t i = 0; i < db.size(); ++i) db[i] ^= mask[i];
    db[0] &= static_cast<uint8_t>(0xFF >> (8 * emLen - emBits));
    std::vector<uint8_t> em(modBytes - emLen, 0);
    em.insert(em.end(), db.begin(), db.end());
    em.insert(em.end(), h.begin(), h.end());
    em.push_back(0xbc);
    PkeyCtxPtr c(EVP_PKEY_CTX_new_from_pkey(nullptr, k, nullptr));
    if (!c || EVP_PKEY_sign_init(c.get()) != 1) {
        cleared();
        throw InputError(refused, {{"alg", a.name}});
    }
    OSSL_PARAM ps[] = {OSSL_PARAM_construct_utf8_string(OSSL_SIGNATURE_PARAM_PAD_MODE,
                                                        const_cast<char*>("none"), 0),
                       OSSL_PARAM_construct_end()};
    if (EVP_PKEY_CTX_set_params(c.get(), ps) != 1) {
        cleared();
        throw InputError(refused, {{"alg", a.name}});
    }
    std::vector<uint8_t> sig(modBytes);
    size_t len = sig.size();
    if (EVP_PKEY_sign(c.get(), sig.data(), &len, em.data(), em.size()) != 1 || len != modBytes) {
        cleared();
        throw InputError(refused, {{"alg", a.name}});
    }
    OPENSSL_cleanse(db.data(), db.size());
    return sig;
}

// HMAC of the signing input (RFC 7518 3.2)
inline std::vector<uint8_t> hmacOf(const Alg& a, const std::vector<uint8_t>& key,
                                   std::string_view msg) {
    hash::Hmac h(a.md, key.data(), key.size());
    std::vector<uint8_t> out(h.size());
    h.mac(reinterpret_cast<const uint8_t*>(msg.data()), msg.size(), out.data());
    return out;
}

} // namespace bineye::bitsmixer::jwt
