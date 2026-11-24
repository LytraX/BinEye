// Filter (task 133; bitsmixer-lists.md 4, 5.1a): a list's items where a list of bools says so,
// Matching (true) or Not matching (false). Both lists are taken whole; their lengths must match
// (the error names both counts). No item is copied: the list shares its input's payload, and only
// the index is new, as Reverse list's. A whole op in steps: about `bytes` / 16 items a step. The
// vectors are made by scripts/bitsmixer/choose-oracle.py.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"

#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_choose_filter;

class Filter : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!list_) {
            auto p = spec::readParams(ctx.params);
            want_ = p.which == spec::Which::matching ? 1 : 0;
            list_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::in).rope());
            keep_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::keep).rope());
            if (list_->count() != keep_->count()) {
                throw InputError(spec::errors::lengths, {{"count", std::to_string(list_->count())},
                                                         {"keep", std::to_string(keep_->count())}});
            }
            ChunkSink& out = ctx.out(spec::outputs::out);
            out.appendShared(list_->value().slice(0, list_->info().indexOffset));
            builder_ = std::make_unique<list::Builder>(ctx.store(), out, list_->itemType(),
                                                       list_->info().flags);
        }
        for (uint64_t spent = 0; at_ < list_->count(); ++at_, spent += list::kEntry) {
            if (spent >= bytes) return false;
            if ((at_ & 4095) == 4095) ctx.checkCancel();
            list::Item ki = keep_->item(at_);
            uint8_t k = 0;
            if (ki.length) keep_->value().read(ki.offset, 1, &k);
            if ((k != 0) == (want_ == 1)) {
                list::Item it = list_->item(at_);
                builder_->add(it.offset, it.length);
            }
        }
        builder_->finish();
        return true;
    }

private:
    std::unique_ptr<list::Reader> list_, keep_;
    std::unique_ptr<list::Builder> builder_;
    uint64_t at_ = 0;
    int want_ = 1;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_choose_filter, Filter)
