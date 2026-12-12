// OID encode (ENGINE.md, "Keys and certificates"): dotted text to DER content bytes, with the tag
// and length when asked (pki/oid.h).
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "pki/oid.h"

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_oid_encode;

class OidEncode : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Rope& in = ctx.input(spec::inputs::in).rope();
        std::string text(static_cast<size_t>(in.size()), '\0');
        if (!text.empty()) in.read(0, text.size(), reinterpret_cast<uint8_t*>(text.data()));
        std::vector<uint8_t> content;
        try {
            content = pki::oidEncode(text);
        } catch (const pki::PkiError& e) {
            pki::refuse(e);
        }
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (p.withTag) {
            const uint8_t tag = 0x06;
            out.write(&tag, 1);
            std::vector<uint8_t> len = pki::derLength(content.size());
            out.write(len.data(), len.size());
        }
        out.write(content.data(), content.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_oid_encode, OidEncode)
