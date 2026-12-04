#include "bm_ops_gen.h"
#include "../date_op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::date_epoch_to_number;

class DateToNumber : public DateOp {
    void runDate(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const auto value =
            date::toEpoch(date::wire(readText(ctx.input().rope())), epochName(p.epoch));
        ctx.out().write(value.data(), value.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(date_epoch_to_number, DateToNumber)
