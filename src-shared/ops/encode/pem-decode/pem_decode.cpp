// PEM decode (ENGINE.md, "Keys and certificates"): one block of a PEM text, its bytes and its
// label. pki/pem.h reads the blocks; an encrypted private key is refused, never decrypted.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "pki/pem.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_pem_decode;

class PemDecode : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Rope& in = ctx.input(spec::inputs::in).rope();
        std::string text(static_cast<size_t>(in.size()), '\0');
        if (!text.empty()) in.read(0, text.size(), reinterpret_cast<uint8_t*>(text.data()));
        try {
            auto blocks = pki::blocks(text);
            if (static_cast<uint64_t>(p.block) > blocks.size())
                throw InputError(spec::errors::noBlock, {{"block", std::to_string(p.block)},
                                                         {"count", std::to_string(blocks.size())}});
            const pki::Block& b = blocks[static_cast<size_t>(p.block - 1)];
            std::vector<uint8_t> der = pki::decode(text, b);
            ctx.out(spec::outputs::out).write(der.data(), der.size());
            ctx.out(spec::outputs::label)
                .write(reinterpret_cast<const uint8_t*>(b.label.data()), b.label.size());
        } catch (const pki::PkiError& e) {
            pki::refuse(e);
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_pem_decode, PemDecode)
