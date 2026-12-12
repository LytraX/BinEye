// JWT Verify: a compact JWS's signature (RFC 7515 5.2) under a key, and its claims (RFC 7519 4.1)
// against the given values. Out: Valid, true only when the signature and every check that ran
// pass; Reason in words (the failures, then notes such as "time not checked"); the header and
// payload records as JWT Decode gives them; and Checks, a record of each check's result and the
// values it compared.
//
// - The algorithm (RFC 8725 3.1, 3.2): the header's alg is taken only when it fits the key (HS*
//   only with a secret that isn't empty, white space, a PEM or a JWK, RS* and PS* with RSA, ES256
//   with P-256, ES384 with P-384, ES512 with P-521, ES256K with secp256k1, EdDSA with Ed25519), or
//   only the one fixed by the Algorithm parameter. alg none never verifies. Keys in the header
//   (jwk, jku, x5u, x5c) are never used, and nothing is fetched.
// - crit (RFC 7515 4.1.11): a name these ops don't implement fails the token; b64 false (RFC 7797)
//   is refused.
// - A key that can't be read (a broken PEM, a JWK with bad values) is the node's error; a key that
//   doesn't fit the token, or a JWK Set with no key or several for it, is a token that doesn't
//   verify.
// - Claims: exp and nbf against the Time parameter (none given: not checked) with a leeway; iss,
//   aud (a string, or a list that holds the value) and sub against their parameters; Required's
//   names present. A claim named twice fails its check.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../jwt.h"

#include <set>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::token_jwt_verify;

using jwt::Instant;

// A quoted value for a detail: at most 100 characters
std::string quoted(const std::string& s) {
    constexpr size_t kMax = 100;
    if (s.size() <= kMax) return "\"" + s + "\"";
    size_t cut = kMax;
    while (cut && (static_cast<uint8_t>(s[cut]) & 0xC0) == 0x80) --cut;
    return "\"" + s.substr(0, cut) + "…\"";
}

struct Check {
    std::string name, result, detail;
};

class JwtVerify : public WholeOp {
public:
    void run(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        auto keyBytes = hash::bytesOf(ctx.input(spec::inputs::key).rope());
        jwt::KeyInput keyIn;
        try {
            keyIn = jwt::readKeyInput(keyBytes, format(), false);
        } catch (...) {
            OPENSSL_cleanse(keyBytes.data(), keyBytes.size());
            throw;
        }
        OPENSSL_cleanse(keyBytes.data(), keyBytes.size());
        now_ = jwt::readTime(p_.time);
        const Rope& in = ctx.input(spec::inputs::in).rope();
        std::string text(static_cast<size_t>(in.size()), '\0');
        if (!text.empty()) in.read(0, text.size(), reinterpret_cast<uint8_t*>(text.data()));

        const uint64_t budget = ctx.limits.outputBudget;
        jwt::Refusal why;
        auto token = jwt::split(text, why);
        std::optional<Rope> header;
        if (token) {
            header = jwt::tryJsonRecord(ctx.store(), token->header, budget);
            if (!header || !jwt::Members(*header).object()) {
                why = {"headerNotObject", {}, "the header isn't a JSON object"};
                token.reset();
                header.reset();
            }
        }
        if (!token) {
            InputError e({why.id, false}, why.values);
            ctx.failOutput(spec::outputs::header, e);
            ctx.failOutput(spec::outputs::payload, e);
            add("signature", "failed", why.words);
            for (const char* n : {"exp", "nbf", "iss", "aud", "sub", "required"})
                add(n, "not checked", "the token can't be read");
        } else {
            ctx.out(spec::outputs::header).appendShared(*header);
            auto payload = jwt::tryJsonRecord(ctx.store(), token->payload, budget);
            if (payload)
                ctx.out(spec::outputs::payload).appendShared(*payload);
            else
                ctx.failOutput(spec::outputs::payload, InputError(spec::errors::payloadNotJson));
            jwt::Members h(*header);
            signature(h, *token, keyIn);
            std::optional<jwt::Members> pm;
            if (payload) pm.emplace(*payload);
            claims(pm ? &*pm : nullptr);
        }
        if (!now_) notes_.push_back("time not checked");

        bool valid = true;
        std::string reason;
        for (const auto& c : checks_) {
            if (c.result != "failed") continue;
            valid = false;
            if (!reason.empty()) reason += "; ";
            reason += c.name == "signature" ? c.detail : c.name + ": " + c.detail;
        }
        for (const auto& n : notes_) {
            if (!reason.empty()) reason += "; ";
            reason += n;
        }
        ctx.out(spec::outputs::valid).put(valid ? 1 : 0);
        ctx.out(spec::outputs::reason)
            .write(reinterpret_cast<const uint8_t*>(reason.data()), reason.size());
        std::string json = "{";
        for (size_t i = 0; i < checks_.size(); ++i) {
            if (i) json += ',';
            json += record::jsonQuoted(checks_[i].name) +
                    ":{\"result\":" + record::jsonQuoted(checks_[i].result) +
                    ",\"detail\":" + record::jsonQuoted(checks_[i].detail) + "}";
        }
        json += "}";
        ctx.out(spec::outputs::checks).appendShared(jwt::jsonRecord(ctx.store(), json, budget));
    }

private:
    jwt::KeyFormat format() const {
        switch (p_.keyFormat) {
        case spec::KeyFormat::secret:
            return jwt::KeyFormat::secret;
        case spec::KeyFormat::pem:
            return jwt::KeyFormat::pem;
        case spec::KeyFormat::jwk:
            return jwt::KeyFormat::jwk;
        default:
            return jwt::KeyFormat::automatic;
        }
    }

