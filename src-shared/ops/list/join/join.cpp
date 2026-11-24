// Join (task 131; bitsmixer-lists.md 4): a list of texts or of bytes into one value, a separator
// between each two items. No standard; the vectors are made by scripts/bitsmixer/list-oracle.py
// from Python's str.join() and bytes.join().
//
// A list of texts gives a text, so its separator must be valid UTF-8. An item of 64 KiB or more is
// shared (its pieces, not a copy); a smaller one is copied, so a list of a million short lines
// doesn't make a value of two million pieces. A whole op in steps: about `bytes` a step.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"

#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_join_join;

constexpr uint64_t kShareFrom = 64 * 1024;

class Join : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!list_) {
            list_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::in).rope());
            sep_ = spec::readParams(ctx.params).separator;
            if (list_->itemType() == ValueType::Text && !list::validUtf8(sep_.data(), sep_.size()))
                throw InputError(spec::errors::separatorNotText);
        }
        ChunkSink& out = ctx.out(spec::outputs::out);
        uint64_t spent = 0;
        while (next_ < list_->count()) {
            if (spent >= bytes) return false;
            ctx.checkCancel();
            if (next_ && !sep_.empty()) out.write(sep_.data(), sep_.size());
            list::Item it = list_->item(next_);
            if (it.length >= kShareFrom) {
                out.appendShared(list_->itemRope(next_));
            } else if (it.length) {
                buf_.resize(static_cast<size_t>(it.length));
                list_->value().read(it.offset, buf_.size(), buf_.data());
                out.write(buf_.data(), buf_.size());
            }
            spent += it.length + sep_.size() + 16;
            ++next_;
            ctx.progress.set(next_, list_->count());
        }
        return true;
    }

private:
    std::unique_ptr<list::Reader> list_;
    std::vector<uint8_t> sep_, buf_;
    uint64_t next_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_join_join, Join)
