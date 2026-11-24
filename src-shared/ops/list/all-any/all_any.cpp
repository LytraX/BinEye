// All / Any (task 133; bitsmixer-lists.md 4): whether every item of a list of bools is true, or
// one is. An empty list: All true, Any false. Taken whole, in steps; it stops at the first item
// that decides. The vectors are made by scripts/bitsmixer/math-rules-oracle.py (Python's all() and
// any()).
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"

#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_reduce_bools;

class AllAny : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!list_) {
            all_ = spec::readParams(ctx.params).by == spec::By::all;
            list_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::in).rope());
            result_ = all_;
        }
        for (uint64_t spent = 0; at_ < list_->count(); ++at_, spent += 17) {
            if (spent >= bytes) return false;
            if ((at_ & 4095) == 4095) ctx.checkCancel();
            list::Item it = list_->item(at_);
            uint8_t b = 0;
            if (it.length) list_->value().read(it.offset, 1, &b);
            // All: a false decides; Any: a true does
            if ((b != 0) != all_) {
                result_ = !all_;
                break;
            }
        }
        ctx.out(spec::outputs::out).put(result_ ? 1 : 0);
        return true;
    }

private:
    std::unique_ptr<list::Reader> list_;
    bool all_ = true, result_ = true;
    uint64_t at_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_reduce_bools, AllAny)
