// Last (task 131; bitsmixer-lists.md 4): a list's last item, shared from its payload; an empty list
// is an error.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_shape_last;

class Last : public WholeOp {
public:
    void run(OpContext& ctx) override {
        list::Reader r(ctx.input(spec::inputs::in).rope());
        if (!r.count()) throw InputError(spec::errors::empty);
        ctx.out(spec::outputs::out).appendShared(r.itemRope(r.count() - 1));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_shape_last, Last)
