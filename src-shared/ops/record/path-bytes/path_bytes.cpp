// Pin as raw bytes: the item's own bytes in the parsed input, as written (shared, no copy). An
// object or array a built record wrote about its input (Parse media's tags, gps) has no
// bytes there: its two bytes are the record's own `{}` or `[]`, past the root's range, so it's
// refused in words (notInInput), as the Tree view's "Its bytes" says.
// A Tree monitor's pin (UI.md, "Pins"): internal, the page adds it per pin. Its path must
// find one item of the record (record/select.h); `first` takes the first of several.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/select.h"

#include <map>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::record_path_bytes;

#include "record/pin_errors.inc"

void cancelCheck(void* ctx) {
    static_cast<OpContext*>(ctx)->checkCancel();
}

// An XML record's pin: its XPath's node or value
record::XmlPick pickedXml(OpContext& ctx, const record::Reader& r) {
    auto p = spec::readParams(ctx.params);
    xpath::EvalLimits lim;
    lim.check = cancelCheck;
    lim.checkArg = &ctx;
    return record::selectXml(r, p.path, p.first, lim);
}

// The one item the path finds
record::Item selected(OpContext& ctx, const record::Reader& r) {
    auto p = spec::readParams(ctx.params);
    if (!r.valid()) throw record::SelectError{"notRecord", {}};
    jsonpath::EvalLimits lim;
    lim.check = cancelCheck;
    lim.checkArg = &ctx;
    uint64_t index = 0;
    return record::selectOne(r, p.path, p.first, index, lim);
}

class PinBytes : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const Value& in = ctx.input(spec::inputs::in);
        record::Reader r(in.rope());
        try {
            // XML: the node's own bytes
            if (r.valid() && record::markupFormat(r.format())) {
                record::XmlPick pk = pickedXml(ctx, r);
                if (!pk.node || !pk.declared) record::xmlWrongKind(pk, "bytes (a node)");
                ctx.out(spec::outputs::out)
                    .appendShared(in.rope().slice(pk.item.offset, pk.item.offset + pk.item.length));
                return;
            }
            record::Item it = selected(ctx, r);
            const record::Item root = r.root();
            bool container = it.kind == record::Kind::Object || it.kind == record::Kind::Array;
            // A Fields record's every row has its range in the input, but a computed value's,
            // which is in the record's block
            bool past = r.format() == record::kFormatFields
                            ? it.offset + it.length > r.inputSize()
                            : container && it.offset + it.length > root.offset + root.length;
            if (past)
                throw InputError(spec::errors::notInInput, {{"found", record::kindName(it.kind)}});
            ctx.out(spec::outputs::out)
                .appendShared(in.rope().slice(it.offset, it.offset + it.length));
        } catch (const record::SelectError& e) {
            rethrow(e);
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(record_path_bytes, PinBytes)
