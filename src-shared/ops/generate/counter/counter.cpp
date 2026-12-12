// Counter: number i is start + i * step modulo 2^bits, written as a word of 1, 2, 4 or 8 bytes,
// little- or big-endian, for `count` numbers. No standard; the vectors are made.
//
// A whole op with no input, in steps (WholeOp::step). Seekable: number i is computed from i alone,
// so a window needs no pass; its size is count words (windowSize).
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::generate_fill_counter;

struct Setup {
    size_t width = 1;
    bool big = false;
    uint64_t start = 0, step = 0, count = 0, mask = 0;
    uint64_t size() const { return count * width; }
};

class Counter : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        Setup s = setup(ctx);
        SinkWriter w(ctx.out(spec::outputs::out));
        uint64_t size = s.size();
        uint64_t stop = size - done_ > bytes ? done_ + bytes : size;
        while (done_ < stop) {
            if ((done_ & ((1u << 20) - 1)) < s.width) {
                ctx.checkCancel();
                ctx.progress.set(done_, size);
            }
            uint8_t word[8];
            put(s, done_ / s.width, word);
            w.write(word, s.width);
            done_ += s.width;
        }
        w.flush();
        return done_ == size;
    }

    bool readWindow(OpContext& ctx, uint64_t offset, size_t n, uint8_t* dst) override {
        Setup s = setup(ctx);
        if (offset > s.size() || n > s.size() - offset) return false;
        uint8_t word[8];
        for (size_t i = 0; i < n; ++i) {
            uint64_t at = offset + i;
            if (i == 0 || at % s.width == 0) put(s, at / s.width, word);
            dst[i] = word[at % s.width];
        }
        return true;
    }

    int64_t windowSize(OpContext& ctx) override { return static_cast<int64_t>(setup(ctx).size()); }

private:
    static Setup setup(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        Setup s;
        switch (p.width) {
        case spec::Width::w8:
            s.width = 1;
            break;
        case spec::Width::w16:
            s.width = 2;
            break;
        case spec::Width::w32:
            s.width = 4;
            break;
        case spec::Width::w64:
            s.width = 8;
            break;
        }
        s.big = p.order == spec::Order::big;
        s.mask = s.width == 8 ? ~uint64_t{0} : (uint64_t{1} << (8 * s.width)) - 1;
        // Two's complement: a negative step wraps as it should modulo 2^bits
        s.start = static_cast<uint64_t>(p.start);
        s.step = static_cast<uint64_t>(p.step);
        s.count = static_cast<uint64_t>(p.count);
        return s;
    }

    // Number i as its word's bytes
    static void put(const Setup& s, uint64_t i, uint8_t* word) {
        uint64_t v = (s.start + i * s.step) & s.mask;
        for (size_t k = 0; k < s.width; ++k) {
            word[s.big ? s.width - 1 - k : k] = static_cast<uint8_t>(v >> (8 * k));
        }
    }

    uint64_t done_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(generate_fill_counter, Counter)
