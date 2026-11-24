// Sort (task 133; bitsmixer-lists.md 4): a list in order, stable, by engine/item_order.h's order
// (texts by code points, numbers by value with an integer and a float compared exactly and NaN
// last in either order, false before true, bytes byte by byte). No item is copied: the list shares
// its input's payload, and only the index is new. The vectors are made by
// scripts/bitsmixer/choose-oracle.py (Python's sorted(), stable; Fraction for the numbers).
//
// The keys are read in steps; the sort is one step (a sort can't stop half way); the index is
// written in steps.
#include "bm_ops_gen.h"
#include "engine/item_order.h"
#include "engine/list.h"
#include "engine/op.h"

#include <algorithm>
#include <memory>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_choose_sort;

class Sort : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!list_) {
            down_ = spec::readParams(ctx.params).order == spec::Order::descending;
            list_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::in).rope());
            keys_ = std::make_unique<order::ItemKeys>(*list_);
        }
        if (!sorted_) {
            // The keys, a step's bytes at a time; then the sort, in one step
            if (!keys_->read(bytes)) {
                ctx.checkCancel();
                return false;
            }
            // Pairs of (a 64-bit key, the item) sorted, so most comparisons stay in the cache;
            // equal keys ask the full order. Every NaN after every number, either way
            struct Entry {
                uint64_t key;
                uint32_t item;
            };
            const order::ItemKeys& keys = *keys_;
            std::vector<Entry> entries;
            entries.reserve(keys.size());
            std::vector<size_t> nans;
            for (size_t i = 0; i < keys.size(); ++i) {
                if (keys.isNaN(i))
                    nans.push_back(i);
                else
                    entries.push_back({keys.orderKey(i), static_cast<uint32_t>(i)});
            }
            bool down = down_;
            std::stable_sort(entries.begin(), entries.end(), [&](const Entry& a, const Entry& b) {
                if (a.key != b.key) return down ? a.key > b.key : a.key < b.key;
                int c = keys.compare(a.item, b.item);
                return down ? c > 0 : c < 0;
            });
            order_.clear();
            order_.reserve(keys.size());
            for (const Entry& e : entries) order_.push_back(e.item);
            order_.insert(order_.end(), nans.begin(), nans.end());
            sorted_ = true;
            keys_.reset();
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
    std::unique_ptr<order::ItemKeys> keys_;
    bool sorted_ = false, down_ = false;
    std::unique_ptr<list::Builder> builder_;
    std::vector<size_t> order_;
    size_t at_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_choose_sort, Sort)
