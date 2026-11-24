// Length (task 134; the Check monitor's *length*): a text's code points, as an integer number value
// at the narrowest width that holds it. A text is valid UTF-8 (ENGINE.md, "The list value": a text
// item is valid UTF-8, and so is every text value), so its code points are its bytes that aren't
// continuation bytes (10xxxxxx). Read a span at a time, in steps of about the slice's bytes. The
// vectors are made by scripts/bitsmixer/check-oracle.py (Python's len() of the str).
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <algorithm>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_measure_length;

class Length : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        uint64_t size = in.size();
        uint64_t stop = bytes >= size - pos_ ? size : pos_ + bytes;
        while (pos_ < stop) {
            ctx.checkCancel();
            SpanPin span = in.span(pos_);
            const uint8_t* d = span.data();
            uint64_t s0 = span.start();
            uint64_t end = std::min<uint64_t>(stop, s0 + span.size());
            for (uint64_t at = pos_; at < end; ++at) {
                if ((d[at - s0] & 0xC0) != 0x80) ++count_;
            }
            pos_ = end;
            ctx.progress.set(pos_, size);
        }
        if (pos_ < size) return false;
        std::vector<uint8_t> mag;
        for (uint64_t c = count_; c; c >>= 8) mag.push_back(static_cast<uint8_t>(c));
        std::vector<uint8_t> v;
        number::writeInteger(mag, false, v);
        ctx.out(spec::outputs::out).write(v.data(), v.size());
        return true;
    }

private:
    uint64_t pos_ = 0, count_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_measure_length, Length)
