// Sort (task 133; bitsmixer-lists.md 4): a list in order, stable, by core/item_order.h's order
// (texts by code points, numbers by value with an integer and a float compared exactly and NaN
// last in either order, false before true, bytes byte by byte). No item is copied: the list shares
// its input's payload, and only the index is new. The vectors are made by
// scripts/bitsmixer/choose-oracle.py (Python's sorted(), stable; Fraction for the numbers).
//
// The keys are read and sorted in one step (a sort can't stop half way); the index is written in
// steps.
#include "bm_ops_gen.h"
#include "core/item_order.h"
#include "core/list.h"
#include "core/op.h"

#include <algorithm>
#include <memory>
#include <numeric>
#include <vector>

namespace {

using namespace bm;
namespace spec = bm::ops::list_choose_sort;

class Sort : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!list_) {
            auto p = spec::readParams(ctx.params);
            list_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::in).rope());
            order::ItemKeys keys(*list_, [&] { ctx.checkCancel(); });
            order_.resize(keys.size());
            std::iota(order_.begin(), order_.end(), size_t{0});
            bool down = p.order == spec::Order::descending;
            // Every NaN after every number, ascending or descending
            std::stable_sort(order_.begin(), order_.end(), [&](size_t a, size_t b) {
                bool na = keys.isNaN(a), nb = keys.isNaN(b);
                if (na || nb) return !na && nb;
                int c = keys.compare(a, b);
                return down ? c > 0 : c < 0;
            });
            ChunkSink& out = ctx.out(spec::outputs::out);
            out.appendShared(list_->value().slice(0, list_->info().indexOffset));
            builder_ = std::make_unique<list::Builder>(ctx.store(), out, list_->itemType(),
                                                       list_->info().flags);
            return false;
        }
        for (uint64_t spent = 0; at_ < order_.size(); ++at_, spent += list::kEntry) {
            if (spent >= bytes) return false;
            if ((at_ & 4095) == 4095) ctx.checkCancel();
            list::Item it = list_->item(order_[at_]);
            builder_->add(it.offset, it.length);
        }
        builder_->finish();
        return true;
    }

private:
    std::unique_ptr<list::Reader> list_;
    std::unique_ptr<list::Builder> builder_;
    std::vector<size_t> order_;
    size_t at_ = 0;
};

} // namespace

BM_OP(list_choose_sort, Sort)
