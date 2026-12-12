// PEM encode (ENGINE.md, "Keys and certificates"): bytes as PEM blocks, lines of 64 characters
// with LF or CR LF line ends (pki/pem.h). Bytes is one block or a list of blocks; the label is
// typed, or wired from a port (PEM decode's Label or Labels), which wins over the typed one: one
// label for every block, or a list of labels paired with the blocks in order.
#include "bm_ops_gen.h"
#include "engine/list.h"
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
        const bool crlf = p.lineEnds == spec::LineEnds::crlf;
        const Rope& in = ctx.input(spec::inputs::in).rope();
        const Rope* labelList = ctx.params.wiredList("label");
        const bool wired = ctx.params.wired("label");

        // The labels: one for every block, or a list paired with the blocks
        std::vector<std::string> labels;
        if (labelList) {
            list::Reader r(*labelList);
            if (r.count() > 0 && r.itemType() != ValueType::Text)
                throw InputError(spec::errors::labelItemType,
                                 {{"position", "1"}, {"type", valueTypeName(r.itemType())}});
            for (uint64_t i = 0; i < r.count(); ++i) {
                ctx.checkCancel();
                auto b = r.itemBytes(i);
                labels.emplace_back(b.begin(), b.end());
                if (!pki::plainLabel(labels.back()))
                    throw InputError(
                        spec::errors::badLabelItem,
                        {{"position", std::to_string(i + 1)}, {"label", labels.back()}});
            }
        } else if (!pki::plainLabel(p.label)) {
            // The same rule either way; the words say where the label came from
            throw InputError(wired ? spec::errors::badLabelWired : spec::errors::badLabel,
                             {{"label", p.label}});
        }

        std::string text;
        if (ctx.inputType(spec::inputs::in) == ValueType::List) {
            list::Reader r(in);
            if (r.count() > 0 && r.itemType() != ValueType::Bytes)
                throw InputError(spec::errors::bytesItemType,
                                 {{"position", "1"}, {"type", valueTypeName(r.itemType())}});
            if (labelList && labels.size() != r.count())
                throw InputError(spec::errors::countMismatch,
                                 {{"blocks", std::to_string(r.count())},
                                  {"labels", std::to_string(labels.size())}});
            for (uint64_t i = 0; i < r.count(); ++i) {
                ctx.checkCancel();
                std::vector<uint8_t> der = r.itemBytes(i);
                text += pki::encode(labelList ? labels[i] : p.label, der.data(), der.size(), crlf);
            }
        } else {
            // One block: a list of labels would have to guess which one
            if (labelList)
                throw InputError(spec::errors::labelsForOne,
                                 {{"labels", std::to_string(labels.size())}});
            std::vector<uint8_t> bytes(static_cast<size_t>(in.size()));
            if (!bytes.empty()) in.read(0, bytes.size(), bytes.data());
            text = pki::encode(p.label, bytes.data(), bytes.size(), crlf);
        }
        ctx.out(spec::outputs::out)
            .write(reinterpret_cast<const uint8_t*>(text.data()), text.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_pem_encode, PemEncode)
