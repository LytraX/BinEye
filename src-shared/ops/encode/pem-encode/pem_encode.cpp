// PEM encode (ENGINE.md, "Keys and certificates"): bytes as a PEM block, lines of 64 characters
// with LF line ends (pki/pem.h).
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "pki/pem.h"

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_pem_encode;

class PemEncode : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        if (!pki::plainLabel(p.label))
            throw InputError(spec::errors::badLabel, {{"label", p.label}});
        const Rope& in = ctx.input(spec::inputs::in).rope();
        std::vector<uint8_t> bytes(static_cast<size_t>(in.size()));
        if (!bytes.empty()) in.read(0, bytes.size(), bytes.data());
        std::string text = pki::encode(p.label, bytes.data(), bytes.size());
        ctx.out(spec::outputs::out)
            .write(reinterpret_cast<const uint8_t*>(text.data()), text.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_pem_encode, PemEncode)
