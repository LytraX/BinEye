#pragma once
// A list of numbers folded into one, item by item (ENGINE.md, "The reducers"): what Reduce gives
// for a whole list and Running total for each of its beginnings, so the two can't differ.
//
// - Sum, Product: ADD and MUL folded from the first item, as a chain of Arithmetic nodes
//   (core/numeric.h, the kind table): integers are exact until a chosen width enters the fold
//   and wraps the result. From the first float on, binary64. No items: 0 and 1.
// - Min, Max: the item itself, its kind and width kept, by value (Compare's order); the first of
//   equal ones; a NaN wins (IEEE's minimum and maximum), the first NaN as it is.
// - Average: binary64, the exact mean rounded once (exact_sum.h). A NaN gives the NaN (the first,
//   made quiet); +∞ with -∞ gives the positive NaN.
// - AND, OR, XOR of all: the same fold as Bitwise, exact until a width is chosen. No items: 255
//   (AND), 0 (OR, XOR).
#include "core/numeric_op.h"
#include "engine/list.h"
#include "engine/op.h"
#include "exact_sum.h"

#include <algorithm>
#include <cmath>
#include <string>

namespace bineye::bitsmixer::fold {
using namespace bineye::numeric;

// The longest number value: its header and 1024 bits
inline constexpr size_t kNumberBytes = 4 + 128;

// Item `i` of a list of numbers into `buf` (kNumberBytes long); its length
inline size_t readItem(const list::Reader& list, uint64_t i, uint8_t* buf) {
    list::Item it = list.item(i);
    if (it.length > kNumberBytes) throw InputError(engine_errors::numberInvalid, {});
    list.value().read(it.offset, it.length, buf);
    return static_cast<size_t>(it.length);
}

inline Num numberOf(const uint8_t* p, size_t n) {
    Num out;
    unsigned kind = 0;
    std::string why = read(p, n, out, kind);
    if (why == "numberKind")
        throw InputError(engine_errors::numberKind, {{"kind", std::to_string(kind)}});
    if (!why.empty()) throw InputError(engine_errors::numberInvalid, {});
    return out;
}

inline Num smallInteger(uint64_t v) {
    Num n;
    n.i = wide::fromU64(v);
    n.width = 8;
    return n;
}

// The items' exact sum, NaNs and infinities apart
class Total {
public:
    void add(const Num& n) {
        if (n.kind != number::Kind::Float) {
            sum_.addInteger(n.i);
            return;
        }
        double d = asDouble(n.f);
        if (std::isnan(d)) {
            if (!hasNaN_) nan_ = n.f | 0x0008000000000000ull, hasNaN_ = true;
        } else if (std::isinf(d)) {
            (d > 0 ? posInf_ : negInf_) = true;
        } else {
            sum_.addFloat(d);
        }
    }

    bool hasNaN() const { return hasNaN_; }
    bool finite() const { return !hasNaN_ && !posInf_ && !negInf_; }
    // The NaN a list with one gives: the first, made quiet; without one (infinities that cancel)
    // the positive one
    Num nan() const { return floatNum(hasNaN_ ? nan_ : kCanonicalNaN); }
    const ExactSum& sum() const { return sum_; }

    Num mean(uint64_t count) const {
        if (hasNaN_ || (posInf_ && negInf_)) return nan();
        if (posInf_ || negInf_) return floatNum(bitsOf(posInf_ ? HUGE_VAL : -HUGE_VAL));
        return floatNum(bitsOf(sum_.mean(count)));
    }

private:
    ExactSum sum_;
    bool hasNaN_ = false, posInf_ = false, negInf_ = false;
    uint64_t nan_ = 0;
};

enum class By : uint8_t { Sum, Product, Min, Max, Average, And, Or, Xor };

class Fold {
public:
    explicit Fold(By by) : by_(by) {}

    // The next item, a number value; false when it's a float and AND, OR or XOR can't take it
    bool add(const uint8_t* p, size_t n) {
        if (!fast(p, n) && !addNum(numberOf(p, n))) return false;
        ++count_;
        return true;
    }

