#pragma once

#include "detect/detect.h"

#include <span>
#include <string_view>

namespace bineye::detect::detail {

inline constexpr uint32_t kMaxHead = 64 * 1024;
inline constexpr uint32_t kMaxTail = 65535 + 22;
inline constexpr uint32_t kMaxConfirmation = 64 * 1024;
inline constexpr size_t kMaxPattern = 32;

enum class Anchor : uint8_t { Head, Tail, HeadWindow, TailWindow, Indirect };
enum class Profile : uint8_t { General, Media, Archive };

struct Condition {
    Anchor anchor;
    uint32_t offset;
    uint32_t end;
    std::string_view hex;
};

constexpr Condition head(uint32_t offset, std::string_view hex) {
    return {Anchor::Head, offset, 0, hex};
}
constexpr Condition tail(uint32_t distance, std::string_view hex) {
    return {Anchor::Tail, distance, 0, hex};
}
constexpr Condition inHead(uint32_t from, uint32_t to, std::string_view hex) {
    return {Anchor::HeadWindow, from, to, hex};
}
constexpr Condition inTail(uint32_t from, uint32_t to, std::string_view hex) {
    return {Anchor::TailWindow, from, to, hex};
}
constexpr Condition indirect(uint32_t offset, uint32_t add, std::string_view hex) {
    return {Anchor::Indirect, offset, add, hex};
}

using Rule = std::vector<Condition>;

struct Range {
    uint64_t offset = 0;
    uint32_t length = 0;
};

struct Evidence {
    Range range;
    std::string_view byteOrder, objectType;
};

struct Windows;

class Reader {
public:
    Reader(const Windows&, uint32_t budget);
    uint64_t size() const;
    bool complete() const;
    uint64_t remaining() const { return remaining_; }
    bool read(uint64_t offset, size_t n, void* dst);

private:
    const Windows& windows_;
    uint64_t remaining_;
};

struct Refinement {
    std::string_view id;
    Range range;
};

enum class Verdict : uint8_t { Reject, ReaderOnly, Pass };
using Confirm = Verdict (*)(Reader&, Evidence&, Profile, std::vector<Refinement>&);

struct Entry {
    std::string_view id, title;
    Family family;
    Strength strength;
    std::string_view source;
    std::vector<Rule> rules;
    uint32_t budget = 0;
    Confirm confirm = nullptr;
    std::string_view parent = {};
    // Reader preferences also preserve the words for ambiguous or damaged input.
    uint8_t mediaOrder = 0, archiveOrder = 0;
    bool independentRules = false;
    bool fallback = false;
};

std::span<const Entry> catalog();
Source ropeSource(const Rope&, bool complete);
Result detect(const Source&, Profile, Work* = nullptr);
Result detectWith(std::span<const Entry>, const Source&, Work*);

} // namespace bineye::detect::detail
