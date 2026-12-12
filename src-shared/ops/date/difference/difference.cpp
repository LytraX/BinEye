#include "bm_ops_gen.h"
#include "../date_op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::date_calendar_difference;

class DateDifference : public DateOp {
    void runDate(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const auto a = date::wire(readText(ctx.input(spec::inputs::a).rope()));
        const auto b = date::wire(readText(ctx.input(spec::inputs::b).rope()));
        switch (p.form) {
        case spec::Form::seconds:
            write(ctx, date::difference(a, b, "seconds"));
            break;
        case spec::Form::duration:
            write(ctx, date::difference(a, b, "duration"));
            break;
        case spec::Form::calendar:
            write(ctx, date::difference(a, b, "calendar"));
            break;
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(date_calendar_difference, DateDifference)
