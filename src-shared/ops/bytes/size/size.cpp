// Size (task 134; the Check monitor's *size*): a value's bytes, as an integer number value at the
// narrowest width that holds it. A whole op: it runs when its input is finished, so a stream's
// size is known when it ends; the bytes themselves are never read (the rope knows its size). The
// vectors are made by scripts/bitsmixer/check-oracle.py (Python's len()).
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_measure_size;

class Size : public WholeOp {
public:
    void run(OpContext& ctx) override {
        std::vector<uint8_t> mag;
        for (uint64_t c = ctx.input(spec::inputs::in).size(); c; c >>= 8)
            mag.push_back(static_cast<uint8_t>(c));
        std::vector<uint8_t> v;
        number::writeInteger(mag, false, v);
        ctx.out(spec::outputs::out).write(v.data(), v.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_measure_size, Size)
