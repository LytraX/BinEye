#include "bm_ops_gen.h"
#include "../date_op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::date_text_parse;

class ParseDate : public DateOp {
    void runDate(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const auto value = date::parse(readText(ctx.input().rope()), p.pattern);
        write(ctx, date::iso(date::fillOffset(value, p.offsetIfNone)));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(date_text_parse, ParseDate)
