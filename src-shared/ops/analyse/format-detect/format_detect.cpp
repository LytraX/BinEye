#include "bm_ops_gen.h"
#include "compress/codec.h"
#include "detect/detect.h"
#include "engine/op.h"
#include "record/tree_record.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::analyse_format_detect;

class DetectFormat : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const Rope& input = ctx.input(spec::inputs::in).rope();
        const auto result = detect::detect(input);
        record::TreeRecord tree(ctx.store(), input, ctx.limits.outputBudget);
        record::TreeBuilder out(tree);
        out.beginRoot(0, input.size());
        out.boolean("complete", result.complete);
        out.boolean("found", !result.matches.empty());
        if (result.matches.empty()) {
            uint8_t head[8];
            auto n = input.read(0, sizeof head, head);
            out.string("message", "No format found");
            out.string("head", compress::headHex(head, n));
        }
        out.beginArray("matches");
        for (const auto& match : result.matches) {
            out.objectAt(match.offset, match.length);
            out.string("id", match.id);
            out.string("title", match.title);
            out.string("family", detect::word(match.family));
            out.string("strength", detect::word(match.strength));
            out.string("confirmation", detect::word(match.confirmation));
            out.beginArray("chain");
            for (const auto& parent : match.chain) out.string("", parent);
            out.end();
            out.number("offset", match.offset);
            out.number("length", match.length);
            if (!match.byteOrder.empty()) out.string("byteOrder", match.byteOrder);
            if (!match.objectType.empty()) out.string("objectType", match.objectType);
            out.end();
        }
        out.end();
        out.end();
        tree.finish(ctx.out(spec::outputs::matches), out.item());
        if (!result.matches.empty()) {
            const auto& id = result.matches.front().id;
            ctx.out(spec::outputs::format)
                .write(reinterpret_cast<const uint8_t*>(id.data()), id.size());
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(analyse_format_detect, DetectFormat)
