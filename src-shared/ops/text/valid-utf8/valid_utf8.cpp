// Is valid UTF-8 (task 134; the Check monitor's *is valid UTF-8*): whether bytes are UTF-8 with no
// invalid sequence, by Decode text's rule: the WHATWG Encoding Standard's UTF-8 decoder (its bytes
// needed, bytes seen and lower and upper boundaries), so an overlong form, a surrogate, a code
// point past U+10FFFF and a sequence cut at the end are invalid. The decoder's state is kept from
// one span to the next, so where the input's chunks are cut doesn't matter. A whole op in steps,
// stopping at the first invalid byte. The vectors are made by scripts/bitsmixer/check-oracle.py
// (Python's bytes.decode('utf-8', 'strict'), which refuses the same sequences).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <algorithm>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_test_utf8;

class ValidUtf8 : public WholeOp {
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
                if (!take(d[at - s0])) {
                    ctx.out(spec::outputs::out).put(0);
                    return true;
                }
            }
            pos_ = end;
            ctx.progress.set(pos_, size);
        }
        if (pos_ < size) return false;
        ctx.out(spec::outputs::out).put(needed_ == 0 ? 1 : 0); // a sequence cut at the end
        return true;
    }

private:
    // One byte through the decoder; false at an error
    bool take(uint8_t b) {
        if (needed_ == 0) {
            if (b <= 0x7F) return true;
            if (b >= 0xC2 && b <= 0xDF) {
                needed_ = 1;
            } else if (b >= 0xE0 && b <= 0xEF) {
                if (b == 0xE0) lower_ = 0xA0;
                if (b == 0xED) upper_ = 0x9F;
                needed_ = 2;
            } else if (b >= 0xF0 && b <= 0xF4) {
                if (b == 0xF0) lower_ = 0x90;
                if (b == 0xF4) upper_ = 0x8F;
                needed_ = 3;
            } else {
                return false;
            }
            return true;
        }
        if (b < lower_ || b > upper_) return false;
        lower_ = 0x80;
        upper_ = 0xBF;
        if (++seen_ == needed_) needed_ = seen_ = 0;
        return true;
    }

    uint64_t pos_ = 0;
    unsigned needed_ = 0, seen_ = 0;
    uint8_t lower_ = 0x80, upper_ = 0xBF;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_test_utf8, ValidUtf8)
