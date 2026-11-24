// Unique (task 133; bitsmixer-lists.md 4): the first of each item, the order kept, equal as Sort
// compares (engine/item_order.h: 1 and 1.0 one value, -0 and 0 one, every NaN one). No item is
// copied: the list shares its input's payload, and only the index is new. The vectors are made by
// scripts/bitsmixer/choose-oracle.py.
#include "bm_ops_gen.h"
#include "engine/item_order.h"
#include "engine/list.h"
#include "engine/op.h"

#include <memory>
#include <string>
#include <unordered_set>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_choose_unique;

class Unique : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!list_) {
            list_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::in).rope());
            keys_ = std::make_unique<order::ItemKeys>(*list_);
            ChunkSink& out = ctx.out(spec::outputs::out);
            out.appendShared(list_->value().slice(0, list_->info().indexOffset));
            builder_ = std::make_unique<list::Builder>(ctx.store(), out, list_->itemType(),
                                                       list_->info().flags);
        }
        if (!keys_->read(bytes)) {
            ctx.checkCancel();
            return false;
        }
        for (uint64_t spent = 0; at_ < keys_->size(); ++at_) {
            if (spent >= bytes) return false;
            if ((at_ & 4095) == 4095) ctx.checkCancel();
            std::string id = keys_->identity(at_);
            spent += id.size() + list::kEntry;
            if (!seen_.insert(std::move(id)).second) continue;
            list::Item it = list_->item(at_);
            builder_->add(it.offset, it.length);
        }
        builder_->finish();
        return true;
    }

private:
    std::unique_ptr<list::Reader> list_;
    std::unique_ptr<order::ItemKeys> keys_;
    std::unique_ptr<list::Builder> builder_;
    std::unordered_set<std::string> seen_;
    size_t at_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_choose_unique, Unique)
