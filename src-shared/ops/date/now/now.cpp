#include "bm_ops_gen.h"
#include "../date_op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::date_clock_now;

class Now : public DateOp {
    void runDate(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        if (p.time.empty()) throw InputError(spec::errors::emptyNow);
        const auto value = date::wire(p.time);
        if (value.offset != 0) throw InputError(spec::errors::nowUtc);
        write(ctx, date::iso(value));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(date_clock_now, Now)
