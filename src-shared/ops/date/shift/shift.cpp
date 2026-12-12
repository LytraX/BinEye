#include "bm_ops_gen.h"
#include "../date_op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::date_calendar_shift;

class ShiftDate : public DateOp {
    void runDate(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const auto value = date::wire(readText(ctx.input().rope()));
        write(ctx, date::iso(date::shift(value, p.duration)));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(date_calendar_shift, ShiftDate)
