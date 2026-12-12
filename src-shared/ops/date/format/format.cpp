#include "bm_ops_gen.h"
#include "../date_op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::date_text_format;

class FormatDate : public DateOp {
    void runDate(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const auto value =
            date::convertOffset(date::wire(readText(ctx.input().rope())), p.outputOffset);
        write(ctx, date::format(value, p.pattern));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(date_text_format, FormatDate)
