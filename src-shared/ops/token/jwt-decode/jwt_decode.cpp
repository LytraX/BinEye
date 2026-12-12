// JWT Decode: a compact JWS (RFC 7515 7.1, RFC 7519) read into its parts, the signature never
// checked (JWT Verify does that). The header as a record (it must be a JSON object), the payload
// as a record when it's JSON (a payload that isn't, with a cty, fails that output alone: its bytes
// are in Payload bytes), the signature's bytes, and the signing input (header.payload as written,
// for an HMAC recomputed by hand). An unsecured token (alg none) reads as any other.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../jwt.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::token_jwt_decode;

class JwtDecode : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const Rope& in = ctx.input(spec::inputs::in).rope();
        std::string text(static_cast<size_t>(in.size()), '\0');
        if (!text.empty()) in.read(0, text.size(), reinterpret_cast<uint8_t*>(text.data()));
        jwt::Refusal why;
        auto token = jwt::split(text, why);
        if (!token) throw InputError({why.id, false}, std::move(why.values));
        const uint64_t budget = ctx.limits.outputBudget;
        auto header = jwt::tryJsonRecord(ctx.store(), token->header, budget);
        if (!header || !jwt::Members(*header).object())
            throw InputError(spec::errors::headerNotObject);
        ctx.out(spec::outputs::header).appendShared(*header);
        if (auto payload = jwt::tryJsonRecord(ctx.store(), token->payload, budget))
            ctx.out(spec::outputs::payload).appendShared(*payload);
        else
            ctx.failOutput(spec::outputs::payload, InputError(spec::errors::payloadNotJson));
        ctx.out(spec::outputs::payloadBytes).write(token->payload.data(), token->payload.size());
        ctx.out(spec::outputs::signature).write(token->signature.data(), token->signature.size());
        ctx.out(spec::outputs::signingInput)
            .write(reinterpret_cast<const uint8_t*>(token->signingInput.data()),
                   token->signingInput.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(token_jwt_decode, JwtDecode)
