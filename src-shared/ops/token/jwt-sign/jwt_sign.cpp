// JWT Sign: a compact JWS (RFC 7515 7.1) of a JSON object payload, under one of RFC 7518's and
// RFC 8037's algorithms. The payload is written as given: its members in their order, each value's
// own text (Format JSON's minified layout), only the white space between tokens left out. The
// header is alg, then typ and kid when set, then the Header parameter's members in their order.
//
// The same inputs give the same token: HMAC, RSA PKCS #1 v1.5 and Ed25519 are deterministic,
// ECDSA's nonces are RFC 6979's, and RSA-PSS's salt is the Rnd parameter's first bytes (encoded
// here, jwt.h's pssSign), never drawn. iat is the payload's own, or set from the Time parameter.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../jwt.h"

#include <set>
#include <stdexcept>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::token_jwt_sign;

class JwtSign : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const jwt::Alg& a = jwt::kAlgs[static_cast<size_t>(p.alg)];
        const std::string payload = payloadText(ctx, p);
        const std::string header = headerText(p, a);
        const std::string signingInput = jwt::base64url(header) + "." + jwt::base64url(payload);
        auto keyBytes = hash::bytesOf(ctx.input(spec::inputs::key).rope());
        std::vector<uint8_t> sig;
        try {
            sig = sign(a, keyBytes, signingInput, p);
        } catch (...) {
            OPENSSL_cleanse(keyBytes.data(), keyBytes.size());
            throw;
        }
        OPENSSL_cleanse(keyBytes.data(), keyBytes.size());
        const std::string token = signingInput + "." + jwt::base64url(sig);
        ctx.out(spec::outputs::out)
            .write(reinterpret_cast<const uint8_t*>(token.data()), token.size());
    }

private:
    // The payload's JSON text: a record's, or a text's read as JSON first
    static std::string payloadText(OpContext& ctx, const spec::Params& p) {
        const Value& v = ctx.input(spec::inputs::in);
        Rope rec;
        if (ctx.inputType(spec::inputs::in) == ValueType::Text) {
            auto bytes = hash::bytesOf(v.rope());
            auto r = jwt::tryJsonRecord(ctx.store(), bytes, ctx.limits.outputBudget);
            if (!r) throw InputError(spec::errors::payloadNotJson);
            rec = *r;
        } else {
            rec = v.rope();
        }
        record::Reader r(rec);
        if (!r.valid() || record::markupFormat(r.format()) || r.root().kind != record::Kind::Object)
            throw InputError(spec::errors::payloadNotObject);
        const record::Item root = r.root();
        std::string out;
        try {
            if (p.iat == spec::Iat::keep) {
                jwt::writeItem(r, root, out);
                return out;
            }
            auto at = jwt::readTime(p.time);
            if (!at) throw InputError(spec::errors::emptyTime);
            // RFC 7519 4.1.6's NumericDate: whole seconds, the time's own rounded down
            const std::string iat = std::to_string(at->sec);
            bool set = false;
            out = "{";
            for (uint64_t k = 0; k < root.count; ++k) {
                const record::Item it = r.child(root, k);
                const std::string name = r.key(it);
                if (k) out += ',';
                out += record::jsonQuoted(name) + ":";
                if (name == "iat") {
                    out += iat;
                    set = true;
                } else {
                    jwt::writeItem(r, it, out);
                }
            }
            if (!set) out += std::string(root.count ? "," : "") + "\"iat\":" + iat;
            out += "}";
        } catch (const record::FormatError&) {
            throw InputError(spec::errors::payloadNotObject);
        }
        return out;
    }

    static std::string headerText(const spec::Params& p, const jwt::Alg& a) {
        std::string h = "{\"alg\":" + record::jsonQuoted(a.name);
        if (!p.typ.empty()) h += ",\"typ\":" + record::jsonQuoted(p.typ);
        if (!p.kid.empty()) h += ",\"kid\":" + record::jsonQuoted(p.kid);
        if (!jwt::trimmed(p.header).empty()) {
            record::JsonValue v;
            try {
                v = record::parseJsonValue(p.header, 64);
            } catch (const record::JsonValueError&) {
                throw InputError(spec::errors::headerNotObject);
            }
            if (!v.isObject()) throw InputError(spec::errors::headerNotObject);
            std::set<std::string> seen;
            for (const auto& m : v.members) {
                if (m.first == "alg") throw InputError(spec::errors::headerAlg);
                if (m.first == "typ" || m.first == "kid")
                    throw InputError(spec::errors::headerOwn, {{"name", m.first}});
                if (m.first == "b64") throw InputError(spec::errors::headerB64);
                if (!seen.insert(m.first).second)
                    throw InputError(spec::errors::headerTwice, {{"name", m.first}});
                h += "," + record::quotedKept(m.first) + ":";
                jwt::writeJson(m.second, h);
            }
        }
        h += "}";
        return h;
    }

    static std::vector<uint8_t> sign(const jwt::Alg& a, const std::vector<uint8_t>& keyBytes,
                                     const std::string& msg, const spec::Params& p) {
        jwt::KeyInput in = jwt::readKeyInput(keyBytes, jwt::KeyFormat::automatic, true);
        if (in.set) throw InputError(spec::errors::keySet);
        jwt::Key& k = *in.key;
        if (!jwt::fits(a, k) || (a.family == jwt::Family::pss && k.kind != jwt::KeyKind::rsa)) {
            throw InputError(spec::errors::keyNotFit,
                             {{"alg", a.name}, {"need", jwt::needs(a)}, {"key", jwt::describe(k)}});
        }
        if (a.family == jwt::Family::hmac) {
            // A key's text (a JWK of kty oct whose k holds one) or no bytes is no secret
            if (std::string is = jwt::secretIsKey(k.secret); !is.empty())
                throw InputError(spec::errors::keyNotFit,
                                 {{"alg", a.name}, {"need", jwt::needs(a)}, {"key", is}});
            if (jwt::secretIsEmpty(k.secret))
                throw InputError(spec::errors::keyEmpty, {{"alg", a.name}});
            return jwt::hmacOf(a, k.secret, msg);
        }
        if (!k.isPrivate) throw InputError(spec::errors::keyPublic, {{"alg", a.name}});
        switch (a.family) {
        case jwt::Family::pss:
            // Rnd's constraint holds it at 64 bytes while it shows (PS256, PS384, PS512)
            if (p.rnd.size() < a.hashLen)
                throw std::logic_error("Rnd is shorter than its constraint");
            return jwt::pssSign(a, k.pkey.get(), msg, p.rnd.data());
        case jwt::Family::ecdsa:
            return jwt::joseOfDer(jwt::evpSign(a, k.pkey.get(), msg), a.coord);
        default:
            return jwt::evpSign(a, k.pkey.get(), msg);
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(token_jwt_sign, JwtSign)
