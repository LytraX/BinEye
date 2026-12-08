// PEM decode (ENGINE.md, "Keys and certificates"): one block of a PEM text, its bytes and its
// label, and every block as two lists, Blocks and Labels. pki/pem.h reads the blocks; an encrypted
// private key is refused, never decrypted.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "pki/pem.h"

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_pem_decode;

InputError asError(const pki::PkiError& e) {
    std::vector<ErrorValue> values;
    for (const auto& [name, value] : e.values) values.push_back({name, value});
    return InputError(ErrorId{e.why, false}, std::move(values));
}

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
            writeLabels(ctx, blocks);
            writeBlocks(ctx, text, blocks);
        } catch (const pki::PkiError& e) {
            pki::refuse(e);
        }
    }

private:
    static void writeLabels(OpContext& ctx, const std::vector<pki::Block>& blocks) {
        ChunkSink& out = ctx.out(spec::outputs::labels);
        list::Builder list(ctx.store(), out, ValueType::Text);
        for (const auto& b : blocks) {
            uint64_t at = out.written();
            out.write(reinterpret_cast<const uint8_t*>(b.label.data()), b.label.size());
            list.add(at, b.label.size());
        }
        list.finish();
    }

    // Every block's bytes; a block that can't be read (another than the picked one, an encrypted
    // key in a bundle) fails Blocks alone, with that block's words, and the other outputs stay
    static void writeBlocks(OpContext& ctx, const std::string& text,
                            const std::vector<pki::Block>& blocks) {
        std::vector<std::vector<uint8_t>> all;
        all.reserve(blocks.size());
        for (const auto& b : blocks) {
            try {
                all.push_back(pki::decode(text, b));
            } catch (const pki::PkiError& e) {
                ctx.failOutput(spec::outputs::blocks, asError(e));
                return;
            }
        }
        ChunkSink& out = ctx.out(spec::outputs::blocks);
        list::Builder list(ctx.store(), out, ValueType::Bytes);
        for (const auto& der : all) {
            uint64_t at = out.written();
            out.write(der.data(), der.size());
            list.add(at, der.size());
        }
        list.finish();
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_pem_decode, PemDecode)