    // Whether the items so far have an answer: Min, Max and Average need one
    bool answers() const {
        return count_ > 0 || (by_ != By::Min && by_ != By::Max && by_ != By::Average);
    }

    // The answer for the items so far
    Num result() const {
        if (!count_) return smallInteger(by_ == By::Product ? 1 : by_ == By::And ? 0xFF : 0);
        if (by_ == By::Average) return total_.mean(count_);
        if (by_ == By::Min || by_ == By::Max) return acc_;
        if (fastOn_) return fastNum();
        // One integer with no chosen width takes the narrowest, as every later answer does
        return count_ == 1 && acc_.kind == number::Kind::Integer && !acc_.widthChosen
                   ? exactInteger(acc_.i)
                   : acc_;
    }

private:
    // Sum and Product while every item has a chosen integer width of 64 bits or less: the
    // same rule as integerOp's (the widest width so far, signed when any is, the exact result
    // wrapped), on 64-bit patterns: a sum or product modulo 2^64 is right modulo 2^width. The
    // first item that needs exact arithmetic or a wider pattern uses the general path
    bool fast(const uint8_t* p, size_t n) {
        if (!fastOn_) return false;
        if ((by_ != By::Sum && by_ != By::Product) || !number::validIntegerHeader(p, n) ||
            !(p[1] & number::kWidthChosen))
            return leaveFast();
        unsigned w = p[2] | (unsigned{p[3]} << 8);
        if (w > 64) return leaveFast();
        uint64_t v = 0;
        for (unsigned i = 0; i < w / 8; ++i) v |= uint64_t{p[4 + i]} << (8 * i);
        bool isSigned = (p[1] & number::kSigned) != 0;
        // By its own reading, to 64 bits
        if (isSigned && w < 64 && (v >> (w - 1)) & 1) v |= ~uint64_t{0} << w;
        if (count_ == 0) {
            fastW_ = w;
            fastS_ = isSigned;
            fastP_ = v;
        } else {
            fastW_ = std::max(fastW_, w);
            fastS_ = fastS_ || isSigned;
            fastP_ = by_ == By::Sum ? fastP_ + v : fastP_ * v;
        }
        // Kept as the value it stands for at the width, sign-extended when signed
        uint64_t mask = fastW_ == 64 ? ~uint64_t{0} : (uint64_t{1} << fastW_) - 1;
        fastP_ &= mask;
        if (fastS_ && fastW_ < 64 && (fastP_ >> (fastW_ - 1)) & 1) fastP_ |= ~mask;
        return true;
    }

    bool leaveFast() {
        if (count_ > 0) acc_ = fastNum();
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

    static bool isNaNNum(const Num& n) { return n.kind == number::Kind::Float && isNaN(n.f); }

    bool addNum(const Num& n) {
        bool first = count_ == 0;
        switch (by_) {
        case By::Sum:
        case By::Product: {
            if (first) {
                acc_ = n;
                break;
            }
            bool sum = by_ == By::Sum;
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
        case By::Min:
        case By::Max:
            if (first || (!isNaNNum(acc_) && (isNaNNum(n) || better(n)))) acc_ = n;
            break;
        case By::Average:
            total_.add(n);
            break;
        default: {
            if (n.kind != number::Kind::Integer) return false;
            if (first) {
                acc_ = n;
                if (n.widthChosen) {
                    acc_.i = wide::wrap(n.i, n.width, false);
                    acc_.isSigned = false;
                }
                break;
            }
            Num r;
            integerOp(by_ == By::And  ? IntOp::And
                      : by_ == By::Or ? IntOp::Or
                                      : IntOp::Xor,
                      acc_, n, r);
            acc_ = r;
        }
        }
        return true;
    }

    bool better(const Num& n) const {
        int c = sortOrder(n, acc_);
        return by_ == By::Min ? c < 0 : c > 0;
    }

    By by_;
    uint64_t count_ = 0;
    Num acc_;
    Total total_;
    bool fastOn_ = true, fastS_ = false;
    unsigned fastW_ = 8;
    uint64_t fastP_ = 0;
};

} // namespace bineye::bitsmixer::fold
