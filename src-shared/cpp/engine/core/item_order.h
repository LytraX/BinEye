#pragma once
// A list's items in Sort's and Unique's order (task 133; ENGINE.md, "Filter, Sort, Unique,
// Range"): one order for both, Compare's "=" (core/numeric.h).
//
// - Texts by code points: their UTF-8 bytes compared as bytes give the same order. No locale, no
//   natural order ("item10" before "item9").
// - Bytes byte by byte, a shorter one first when it's the other's start.
// - Bools: false before true.
// - Numbers by value: an integer and a float exactly (not through a conversion), -0 equal to 0,
//   every NaN equal to every other and after every number.
//
// The keys are read once: a number as a 64-bit integer or a float's bits where it fits (the
// common case, compared without wide arithmetic), else as a wide one.
#include "core/list.h"
#include "core/numeric.h"

#include <cstdint>
#include <string>
#include <vector>

namespace bm::order {

class ItemKeys {
public:
    // Reads every item's key; `progress` is called every 64 Ki items (the op's cancel check)
    template <typename Check>
    ItemKeys(const list::Reader& list, Check&& check) : type_(list.itemType()) {
        uint64_t n = list.count();
        keys_.reserve(static_cast<size_t>(n));
        for (uint64_t i = 0; i < n; ++i) {
            if ((i & 65535) == 65535) check();
            add(list.itemBytes(i));
        }
    }
    size_t size() const { return keys_.size(); }
    // -1, 0, 1: item a before, with, after item b
    int compare(size_t a, size_t b) const;
    // Whether the item is a NaN (Sort puts every NaN last, either way)
    bool isNaN(size_t i) const { return keys_[i].kind == 2 && numeric::isNaN(keys_[i].f); }
    // A text that's equal for equal items (Unique's set)
    std::string identity(size_t i) const;

private:
    struct Key {
        uint8_t kind = 0; // 0 bytes (text, bytes, bool), 1 an int64, 2 a float, 3 a wide integer
        int64_t i = 0;
        uint64_t f = 0;
        uint64_t at = 0, length = 0; // bytes in data_, or a wide integer's index in wide_
    };
    void add(const std::vector<uint8_t>& item);
    numeric::Num numOf(const Key& k) const;

    ValueType type_;
    std::vector<Key> keys_;
    std::string data_;
    std::vector<numeric::Num> wide_;
};

} // namespace bm::order
