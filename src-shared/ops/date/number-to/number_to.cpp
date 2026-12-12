#include "bm_ops_gen.h"
#include "../date_op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::date_epoch_from_number;

class NumberToDate : public DateOp {
    void runDate(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const auto value = readNumber(ctx.input().rope());
        write(ctx, date::iso(
                       date::fromEpoch(value, epochName(p.epoch), p.offsetIfNone, p.outputOffset)));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(date_epoch_from_number, NumberToDate)
