// The Check monitor's summary (task 134, internal; docs/local/plans/bitsmixer-check-monitor.md 4
// and 6): its rows' bools in, *passed* and *failures* out.
// - Row 1 .. Row 64 (a variadic input, expanded by the op table's generator): the page wires each
//   checked row's last hidden op to Row k, k from 1 to `rows`. They're absentWhenFailed: a row
//   whose ops fail arrives absent instead of failing the summary, and an absent row counts as not
//   passed, so one row's failure never takes the other rows' results with it;
// - `notChecked`: the rows the page couldn't make hidden ops for (an input missing, types that
//   don't fit). They count as not passed (the user, 2026-11-23: 10.3).
// Passed is true when every one of the `rows` inputs is true and nothing is not checked; Failures
// is the rows that didn't pass, an integer. Disabled rows aren't counted at all (the page leaves
// them out). The vectors are made by scripts/bitsmixer/check-oracle.py.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::math_logic_checks;

class Checks : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        uint64_t rows = static_cast<uint64_t>(p.rows);
        uint64_t passed = 0;
        for (uint64_t k = 0; k < rows; ++k) {
            const Value& v = ctx.input(static_cast<size_t>(k));
            uint8_t b = 0;
            if (v.size() == 1) v.read(0, 1, &b); // absent (unwired, or its source failed): 0 bytes
            if (b == 1) ++passed;
        }
        uint64_t failures = rows - passed + static_cast<uint64_t>(p.notChecked);
        ctx.out(spec::outputs::passed).put(failures == 0 ? 1 : 0);
        std::vector<uint8_t> mag;
        for (uint64_t c = failures; c; c >>= 8) mag.push_back(static_cast<uint8_t>(c));
        std::vector<uint8_t> v;
        number::writeInteger(mag, false, v);
        ctx.out(spec::outputs::failures).write(v.data(), v.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(math_logic_checks, Checks)
