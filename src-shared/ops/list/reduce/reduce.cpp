// Reduce (bitsmixer-lists.md 5.3): one number from a list of numbers, taken whole.
//
// - Sum, Product: ADD and MUL folded from the first item, as a chain of Arithmetic nodes
//   (core/numeric.h, the kind table): integers are exact until a chosen width enters the fold
//   and wraps the result. From the first float on, binary64. Empty: 0 and 1.
// - Min, Max: the item itself, its kind and width kept, by value (Compare's order); the first of
//   equal ones; a NaN wins (IEEE's minimum and maximum), the first NaN as it is.
// - Average, Median: binary64. The average is the exact mean rounded once: every item's exact
//   value summed in fixed point (2^-1074 a unit, as wide as a 1024-bit integer and 16 M items
//   need), divided by the count, rounded to nearest, ties to even. A median of an even count is
//   the exact mean of the middle two. A NaN gives the NaN (the first, made quiet); +∞ with -∞ in
//   the average gives the positive NaN.
// - AND, OR, XOR of all: the same fold as Bitwise, exact until a width is chosen.
//   Empty: 255 (AND), 0 (OR, XOR).
// Sum, Product, AND, OR and XOR are checked against Words' code (math-oracle.test.ts); Min, Max,
// Average and Median against Python's fractions (math-rules-oracle.py).
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "core/numeric_op.h"
#include "engine/op.h"

#include <algorithm>
#include <cmath>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
using namespace bineye::numeric;
namespace spec = bineye::bitsmixer::ops::list_reduce_numbers;

// A signed fixed-point sum: two's complement in 32-bit limbs, the unit 2^-1074
class ExactSum {
public:
    static constexpr unsigned kLimbs = 72; // 2304 bits: 2^1024 * 2^1074 * 2^24 and a sign

    void addInteger(const wide::Int& v) {
        // v * 2^1074, sign-extended: the wide integer's limbs from limb 33, shifted by 18
        bool neg = wide::isNegative(v);
        add(v.w.data(), wide::kLimbs, neg, 1074);
    }

    void addFloat(double d) {
        uint64_t bits = bitsOf(d);
        int e = static_cast<int>((bits >> 52) & 0x7FF);
        uint64_t m = bits & ((uint64_t{1} << 52) - 1);
        if (e) m |= uint64_t{1} << 52;
        if (!m) return; // ±0 adds nothing (the exact mean of zeros is +0)
        unsigned shift = static_cast<unsigned>((e ? e : 1) - 1); // |d| * 2^1074 = m << shift
        uint32_t limbs[2] = {static_cast<uint32_t>(m), static_cast<uint32_t>(m >> 32)};
        if (bits >> 63) {
            uint32_t n[2];
            uint64_t neg = ~m + 1;
            n[0] = static_cast<uint32_t>(neg);
            n[1] = static_cast<uint32_t>(neg >> 32);
            add(n, 2, true, shift);
        } else {
            add(limbs, 2, false, shift);
        }
    }

    // The sum divided by `count`, rounded once to binary64
    double mean(uint64_t count) const {
        bool neg = (w_[kLimbs - 1] >> 31) != 0;
        std::vector<uint32_t> m(w_.begin(), w_.end());
        if (neg) {
            uint64_t carry = 1;
            for (auto& l : m) {
                uint64_t x = uint64_t{static_cast<uint32_t>(~l)} + carry;
                l = static_cast<uint32_t>(x);
                carry = x >> 32;
            }
        }
        uint64_t rem = 0;
        for (size_t i = m.size(); i-- > 0;) {
            uint64_t cur = (rem << 32) | m[i];
            m[i] = static_cast<uint32_t>(cur / count);
            rem = cur % count;
        }
        auto bit = [&](unsigned i) { return ((m[i / 32] >> (i % 32)) & 1u) != 0; };
        unsigned len = 0;
        for (size_t i = m.size(); i-- > 0;)
            if (m[i]) {
                unsigned b = 32;
                while (!(m[i] >> (b - 1))) --b;
                len = static_cast<unsigned>(i) * 32 + b;
                break;
            }
        double r;
        if (len <= 53) {
            uint64_t q = 0;
            for (unsigned i = len; i-- > 0;) q = (q << 1) | (bit(i) ? 1 : 0);
            if (2 * rem > count || (2 * rem == count && (q & 1))) ++q;
            r = std::ldexp(static_cast<double>(q), -1074);
        } else {
            unsigned shift = len - 53;
            uint64_t top = 0;
            for (unsigned i = 0; i < 53; ++i) top = (top << 1) | (bit(len - 1 - i) ? 1 : 0);
            bool round = bit(shift - 1), sticky = rem != 0;
            for (unsigned i = 0; i + 1 < shift && !sticky; ++i) sticky = bit(i);
            if (round && (sticky || (top & 1))) {
                ++top;
                if (top >> 53) {
                    top >>= 1;
                    ++shift;
                }
            }
            r = std::ldexp(static_cast<double>(top), static_cast<int>(shift) - 1074);
        }
        return neg ? -r : r;
    }

private:
    // Adds `src` (n limbs, two's complement, sign `neg` beyond them) shifted left by `shift` bits
    void add(const uint32_t* src, unsigned n, bool neg, unsigned shift) {
        unsigned limb = shift / 32, bits = shift % 32;
        uint32_t fill = neg ? 0xFFFFFFFFu : 0;
        // The low limbs below the shift are zeros, so the sign fill starts there too
        uint64_t carry = 0;
        for (unsigned i = limb; i < kLimbs; ++i) {
            unsigned k = i - limb;
            uint32_t lo = k < n ? src[k] : fill;
            uint32_t prev = k == 0 ? 0 : (k - 1 < n ? src[k - 1] : fill);
            uint32_t v = bits ? (lo << bits) | (prev >> (32 - bits)) : lo;
            uint64_t x = uint64_t{w_[i]} + v + carry;
            w_[i] = static_cast<uint32_t>(x);
            carry = x >> 32;
        }
    }

