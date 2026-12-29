// Slice list (bitsmixer-lists.md 4): the items [start, end), or every step-th of them, as Python's
// list[start:end:step] takes them: a negative index counts from the end, and one past either end is
// clamped there, so a range that holds nothing is an empty list, never an error.
//
// No item is copied: the list shares its input's payload, and only the index is new (a stride
// stays a stride while no item is left out). A whole op in steps: about `bytes` / 16 items a step.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"

#include <algorithm>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_shape_slice;

class SliceList : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!list_) {
            auto p = spec::readParams(ctx.params);
            list_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::in).rope());
            auto n = static_cast<int64_t>(list_->count());
            auto clamp = [n](int64_t i) {
                if (i < 0) i += n;
                return std::clamp<int64_t>(i, 0, n);
            };
            next_ = static_cast<uint64_t>(clamp(p.start));
            end_ = p.toEnd ? static_cast<uint64_t>(n) : static_cast<uint64_t>(clamp(p.end));
            every_ = static_cast<uint64_t>(p.step);
            ChunkSink& out = ctx.out(spec::outputs::out);
            out.appendShared(list_->value().slice(0, list_->info().indexOffset));
            builder_ = std::make_unique<list::Builder>(ctx.store(), out, list_->itemType(),
                                                       list_->info().flags);
        }
        for (uint64_t spent = 0; next_ < end_; next_ += every_, spent += list::kEntry) {
            if (spent >= bytes) return false;
            if ((builder_->count() & 4095) == 0) ctx.checkCancel();
            list::Item it = list_->item(next_);
            builder_->add(it.offset, it.length);
        }
        builder_->finish();
        return true;
    }

private:
    std::unique_ptr<list::Reader> list_;
    std::unique_ptr<list::Builder> builder_;
    uint64_t next_ = 0, end_ = 0, every_ = 1;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_shape_slice, SliceList)
