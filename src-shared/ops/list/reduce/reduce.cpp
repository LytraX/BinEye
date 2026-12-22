// Reduce (bitsmixer-lists.md 5.3): one number from a list of numbers, taken whole.
//
// - Sum, Product, Min, Max, Average, AND, OR and XOR are ../fold.h's, which Running total shares.
// - Median: binary64, the exact mean of the middle two of an even count, rounded once. A NaN gives
//   the NaN (the first, made quiet).
// - Variance and Standard deviation, of the population or of a sample: binary64, the exact value
//   rounded once (../exact_sum.h). A NaN gives the NaN, as in the average; an infinity, the
//   positive NaN: nothing is a distance from it.
// - Distinct: how many of the items Unique would keep (engine/item_order.h).
// Sum, Product, AND, OR and XOR are checked against Words' code (math-oracle.test.ts), the others
// against Python's fractions and statistics (math-rules-oracle.py).
#include "bm_ops_gen.h"
#include "engine/item_order.h"
#include "engine/list.h"
#include "engine/op.h"
#include "../fold.h"

#include <algorithm>
#include <memory>
#include <optional>
#include <string>
#include <unordered_set>
#include <vector>

namespace bineye::bitsmixer {
namespace {
using namespace bineye::numeric;
namespace spec = bineye::bitsmixer::ops::list_reduce_numbers;

std::optional<fold::By> foldOf(spec::By by) {
    switch (by) {
    case spec::By::sum:
        return fold::By::Sum;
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
        return std::nullopt;
    }
}

class Reduce : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!list_) {
            by_ = spec::readParams(ctx.params).by;
            list_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::in).rope());
            if (auto by = foldOf(by_)) fold_.emplace(*by);
            if (by_ == spec::By::distinct) keys_ = std::make_unique<order::ItemKeys>(*list_);
        }
        if (!(keys_ ? distinct(ctx, bytes) : numbers(ctx, bytes))) return false;
        writeOutput(ctx.out(spec::outputs::out), result());
        return true;
    }

private:
    bool numbers(OpContext& ctx, uint64_t bytes) {
        uint8_t buf[fold::kNumberBytes];
        for (uint64_t spent = 0; at_ < list_->count(); ++at_) {
            if (spent >= bytes) return false;
            if ((at_ & 4095) == 4095) ctx.checkCancel();
            size_t n = fold::readItem(*list_, at_, buf);
            spent += n + 16;
            if (!fold_) {
                add(fold::numberOf(buf, n));
            } else if (!fold_->add(buf, n)) {
                throw InputError(spec::errors::notInteger, {{"position", std::to_string(at_ + 1)}});
            }
        }
        return true;
    }

    bool distinct(OpContext& ctx, uint64_t bytes) {
        ctx.checkCancel();
        if (!keys_->read(bytes)) return false;
        for (uint64_t spent = 0; at_ < keys_->size(); ++at_) {
            if (spent >= bytes) return false;
            if ((at_ & 4095) == 4095) ctx.checkCancel();
            std::string id = keys_->identity(at_);
            spent += id.size() + list::kEntry;
            seen_.insert(std::move(id));
        }
        return true;
    }

    void add(const Num& n) {
        total_.add(n);
        if (by_ == spec::By::median) {
            items_.push_back(n);
        } else if (n.kind != number::Kind::Float) {
            squares_.addInteger(n.i);
        } else if (total_.finite()) {
            squares_.addFloat(asDouble(n.f));
        }
    }

    Num result() {
        uint64_t count = list_->count();
        if (by_ == spec::By::distinct) return exactInteger(wide::fromU64(seen_.size()));
        if (fold_) {
            if (!fold_->answers()) throw InputError(spec::errors::noItems);
            return fold_->result();
        }
        if (!count) throw InputError(spec::errors::noItems);
        if (by_ == spec::By::median) return median();
        bool sample = by_ == spec::By::stdevSample || by_ == spec::By::varianceSample;
        if (sample && count == 1) throw InputError(spec::errors::oneItem);
        if (!total_.finite()) return total_.nan();
        bool root = by_ == spec::By::stdev || by_ == spec::By::stdevSample;
        return floatNum(bitsOf(
            fold::deviation(total_.sum(), squares_, count, sample ? count - 1 : count, root)));
    }

    Num median() {
        if (total_.hasNaN()) return total_.nan();
        std::stable_sort(items_.begin(), items_.end(),
                         [](const Num& a, const Num& b) { return sortOrder(a, b) < 0; });
        size_t mid = items_.size() / 2;
        if (items_.size() % 2) return floatNum(toFloat(items_[mid]));
        fold::Total middle;
        middle.add(items_[mid - 1]);
        middle.add(items_[mid]);
        return middle.mean(2);
    }

    std::unique_ptr<list::Reader> list_;
    spec::By by_ = spec::By::sum;
    uint64_t at_ = 0;
    std::optional<fold::Fold> fold_;
    fold::Total total_;
    fold::ExactSquares squares_;
    std::vector<Num> items_;
    std::unique_ptr<order::ItemKeys> keys_;
    std::unordered_set<std::string> seen_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_reduce_numbers, Reduce)