    std::array<uint32_t, kLimbs> w_{};
};

class Reduce : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!list_) {
            by_ = spec::readParams(ctx.params).by;
            list_ = std::make_unique<list::Reader>(ctx.input(spec::inputs::in).rope());
        }
        uint8_t buf[4 + 128];
        for (uint64_t spent = 0; at_ < list_->count(); ++at_) {
            if (spent >= bytes) return false;
            if ((at_ & 4095) == 4095) ctx.checkCancel();
            list::Item it = list_->item(at_);
            if (it.length > sizeof buf) throw InputError(engine_errors::numberInvalid, {});
            list_->value().read(it.offset, it.length, buf);
            spent += it.length + 16;
            if (fast(buf, static_cast<size_t>(it.length))) continue;
            Num n;
            unsigned kind = 0;
            std::string why = read(buf, static_cast<size_t>(it.length), n, kind);
            if (why == "numberKind")
                throw InputError(engine_errors::numberKind, {{"kind", std::to_string(kind)}});
            if (!why.empty()) throw InputError(engine_errors::numberInvalid, {});
            add(n);
        }
        writeOutput(ctx.out(spec::outputs::out), result());
        return true;
    }

private:
    // Sum and Product while every item has a chosen integer width of 64 bits or less: the
    // same rule as integerOp's (the widest width so far, signed when any is, the exact result
    // wrapped), on 64-bit patterns: a sum or product modulo 2^64 is right modulo 2^width. The
    // first item that needs exact arithmetic or a wider pattern uses the general path
    bool fast(const uint8_t* p, size_t n) {
        if (by_ != spec::By::sum && by_ != spec::By::product) return false;
        if (!fastOn_ || !number::validIntegerHeader(p, n) || !(p[1] & number::kWidthChosen))
            return leaveFast();
        unsigned w = p[2] | (unsigned{p[3]} << 8);
        if (w > 64) return leaveFast();
        uint64_t v = 0;
        for (unsigned i = 0; i < w / 8; ++i) v |= uint64_t{p[4 + i]} << (8 * i);
        bool isSigned = (p[1] & number::kSigned) != 0;
        // By its own reading, to 64 bits
        if (isSigned && w < 64 && (v >> (w - 1)) & 1) v |= ~uint64_t{0} << w;
        if (at_ == 0) {
            fastW_ = w;
            fastS_ = isSigned;
            fastP_ = v;
        } else {
            fastW_ = std::max(fastW_, w);
            fastS_ = fastS_ || isSigned;
            fastP_ = by_ == spec::By::sum ? fastP_ + v : fastP_ * v;
        }
        // Kept as the value it stands for at the width, sign-extended when signed
        uint64_t mask = fastW_ == 64 ? ~uint64_t{0} : (uint64_t{1} << fastW_) - 1;
        fastP_ &= mask;
        if (fastS_ && fastW_ < 64 && (fastP_ >> (fastW_ - 1)) & 1) fastP_ |= ~mask;
        return true;
    }

    bool leaveFast() {
        if (fastOn_ && at_ > 0) acc_ = fastNum();
        fastOn_ = false;
        return false;
    }

    Num fastNum() const {
        Num n;
        n.width = fastW_;
        n.isSigned = fastS_;
        n.widthChosen = true;
        n.i = fastS_ ? wide::fromI64(static_cast<int64_t>(fastP_)) : wide::fromU64(fastP_);
        n.i = wide::wrap(n.i, fastW_, fastS_);
        return n;
    }

    bool isNaNNum(const Num& n) const { return n.kind == number::Kind::Float && isNaN(n.f); }

    void add(const Num& n) {
        bool first = at_ == 0;
        switch (by_) {
        case spec::By::sum:
        case spec::By::product: {
            if (first) {
                acc_ = n;
                break;
            }
            bool sum = by_ == spec::By::sum;
            if (kindsOf(acc_.kind, n.kind) == Kinds::Integers) {
                Num r;
                integerOp(sum ? IntOp::Add : IntOp::Mul, acc_, n, r);
                acc_ = r;
            } else {
                acc_ =
                    floatNum(floatOp(sum ? FloatOp::Add : FloatOp::Mul, toFloat(acc_), toFloat(n)));
            }
            break;
        }
        case spec::By::min:
        case spec::By::max:
            if (first || (!isNaNNum(acc_) && (isNaNNum(n) || better(n)))) acc_ = n;
            break;
        case spec::By::average:
            fold(n);
            break;
        case spec::By::median:
            if (isNaNNum(n) && !hasNaN_) nan_ = n.f | 0x0008000000000000ull, hasNaN_ = true;
            items_.push_back(n);
            break;
        default: {
            if (n.kind != number::Kind::Integer)
                throw InputError(spec::errors::notInteger, {{"position", std::to_string(at_ + 1)}});
            if (first) {
                acc_ = n;
                if (n.widthChosen) {
                    acc_.i = wide::wrap(n.i, n.width, false);
                    acc_.isSigned = false;
                }
                break;
            }
            static const IntOp ops[] = {IntOp::And, IntOp::Or, IntOp::Xor};
            Num r;
            integerOp(ops[static_cast<size_t>(by_) - static_cast<size_t>(spec::By::and_)], acc_, n,
                      r);
            acc_ = r;
        }
        }
    }

    bool better(const Num& n) const {
        int c = sortOrder(n, acc_);
        return by_ == spec::By::min ? c < 0 : c > 0;
    }

    // The average's sum: NaNs and infinities apart, the finite values exactly
    void fold(const Num& n) {
        if (n.kind == number::Kind::Float) {
            double d = asDouble(n.f);
            if (std::isnan(d)) {
                if (!hasNaN_) nan_ = n.f | 0x0008000000000000ull, hasNaN_ = true;
                return;
            }
            if (std::isinf(d)) {
                (d > 0 ? posInf_ : negInf_) = true;
                return;
            }
            sum_.addFloat(d);
        } else {
            sum_.addInteger(n.i);
        }
    }

    Num result() {
        uint64_t count = list_->count();
        switch (by_) {
        case spec::By::sum:
        case spec::By::product:
            if (!count) return integerNum(by_ == spec::By::sum ? 0 : 1);
            return fastOn_ ? fastNum() : foldResult();
        case spec::By::min:
        case spec::By::max:
            if (!count) throw InputError(spec::errors::noItems);
            return acc_;
        case spec::By::average:
            if (!count) throw InputError(spec::errors::noItems);
            if (hasNaN_) return floatNum(nan_);
            if (posInf_ && negInf_) return floatNum(kCanonicalNaN);
            if (posInf_ || negInf_) return floatNum(bitsOf(posInf_ ? HUGE_VAL : -HUGE_VAL));
            return floatNum(bitsOf(sum_.mean(count)));
        case spec::By::median: {
            if (!count) throw InputError(spec::errors::noItems);
            if (hasNaN_) return floatNum(nan_);
            std::stable_sort(items_.begin(), items_.end(),
                             [](const Num& a, const Num& b) { return sortOrder(a, b) < 0; });
            size_t mid = items_.size() / 2;
            if (items_.size() % 2) return floatNum(toFloat(items_[mid]));
            sum_ = ExactSum{};
            posInf_ = negInf_ = false;
            fold(items_[mid - 1]);
            fold(items_[mid]);
            if (posInf_ && negInf_) return floatNum(kCanonicalNaN);
            if (posInf_ || negInf_) return floatNum(bitsOf(posInf_ ? HUGE_VAL : -HUGE_VAL));
            return floatNum(bitsOf(sum_.mean(2)));
        }
        default:
            if (!count) return integerNum(by_ == spec::By::and_ ? 0xFF : 0);
            return foldResult();
        }
    }

    Num foldResult() const {
        return at_ == 1 && acc_.kind == number::Kind::Integer && !acc_.widthChosen
                   ? exactInteger(acc_.i)
                   : acc_;
    }

    static Num integerNum(uint64_t v) {
        Num n;
        n.i = wide::fromU64(v);
        n.width = 8;
        return n;
    }

    std::unique_ptr<list::Reader> list_;
    spec::By by_ = spec::By::sum;
    uint64_t at_ = 0;
    Num acc_;
    ExactSum sum_;
    std::vector<Num> items_;
    bool hasNaN_ = false, posInf_ = false, negInf_ = false;
    uint64_t nan_ = 0;
    bool fastOn_ = true, fastS_ = false;
    unsigned fastW_ = 8;
    uint64_t fastP_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_reduce_numbers, Reduce)
