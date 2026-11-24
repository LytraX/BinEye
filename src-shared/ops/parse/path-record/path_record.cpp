// Pin as a tree: an object's or an array's sub-tree, as a record of its own (its bytes shared).
// A Tree monitor's pin (task 120; UI.md, "Pins"): internal, the page adds it per pin. Its path must
// find one item of the record (record/select.h); `first` takes the first of several.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/select.h"

#include <map>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_path_record;

#include "record/pin_errors.inc"

void cancelCheck(void* ctx) {
    static_cast<OpContext*>(ctx)->checkCancel();
}

[[noreturn]] void wrongKind(const record::Item& it, const char* want) {
    throw record::SelectError{"wrongKind", {{"found", record::kindName(it.kind)}, {"want", want}}};
}

class PinRecord : public WholeOp {
public:
    void run(OpContext& ctx) override {
        record::Reader r(ctx.input(spec::inputs::in).rope());
        try {
            auto p = spec::readParams(ctx.params);
            if (!r.valid()) throw record::SelectError{"notRecord", {}};
            // XML (task 125): an element's subtree
            if (record::markupFormat(r.format())) {
                xpath::EvalLimits xl;
                xl.check = cancelCheck;
                xl.checkArg = &ctx;
                record::XmlPick pk = record::selectXml(r, p.path, p.first, xl);
                if (!pk.node || !pk.item.container())
                    record::xmlWrongKind(pk, "a tree (an element)");
                record::writeSubRecord(r, pk.item, ctx.out(spec::outputs::out));
                return;
            }
            jsonpath::EvalLimits lim;
            lim.check = cancelCheck;
            lim.checkArg = &ctx;
            uint64_t index = 0;
            record::Item it = record::selectOne(r, p.path, p.first, index, lim);
            if (!it.container()) wrongKind(it, "a tree (an object or an array)");
            record::writeSubRecord(r, index, ctx.out(spec::outputs::out));
        } catch (const record::SelectError& e) {
            rethrow(e);
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_path_record, PinRecord)