    void add(std::string name, std::string result, std::string detail) {
        checks_.push_back({std::move(name), std::move(result), std::move(detail)});
    }

    // ---- the signature --------------------------------------------------------------------

    void signature(const jwt::Members& h, const jwt::Token& t, jwt::KeyInput& keyIn) {
        std::string ignored;
        for (const char* n : {"jwk", "jku", "x5u", "x5c", "x5t", "x5t#S256"}) {
            if (h.count(n)) ignored += (ignored.empty() ? "" : ", ") + std::string(n);
        }
        std::string detail = signatureDetail(h, t, keyIn, passed_);
        if (!ignored.empty()) detail += " (the header's " + ignored + " isn't used)";
        add("signature", passed_ ? "passed" : "failed", detail);
    }

    // The signature's check in words; `ok` set when it verifies
    std::string signatureDetail(const jwt::Members& h, const jwt::Token& t, jwt::KeyInput& keyIn,
                                bool& ok) {
        ok = false;
        std::set<std::string> seen;
        std::string twice;
        h.each([&](const record::Item& it) {
            std::string k = h.reader().key(it);
            if (!seen.insert(k).second && twice.empty()) twice = k;
        });
        if (!twice.empty()) return "the header names " + quoted(twice) + " twice";
        auto algName = h.string("alg");
        if (!algName)
            return h.count("alg") ? "the header's alg isn't a string" : "the header has no alg";
        if (*algName == "none") return "an unsecured token (alg none)";
        const jwt::Alg* a = jwt::algNamed(*algName);
        if (!a) return "the header's alg " + quoted(*algName) + " isn't one this node verifies";
        if (p_.alg != spec::Alg::byKey) {
            const jwt::Alg& want = jwt::kAlgs[static_cast<size_t>(p_.alg) - 1];
            if (a != &want)
                return "the header's alg is " + std::string(a->name) + "; this node verifies " +
                       want.name + " only";
        }
        if (std::string c = crit(h); !c.empty()) return c;

        // The key: the input's, or the JWK Set's for this token
        jwt::Key picked;
        jwt::Key* key = nullptr;
        if (keyIn.set) {
            std::string why = pick(*keyIn.set, h, *a, picked);
            if (!why.empty()) return why;
            key = &picked;
        } else {
            key = &*keyIn.key;
            if (key->use == "enc") return "the key is for encryption (use: enc)";
            if (!key->alg.empty() && key->alg != a->name)
                return "the key is for " + key->alg + "; the token's alg is " + a->name;
        }
        // Under every key format: a secret that is a key's text, or nothing, never checks an HS*
        // token
        if (a->family == jwt::Family::hmac && key->kind == jwt::KeyKind::secret) {
            if (std::string is = jwt::secretIsKey(key->secret); !is.empty())
                return jwt::article(a->name) + " token needs a secret; the key is " + is;
            if (jwt::secretIsEmpty(key->secret))
                return jwt::article(a->name) + " token needs a secret; the key is empty";
        }
        if (!jwt::fits(*a, *key))
            return jwt::article(a->name) + " token needs " + jwt::needs(*a) + "; the key is " +
                   jwt::describe(*key);

        std::string with = std::string(a->name) + " with " + jwt::describe(*key);
        if (key->fromSet && !key->kid.empty()) with += ", kid " + quoted(key->kid) + " of the set";
        switch (a->family) {
        case jwt::Family::hmac: {
            if (key->secret.size() < a->hashLen) {
                notes_.push_back("the secret is " + std::to_string(key->secret.size()) +
                                 " bytes, shorter than the hash's " + std::to_string(a->hashLen) +
                                 " (RFC 7518 3.2)");
            }
            auto mac = jwt::hmacOf(*a, key->secret, t.signingInput);
            ok = t.signature.size() == mac.size() &&
                 CRYPTO_memcmp(t.signature.data(), mac.data(), mac.size()) == 0;
            break;
        }
        case jwt::Family::rsa:
        case jwt::Family::pss: {
            if (key->bits < 2048) {
                notes_.push_back("the RSA key is " + std::to_string(key->bits) +
                                 " bits, under 2048 (RFC 7518 3.3)");
            }
            auto r = jwt::evpVerifies(*a, key->pkey.get(), t.signingInput, t.signature);
            if (!r) return "the key can't verify " + std::string(a->name);
            ok = *r;
            break;
        }
        case jwt::Family::ecdsa: {
            if (t.signature.size() != 2 * a->coord) {
                return "the signature is " + std::to_string(t.signature.size()) + " bytes; " +
                       a->name + "'s is " + std::to_string(2 * a->coord) + " (r and s, " +
                       std::to_string(a->coord) + " bytes each, RFC 7518 3.4)";
            }
            if (!jwt::inRange(t.signature.data(), *a) ||
                !jwt::inRange(t.signature.data() + a->coord, *a))
                return "the signature's r or s is zero or not below the curve's order";
            auto r = jwt::evpVerifies(*a, key->pkey.get(), t.signingInput,
                                      jwt::derOfJose(t.signature, a->coord));
            if (!r) return "the key can't verify " + std::string(a->name);
            ok = *r;
            break;
        }
        case jwt::Family::eddsa: {
            if (t.signature.size() != 64) {
                return "the signature is " + std::to_string(t.signature.size()) +
                       " bytes; an Ed25519 signature is 64";
            }
            auto r = jwt::evpVerifies(*a, key->pkey.get(), t.signingInput, t.signature);
            if (!r) return "the key can't verify EdDSA";
            ok = *r;
            break;
        }
        }
        if (!ok) return "the signature doesn't verify: another key, or a changed token";
        return with;
    }

