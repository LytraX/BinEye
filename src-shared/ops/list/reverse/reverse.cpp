// Reverse list (task 131; bitsmixer-lists.md 4): the items in the other order. No item is copied:
// the list shares its input's payload, and only the index is new. A whole op in steps: about
// `bytes` / 16 items a step.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"

#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_shape_reverse;

class ReverseList : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!list_) {
            list_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::in).rope());
            left_ = list_->count();
            ChunkSink& out = ctx.out(spec::outputs::out);
            out.appendShared(list_->value().slice(0, list_->info().indexOffset));
            builder_ = std::make_unique<list::Builder>(ctx.store(), out, list_->itemType(),
                                                       list_->info().flags);
        }
        for (uint64_t spent = 0; left_; --left_, spent += list::kEntry) {
            if (spent >= bytes) return false;
            if ((left_ & 4095) == 0) ctx.checkCancel();
            list::Item it = list_->item(left_ - 1);
            builder_->add(it.offset, it.length);
        }
        builder_->finish();
        return true;
    }

private:
    std::unique_ptr<list::Reader> list_;
    std::unique_ptr<list::Builder> builder_;
    uint64_t left_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_shape_reverse, ReverseList)
