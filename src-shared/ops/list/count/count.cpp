// Count (task 131; bitsmixer-lists.md 4): a list's items, as an integer number value at the
// narrowest width that holds it (ENGINE.md, "The number value"). Read from the list's trailer.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "core/number.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_shape_count;

class Count : public WholeOp {
public:
    void run(OpContext& ctx) override {
        list::Reader r(ctx.input(spec::inputs::in).rope());
        std::vector<uint8_t> mag;
        for (uint64_t c = r.count(); c; c >>= 8) mag.push_back(static_cast<uint8_t>(c));
        std::vector<uint8_t> v;
        number::writeInteger(mag, false, v);
        ctx.out(spec::outputs::out).write(v.data(), v.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_shape_count, Count)