    // RFC 7515 4.1.11's crit and RFC 7797's b64: empty when the token passes them
    std::string crit(const jwt::Members& h) {
        static const std::set<std::string> registered = {
            "alg", "jku", "jwk", "kid", "x5u", "x5c", "x5t", "x5t#S256", "typ", "cty", "crit"};
        if (auto c = h.find("crit")) {
            const record::Reader& r = h.reader();
            if (c->kind != record::Kind::Array || c->count == 0)
                return "the header's crit isn't a list of extension names";
            for (uint64_t k = 0; k < c->count; ++k) {
                record::Item it = r.child(*c, k);
                if (it.kind != record::Kind::String)
                    return "the header's crit isn't a list of extension names";
                std::string name = r.text(it);
                if (registered.count(name))
                    return "the header's crit lists " + quoted(name) + ", a name RFC 7515 defines";
                if (!h.count(name))
                    return "the header's crit lists " + quoted(name) +
                           ", which the header doesn't have";
                if (name != "b64")
                    return "the header's crit lists " + quoted(name) +
                           ", an extension this node doesn't implement";
            }
        }
        if (auto b = h.find("b64")) {
            if (b->kind == record::Kind::False)
                return "unencoded payloads (b64: false) aren't supported";
            if (b->kind != record::Kind::True) return "the header's b64 isn't true or false";
        }
        return {};
    }

