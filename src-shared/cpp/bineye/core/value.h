#pragma once
// An input value: a rope's bytes, its size,
// random access, and pinned runs of its bytes. The ops read their inputs through it, and so do
// the text and number code that reads a value in blocks (text/unicode.h, text/regex.h).
#include "core/rope.h"

#include <cstddef>
#include <cstdint>
#include <utility>

namespace bineye {

// An input value: its size, random access, and pinned runs of its bytes
class Value {
public:
    // No value: an optional input that isn't wired, or whose source failed (absentWhenFailed)
    Value() = default;
    explicit Value(Rope rope) : rope_(std::move(rope)), present_(true) {}
    // Given, even when empty: an op that tells an empty value from none (the Tree node's missing
    // rule) asks this
    bool present() const { return present_; }
    uint64_t size() const { return rope_.size(); }
    // Copies [offset, offset + n) into dst; returns the bytes copied
    size_t read(uint64_t offset, size_t n, uint8_t* dst) const {
        return rope_.read(offset, n, dst);
    }
    // The run of bytes that holds `offset`, pinned while the SpanPin lives
    SpanPin span(uint64_t offset) const { return SpanPin(rope_, offset); }
    const Rope& rope() const { return rope_; }

private:
    Rope rope_;
    bool present_ = false;
};

} // namespace bineye
