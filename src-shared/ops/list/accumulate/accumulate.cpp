// Running total: a list of numbers in, a list as long out, item i what Reduce gives for the first i
// items, kind and width too: both use ../fold.h (lift_tests.cpp holds each item to Reduce). One
// pass, each total written as it is made.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "../fold.h"

#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_accumulate_numbers;

fold::By foldOf(spec::By by) {
    switch (by) {
    case spec::By::product:
        return fold::By::Product;
    case spec::By::min:
        return fold::By::Min;
    case spec::By::max:
        return fold::By::Max;
    case spec::By::average:
        return fold::By::Average;
    case spec::By::and_:
        return fold::By::And;
    case spec::By::or_:
        return fold::By::Or;
    case spec::By::xor_:
        return fold::By::Xor;
    default:
        return fold::By::Sum;
    }
}

class Accumulate : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (!list_) {
            list_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::in).rope());
            fold_.emplace(foldOf(spec::readParams(ctx.params).by));
            builder_ = std::make_unique<list::Builder>(ctx.store(), out, ValueType::Number);
        }
        uint8_t buf[fold::kNumberBytes];
        for (uint64_t spent = 0; at_ < list_->count(); ++at_) {
            if (spent >= bytes) return false;
            if ((at_ & 4095) == 4095) ctx.checkCancel();
            size_t n = fold::readItem(*list_, at_, buf);
            if (!fold_->add(buf, n))
                throw InputError(spec::errors::notInteger, {{"position", std::to_string(at_ + 1)}});
            std::vector<uint8_t> total = numeric::write(fold_->result());
            out.write(total.data(), total.size());
            builder_->add(written_, total.size());
            written_ += total.size();
            spent += n + total.size() + 16;
        }
        builder_->finish();
        return true;
    }

private:
    std::unique_ptr<list::Reader> list_;
    std::optional<fold::Fold> fold_;
    std::unique_ptr<list::Builder> builder_;
    uint64_t at_ = 0, written_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_accumulate_numbers, Accumulate)
