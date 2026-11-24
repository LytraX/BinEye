// Item at (task 131; bitsmixer-lists.md 4): one item of a list by its index, negative from the end
// (Python's list[i]); past either end is an error with the numbers. The item is shared from the
// list's payload, not copied, and has the list's item type (a number item is a number value).
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_shape_item_at;

class ItemAt : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        list::Reader r(ctx.input(spec::inputs::in).rope());
        auto n = static_cast<int64_t>(r.count());
        int64_t i = p.index < 0 ? n + p.index : p.index;
        if (i < 0 || i >= n) {
            throw InputError(spec::errors::outOfRange,
                             {{"index", std::to_string(p.index)}, {"count", std::to_string(n)}});
        }
        ctx.out(spec::outputs::out).appendShared(r.itemRope(static_cast<uint64_t>(i)));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_shape_item_at, ItemAt)
