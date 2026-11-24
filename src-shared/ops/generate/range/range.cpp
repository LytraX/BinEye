// Range (task 133; bitsmixer-lists.md 3): a list of numbers From to To, To included, by Step. Each
// item is From + i × Step, never a running sum, so floats don't drift: in binary64 the product is
// rounded, then the sum, as Python's `from + i * step` does (scripts/bitsmixer/choose-oracle.py).
//
// - The three are read by the one number reader (dot, no groups, Auto); a wired number arrives as
//   its text with its kind (run.cpp). All three integers give integers, exactly (wide integers),
//   each at the narrowest width that holds it; a float among them gives floats, the integers
//   converted to binary64.
// - Step 0 is the node's error; a Step pointing away from To gives an empty list. The count is
//   known before anything is made, and past the list's 16 M items it's the node's error.
// - A whole op with no input, in steps: about `bytes` of the output a step.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "core/number.h"
#include "core/numeric.h"
#include "engine/op.h"
#include "core/wide.h"

#include <cmath>
#include <cstdio>
#include <memory>
#include <string>
#include <vector>

// The product and the sum are two roundings, never one fused multiply-add
#if defined(__clang__)
#pragma STDC FP_CONTRACT OFF
#endif

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::generate_list_range;

struct Read {
    numeric::Num n;
    std::string text;
};

Read readNumber(const std::string& name, const std::string& text) {
    number::Options o;
    number::TextResult r = number::fromText(text, o);
    if (!r.why.empty())
        throw InputError(spec::errors::notNumber,
                         {{"name", name}, {"text", number::quoteForMessage(text)}});
    Read out;
    unsigned kind = 0;
    numeric::read(r.value.data(), r.value.size(), out.n, kind);
    out.text = number::text(r.value);
    if (out.n.kind == number::Kind::Float && !std::isfinite(numeric::asDouble(out.n.f)))
        throw InputError(spec::errors::notFinite, {{"name", name}, {"value", out.text}});
    return out;
}

double plusTimes(double from, uint64_t i, double step) {
    double product = static_cast<double>(i) * step;
    double sum = from + product;
    return sum;
}

// The count of a float range that's past the limit, as text: the first i whose From + i × Step
// is beyond To. `within` holds for i = 0 to `known` and is monotone in i (each rounding is), so
// the first i beyond is found by doubling, then halving: at most 128 tries. Past 2^64 - 1 items
// the count is said as "more than 18446744073709551615".
template <class Within>
std::string countFrom(uint64_t known, const Within& within) {
    uint64_t lo = known, hi = known;
    for (;;) {
        if (hi == UINT64_MAX) return "more than " + std::to_string(UINT64_MAX);
        hi = hi > UINT64_MAX / 2 ? UINT64_MAX : hi * 2;
        if (!within(hi)) break;
        lo = hi;
    }
    while (hi - lo > 1) {
        uint64_t mid = lo + (hi - lo) / 2;
        (within(mid) ? lo : hi) = mid;
    }
    return std::to_string(hi); // items 0 to hi - 1
}

class Range : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (!builder_) start(ctx, out);
        for (uint64_t spent = 0; at_ < count_; ++at_) {
            if (spent >= bytes) return false;
            if ((at_ & 4095) == 4095) ctx.checkCancel();
            std::vector<uint8_t> v;
            if (floats_) {
                v = number::writeFloat(plusTimes(f_, at_, s_));
            } else {
                wide::Int x = wide::add(from_, wide::mul(wide::fromU64(at_), step_));
                unsigned w = wide::narrowest(x);
                if (!w) throw InputError(spec::errors::tooWide, {{"value", wide::toDecimal(x)}});
                v = numeric::integerValue(x, w, wide::isNegative(x));
            }
            out.write(v.data(), v.size());
            builder_->add(written_, v.size());
            written_ += v.size();
            spent += v.size();
        }
        builder_->finish();
        return true;
    }

private:
    void start(OpContext& ctx, ChunkSink& out) {
        auto p = spec::readParams(ctx.params);
        Read from = readNumber("from", p.from), to = readNumber("to", p.to),
             step = readNumber("step", p.step);
        auto tooMany = [&](const std::string& count) {
            return InputError(
                spec::errors::tooMany,
                {{"from", from.text}, {"to", to.text}, {"step", step.text}, {"count", count}});
        };
        bool zero = step.n.kind == number::Kind::Float ? numeric::asDouble(step.n.f) == 0
                                                       : wide::isZero(step.n.i);
        if (zero) throw InputError(spec::errors::stepZero);
        floats_ = from.n.kind == number::Kind::Float || to.n.kind == number::Kind::Float ||
                  step.n.kind == number::Kind::Float;
        if (!floats_) {
            from_ = from.n.i;
            step_ = step.n.i;
            wide::Int diff = wide::sub(to.n.i, from.n.i);
            bool up = !wide::isNegative(step_);
            if (!wide::isZero(diff) && wide::isNegative(diff) == up) {
                count_ = 0;
            } else {
                wide::Int q, r;
                wide::divide(diff, step_, q, r);
                wide::Int n = wide::add(q, wide::fromU64(1));
                if (wide::compare(n, wide::fromU64(list::kMaxItems)) > 0)
                    throw tooMany(wide::toDecimal(n));
                uint8_t b[8];
                wide::toPattern(n, 64, b);
                count_ = 0;
                for (int k = 0; k < 8; ++k) count_ |= uint64_t{b[k]} << (8 * k);
            }
        } else {
            f_ = numeric::asDouble(numeric::toFloat(from.n));
            double t = numeric::asDouble(numeric::toFloat(to.n));
            s_ = numeric::asDouble(numeric::toFloat(step.n));
            auto within = [&](uint64_t i) {
                double x = plusTimes(f_, i, s_);
                return s_ > 0 ? x <= t : x >= t;
            };
            double estimate = std::floor((t - f_) / s_);
            if (!(estimate < static_cast<double>(list::kMaxItems) + 2)) {
                char buf[40];
                std::snprintf(buf, sizeof buf, "%.0f", estimate + 1);
                throw tooMany(buf);
            }
            uint64_t n = estimate > 0 ? static_cast<uint64_t>(estimate) : 0;
            // The estimate's neighbours, under the run's time limit and cancel. A step far below
            // From's precision rounds From + i × Step back to From for every i (1 to 1 by 1e-300),
            // so the walk up stops at the count limit, and the count is then searched for (task
            // 137 fix 1: before, it walked on for ever)
            uint64_t walked = 0;
            auto tick = [&] {
                if ((++walked & 4095) == 0) ctx.checkCancel();
            };
            while (n > 0 && !within(n)) {
                --n;
                tick();
            }
            while (within(n + 1)) {
                ++n;
                tick();
                if (n >= list::kMaxItems) throw tooMany(countFrom(n, within));
            }
            count_ = within(0) ? n + 1 : 0;
            if (count_ > list::kMaxItems) throw tooMany(std::to_string(count_));
        }
        builder_ = std::make_unique<list::Builder>(ctx.store(), out, ValueType::Number);
    }

    std::unique_ptr<list::Builder> builder_;
    bool floats_ = false;
    wide::Int from_, step_;
    double f_ = 0, s_ = 0;
    uint64_t count_ = 0, at_ = 0, written_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(generate_list_range, Range)