    // The JWK Set's key for this token: by kid when the header has one, else the one key whose
    // type fits the algorithm. Keys for encryption (use: enc) are skipped, and a key whose own alg
    // is another isn't picked. Empty when one was found (in `out`), else why not
    std::string pick(const record::JsonValue& set, const jwt::Members& h, const jwt::Alg& a,
                     jwt::Key& out) {
        std::optional<std::string> kid;
        if (h.count("kid")) {
            kid = h.string("kid");
            if (!kid) return "the header's kid isn't a string";
        }
        const record::JsonValue* keys = set.find("keys");
        std::vector<const record::JsonValue*> named, fitting;
        std::string otherKind;
        for (const auto& v : keys->items) {
            if (!v.isObject() || jwt::jwkString(v, "use") == "enc") continue;
            if (kid && jwt::jwkString(v, "kid") != *kid) continue;
            named.push_back(&v);
            auto kind = jwt::jwkKind(v, false);
            std::string keyAlg = jwt::jwkString(v, "alg");
            jwt::Key probe;
            if (kind) {
                probe.kind = kind->kind;
                probe.group = kind->group;
            }
            if (kind && jwt::fits(a, probe) && (keyAlg.empty() || keyAlg == a.name)) {
                fitting.push_back(&v);
            } else if (otherKind.empty()) {
                if (!kind) {
                    otherKind = "a key of kty " + quoted(jwt::jwkString(v, "kty")) +
                                (jwt::jwkString(v, "crv").empty()
                                     ? ""
                                     : ", crv " + quoted(jwt::jwkString(v, "crv")));
                } else if (kind && jwt::fits(a, probe)) {
                    otherKind = "a key for " + keyAlg;
                } else {
                    otherKind = kindWords(probe);
                }
            }
        }
        if (kid) {
            if (named.empty()) return "no key in the set has kid " + quoted(*kid);
            if (fitting.empty())
                return "the key with kid " + quoted(*kid) + " is " + otherKind + "; " + a.name +
                       " needs " + jwt::needs(a);
            if (fitting.size() > 1)
                return "several keys in the set have kid " + quoted(*kid) + " and fit " + a.name;
        } else {
            if (fitting.empty())
                return std::string("no key in the set fits ") + a.name + " (it needs " +
                       jwt::needs(a) + ")";
            if (fitting.size() > 1) return "several keys match; the token has no kid";
        }
        out = jwt::keyFromJwk(*fitting.front(), false);
        out.fromSet = true;
        return {};
    }

    // A JWK's kind in words, without its size (its key isn't made)
    static std::string kindWords(const jwt::Key& k) {
        switch (k.kind) {
        case jwt::KeyKind::secret:
            return "a secret (kty oct)";
        case jwt::KeyKind::rsa:
            return "an RSA key";
        case jwt::KeyKind::ec:
            return "an EC " + jwt::crvOf(k.group) + " key";
        case jwt::KeyKind::ed25519:
            return "an Ed25519 key";
        default:
            return "another kind of key";
        }
    }

    // ---- the claims -----------------------------------------------------------------------

    // The payload's one member of the name, or why the check fails or doesn't run
    struct Claim {
        std::optional<record::Item> item;
        std::string result, detail; // set when there's no item to check
    };
    Claim claim(const jwt::Members* pm, const std::string& name) {
        Claim c;
        if (!pm || !pm->object()) {
            c.result = "failed";
            c.detail = "the payload isn't a JSON object";
            return c;
        }
        int n = pm->count(name);
        if (n == 0) {
            c.result = "not present";
            c.detail = "the token has no " + name;
        } else if (n > 1) {
            c.result = "failed";
            c.detail = name + " is in the payload twice";
        } else {
            c.item = pm->find(name);
        }
        return c;
    }

    std::string leewayWords() const { return std::to_string(p_.leeway) + " s"; }

    void claims(const jwt::Members* pm) {
        // exp and nbf (RFC 7519 4.1.4, 4.1.5), with the leeway on either side
        for (const std::string name : {"exp", "nbf"}) {
            if (!now_) {
                add(name, "not checked", "no time given");
                continue;
            }
            Claim c = claim(pm, name);
            if (!c.item) {
                add(name, c.result == "not present" ? "not checked" : c.result, c.detail);
                continue;
            }
            if (c.item->kind != record::Kind::Number) {
                add(name, "failed", name + " isn't a number");
                continue;
            }
            Instant at = jwt::numericDate(pm->reader().numberText(*c.item));
            Instant now = *now_;
            std::string iso = jwt::isoOf(at);
            std::string span = jwt::spanWords(at, now);
            if (name == "exp") {
                Instant last{at.sec + p_.leeway, at.nano};
                if (now < at) {
                    add(name, "passed", "expires " + iso + ", " + span + " after the time checked");
                } else if (now < last) {
                    add(name, "passed",
                        "expired " + iso + ", " + span +
                            " before the time checked, within the leeway of " + leewayWords());
                } else {
                    add(name, "failed",
                        "expired " + iso + ", " +
                            (now == at ? "at the time checked"
                                       : span + " before the time checked"));
                }
            } else {
                Instant first{at.sec - p_.leeway, at.nano};
                if (!(now < at)) {
                    add(name, "passed",
                        "valid from " + iso + ", " +
                            (now == at ? "the time checked" : span + " before the time checked"));
                } else if (!(now < first)) {
                    add(name, "passed",
                        "valid from " + iso + ", " + span +
                            " after the time checked, within the leeway of " + leewayWords());
                } else {
                    add(name, "failed",
                        "not valid before " + iso + ", " + span + " after the time checked");
                }
            }
        }
        // iss and sub: a string, the same (RFC 7519 4.1.1, 4.1.2)
        stringClaim(pm, "iss", p_.issuer, "no issuer given");
        audience(pm);
        stringClaim(pm, "sub", p_.subject, "no subject given");
        required(pm);
    }

