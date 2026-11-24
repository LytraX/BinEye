// A list's items in Sort's and Unique's order (task 133): item_order.h says what's here.
#include "engine/item_order.h"

#include "engine/errors.h"

#include <cmath>
#include <cstring>

namespace bineye::bitsmixer::order {

namespace {

// An int64 against a double that isn't NaN, exactly
int compareIntFloat(int64_t i, double d) {
    if (d >= 9223372036854775808.0) return -1;
    if (d < -9223372036854775808.0) return 1;
    double t = std::trunc(d);
    auto ti = static_cast<int64_t>(t);
    if (i != ti) return i < ti ? -1 : 1;
    double frac = d - t;
    return frac > 0 ? -1 : frac < 0 ? 1 : 0;
}

int sign(double x, double y) {
    return x < y ? -1 : x > y ? 1 : 0;
}

} // namespace

bool ItemKeys::read(uint64_t bytes) {
    uint64_t spent = 0;
    while (keys_.size() < list_.count()) {
        if (spent >= bytes) return false;
        list::Item it = list_.item(keys_.size());
        add(it.offset, it.length);
        spent += it.length + 32;
    }
    return true;
}

void ItemKeys::add(uint64_t offset, uint64_t length) {
    Key k;
    if (type_ != ValueType::Number) {
        // The bytes straight into the keys' text, no copy of their own
        k.at = data_.size();
        k.length = length;
        data_.resize(data_.size() + static_cast<size_t>(length));
        if (length)
            list_.value().read(offset, length, reinterpret_cast<uint8_t*>(data_.data() + k.at));
        for (uint64_t j = 0; j < 8; ++j) {
            k.prefix <<= 8;
            if (j < length) k.prefix |= static_cast<uint8_t>(data_[static_cast<size_t>(k.at + j)]);
        }
        keys_.push_back(k);
        return;
    }
    buf_.resize(static_cast<size_t>(length));
    if (length) list_.value().read(offset, length, buf_.data());
    numeric::Num n;
    unsigned kind = 0;
    std::string why = numeric::read(buf_.data(), buf_.size(), n, kind);
    if (why == "numberKind")
        throw InputError(engine_errors::numberKind, {{"kind", std::to_string(kind)}});
    if (!why.empty()) throw InputError(engine_errors::numberInvalid, {});
    bool overflow = false;
    k.approx =
        n.kind == number::Kind::Float ? numeric::asDouble(n.f) : wide::toDouble(n.i, overflow);
    if (n.kind == number::Kind::Float) {
        k.kind = 2;
        k.f = n.f;
    } else if (wide::fits(n.i, 64, true)) {
        k.kind = 1;
        uint8_t b[8];
        wide::toPattern(n.i, 64, b);
        uint64_t u = 0;
        for (int j = 0; j < 8; ++j) u |= uint64_t{b[j]} << (8 * j);
        k.i = static_cast<int64_t>(u);
    } else {
        k.kind = 3;
        k.at = wide_.size();
        wide_.push_back(n);
    }
    keys_.push_back(k);
}

numeric::Num ItemKeys::numOf(const Key& k) const {
    if (k.kind == 3) return wide_[static_cast<size_t>(k.at)];
    numeric::Num n;
    if (k.kind == 2) {
        n.kind = number::Kind::Float;
        n.f = k.f;
    } else {
        n.i = wide::fromI64(k.i);
        n.width = 64;
        n.isSigned = true;
    }
    return n;
}

int ItemKeys::compare(size_t a, size_t b) const {
    const Key& x = keys_[a];
    const Key& y = keys_[b];
    if (type_ != ValueType::Number) {
        if (x.prefix != y.prefix) return x.prefix < y.prefix ? -1 : 1;
        size_t n = static_cast<size_t>(x.length < y.length ? x.length : y.length);
        int c = n ? std::memcmp(data_.data() + x.at, data_.data() + y.at, n) : 0;
        if (c) return c < 0 ? -1 : 1;
        return x.length < y.length ? -1 : x.length > y.length ? 1 : 0;
    }
    bool nx = x.kind == 2 && numeric::isNaN(x.f), ny = y.kind == 2 && numeric::isNaN(y.f);
    if (nx || ny) return nx == ny ? 0 : nx ? 1 : -1;
    if (x.approx != y.approx) return x.approx < y.approx ? -1 : 1;
    if (x.kind == 1 && y.kind == 1) return x.i < y.i ? -1 : x.i > y.i ? 1 : 0;
    if (x.kind == 2 && y.kind == 2) return sign(numeric::asDouble(x.f), numeric::asDouble(y.f));
    if (x.kind == 1 && y.kind == 2) return compareIntFloat(x.i, numeric::asDouble(y.f));
    if (x.kind == 2 && y.kind == 1) return -compareIntFloat(y.i, numeric::asDouble(x.f));
    return numeric::sortOrder(numOf(x), numOf(y));
}

uint64_t ItemKeys::orderKey(size_t i) const {
    const Key& k = keys_[i];
    if (type_ != ValueType::Number) return k.prefix;
    // A double's bits made to sort as unsigned integers: negatives flipped, positives' sign set;
    // -0 and +0 alike (they're equal)
    double d = k.approx == 0 ? 0.0 : k.approx;
    uint64_t b;
    std::memcpy(&b, &d, 8);
    return (b >> 63) ? ~b : b | 0x8000000000000000ull;
}

std::string ItemKeys::identity(size_t i) const {
    const Key& k = keys_[i];
    if (type_ != ValueType::Number)
        return data_.substr(static_cast<size_t>(k.at), static_cast<size_t>(k.length));
    auto ofInt = [](int64_t v) {
        std::string s = "i";
        for (int j = 0; j < 8; ++j)
            s += static_cast<char>((static_cast<uint64_t>(v) >> (8 * j)) & 0xFF);
        return s;
    };
    switch (k.kind) {
    case 1:
        return ofInt(k.i);
    case 2: {
        if (numeric::isNaN(k.f)) return "n";
        double d = numeric::asDouble(k.f);
        wide::Int w;
        if (wide::fromDouble(d, w)) {
            // A whole float is the integer it equals: 1.0 and 1 are one value, -0 and 0 too
            if (wide::fits(w, 64, true)) return ofInt(static_cast<int64_t>(d));
            return "b" + wide::toDecimal(w);
        }
        std::string s = "f";
        for (int j = 0; j < 8; ++j) s += static_cast<char>((k.f >> (8 * j)) & 0xFF);
        return s;
    }
    default:
        return "b" + wide::toDecimal(wide_[static_cast<size_t>(k.at)].i);
    }
}

} // namespace bineye::bitsmixer::order