    void stringClaim(const jwt::Members* pm, const std::string& name, const std::string& want,
                     const char* none) {
        if (want.empty()) {
            add(name, "not checked", none);
            return;
        }
        Claim c = claim(pm, name);
        if (!c.item) {
            add(name, "failed", c.detail);
            return;
        }
        if (c.item->kind != record::Kind::String) {
            add(name, "failed", name + " isn't a string");
            return;
        }
        std::string got = pm->reader().text(*c.item);
        if (got == want)
            add(name, "passed", name + " is " + quoted(got));
        else
            add(name, "failed", name + " is " + quoted(got) + ", not " + quoted(want));
    }

    // aud (RFC 7519 4.1.3): a string, or a list of strings that holds the value
    void audience(const jwt::Members* pm) {
        const std::string& want = p_.audience;
        if (want.empty()) {
            add("aud", "not checked", "no audience given");
            return;
        }
        Claim c = claim(pm, "aud");
        if (!c.item) {
            add("aud", "failed", c.detail);
            return;
        }
        const record::Reader& r = pm->reader();
        if (c.item->kind == record::Kind::String) {
            std::string got = r.text(*c.item);
            if (got == want)
                add("aud", "passed", "aud is " + quoted(got));
            else
                add("aud", "failed", "aud is " + quoted(got) + ", not " + quoted(want));
            return;
        }
        if (c.item->kind == record::Kind::Array) {
            std::string list;
            bool holds = false, strings = true;
            for (uint64_t k = 0; k < c.item->count; ++k) {
                record::Item it = r.child(*c.item, k);
                if (it.kind != record::Kind::String) {
                    strings = false;
                    continue;
                }
                std::string s = r.text(it);
                holds = holds || s == want;
                if (list.size() < 200) list += (list.empty() ? "" : ", ") + quoted(s);
            }
            if (!strings) {
                add("aud", "failed", "aud isn't a string or a list of strings");
            } else if (holds) {
                add("aud", "passed", "aud holds " + quoted(want));
            } else {
                add("aud", "failed", "aud [" + list + "] doesn't hold " + quoted(want));
            }
            return;
        }
        add("aud", "failed", "aud isn't a string or a list of strings");
    }

    // The names in Required, separated by commas, each present
    void required(const jwt::Members* pm) {
        std::vector<std::string> names;
        std::string_view s = p_.required;
        while (!s.empty()) {
            size_t comma = s.find(',');
            std::string_view n = jwt::trimmed(s.substr(0, comma));
            if (!n.empty()) names.emplace_back(n);
            if (comma == std::string_view::npos) break;
            s.remove_prefix(comma + 1);
        }
        if (names.empty()) {
            add("required", "not checked", "none required");
            return;
        }
        if (!pm || !pm->object()) {
            add("required", "failed", "the payload isn't a JSON object");
            return;
        }
        std::string missing, all;
        for (const auto& n : names) {
            all += (all.empty() ? "" : ", ") + n;
            if (!pm->count(n)) missing += (missing.empty() ? "" : ", ") + n;
        }
        if (missing.empty())
            add("required", "passed", "all present: " + all);
        else
            add("required", "failed", "missing: " + missing);
    }

    spec::Params p_;
    std::optional<Instant> now_;
    std::vector<Check> checks_;
    std::vector<std::string> notes_;
    bool passed_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(token_jwt_verify, JwtVerify)
