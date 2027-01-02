#include "password.h"

#include <algorithm>
#include <array>
#include <bit>

namespace bineye::password {
namespace {

#include "words.inc"

constexpr uint32_t kWordCount = 2048;

const std::array<std::string_view, kWordCount>& wordList() {
    static const auto words = [] {
        std::array<std::string_view, kWordCount> list;
        std::string_view rest = kWordList;
        for (auto& word : list) {
            const size_t end = rest.find('\n');
            word = rest.substr(0, end);
            rest.remove_prefix(end + 1);
        }
        return list;
    }();
    return words;
}

bool isLetter(char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}

// The first character of a text that isn't one of `allowed`, whole; empty for none
std::string firstOther(std::string_view text, std::string_view allowed) {
    const size_t at = text.find_first_not_of(allowed);
    if (at == std::string_view::npos) return {};
    size_t end = at + 1;
    while (end < text.size() && (static_cast<uint8_t>(text[end]) & 0xC0) == 0x80) ++end;
    return std::string(text.substr(at, end - at));
}

// A natural number of any size, its low 32 bits first and no zero at the top
using Count = std::vector<uint32_t>;

void add(Count& to, const Count& n) {
    if (to.size() < n.size()) to.resize(n.size());
    uint64_t carry = 0;
    for (size_t i = 0; i < to.size(); ++i) {
        carry += uint64_t{to[i]} + (i < n.size() ? n[i] : 0);
        to[i] = static_cast<uint32_t>(carry);
        carry >>= 32;
    }
    if (carry) to.push_back(static_cast<uint32_t>(carry));
}

Count times(Count n, uint32_t by) {
    uint64_t carry = 0;
    for (uint32_t& limb : n) {
        carry += uint64_t{limb} * by;
        limb = static_cast<uint32_t>(carry);
        carry >>= 32;
    }
    if (carry) n.push_back(static_cast<uint32_t>(carry));
    return n;
}

} // namespace

Generator::Generator(Options options) : o_(std::move(options)) {
    if (o_.words) {
        checkSeparator(o_.wordSeparator, true);
        if (o_.wordSeparator.empty() && !o_.capitals) throw Problem{"separatorNeeded", {}};
        return;
    }
    takeKinds();
    if (o_.groups) checkSeparator(o_.groupSeparator, false);
    if (!count(o_.length).empty()) return;
    int least = o_.length + 1;
    while (count(least).empty()) ++least;
    throw Problem{"tooShort",
                  {{"length", std::to_string(o_.length)}, {"least", std::to_string(least)}}};
}

void Generator::takeKinds() {
    const auto take = [&](bool isOn, std::string_view id, std::string_view from) {
        if (!isOn) return uint32_t{0};
        Kind kind{id, {}};
        for (char c : from) {
            if (o_.leaveOut.find(c) != std::string::npos) continue;
            if (o_.noLookAlikes && kLookAlikes.find(c) != std::string_view::npos) continue;
            if (kind.characters.find(c) == std::string::npos) kind.characters += c;
        }
        if (kind.characters.empty()) throw Problem{"kindEmpty", {{"kind", std::string(id)}}};
        kinds_.push_back(std::move(kind));
        return uint32_t{1} << (kinds_.size() - 1);
    };
    letters_ = take(o_.lower, "lower", kLower);
    letters_ |= take(o_.upper, "upper", kUpper);
    take(o_.digits, "digits", kDigits);
    if (o_.symbols) {
        const auto* set = std::find_if(std::begin(kSymbolSets), std::end(kSymbolSets),
                                       [&](const SymbolSet& s) { return s.id == o_.symbolSet; });
        std::string_view symbols;
        if (set != std::end(kSymbolSets)) {
            symbols = set->symbols;
        } else {
            symbols = o_.ownSymbols;
            if (symbols.empty()) throw Problem{"ownEmpty", {}};
            const auto* all = std::end(kSymbolSets) - 1;
            if (const std::string other = firstOther(symbols, all->symbols); !other.empty())
                throw Problem{"ownInvalid", {{"character", other}}};
        }
        symbols_ = take(true, "symbols", symbols);
        bareEnds_ = set != std::end(kSymbolSets) && set->safe && kinds_.size() > 1;
    }
    if (kinds_.empty()) throw Problem{"noCharacters", {}};
    if (o_.letterFirst && !letters_) throw Problem{"noLetters", {}};
    taken_.resize(size_t{1} << kinds_.size());
    for (size_t mask = 0; mask < taken_.size(); ++mask)
        for (size_t k = 0; k < kinds_.size(); ++k)
            if (mask >> k & 1) taken_[mask] += kinds_[k].characters;
}

void Generator::checkSeparator(std::string_view separator, bool forWords) const {
    const bool isText = std::all_of(separator.begin(), separator.end(),
                                    [](char c) { return c >= ' ' && c <= '~'; });
    if (!isText || separator.size() > kMostSeparator)
        throw Problem{"separatorInvalid", {{"most", std::to_string(kMostSeparator)}}};
    if (forWords && std::any_of(separator.begin(), separator.end(), isLetter))
        throw Problem{"separatorLetters", {}};
}

uint32_t Generator::kindsAt(int place, int length) const {
    if (place == 0 && o_.letterFirst) return letters_;
    const uint32_t all = (uint32_t{1} << kinds_.size()) - 1;
    return bareEnds_ && (place == 0 || place == length - 1) ? all & ~symbols_ : all;
}

// How many passwords there are, by the kinds that are in them from the first place on
Count Generator::count(int length) const {
    const size_t masks = taken_.size();
    std::vector<Count> with(masks);
    with[0] = {1};
    for (int place = 0; place < length; ++place) {
        const uint32_t takes = kindsAt(place, length);
        std::vector<Count> next(masks);
        for (size_t mask = 0; mask < masks; ++mask) {
            if (with[mask].empty()) continue;
            for (size_t k = 0; k < kinds_.size(); ++k) {
                if (!(takes >> k & 1)) continue;
                const auto size = static_cast<uint32_t>(kinds_[k].characters.size());
                add(next[mask | size_t{1} << k], times(with[mask], size));
            }
        }
        with = std::move(next);
    }
    if (o_.oneOfEach) return with[masks - 1];
    Count sum;
    for (const Count& n : with) add(sum, n);
    return sum;
}

uint32_t Generator::strength() const {
    // log2 of 10 is 3.3, and the rest is whole
    if (o_.words) return static_cast<uint32_t>(o_.wordCount) * 11 + (o_.addDigit ? 3 : 0);
    const Count n = count(o_.length);
    return static_cast<uint32_t>(n.size() * 32 - std::countl_zero(n.back())) - 1;
}

void Generator::make(Numbers& numbers, std::string& out) const {
    if (o_.words) {
        for (int i = 0; i < o_.wordCount; ++i) {
            if (i) out += o_.wordSeparator;
            const std::string_view word = wordList()[numbers.choice(kWordCount)];
            out += o_.capitals ? static_cast<char>(word[0] - 'a' + 'A') : word[0];
            out += word.substr(1);
        }
        if (o_.addDigit) out += static_cast<char>('0' + numbers.choice(10));
        return;
    }
    const uint32_t every = static_cast<uint32_t>(taken_.size()) - 1;
    std::array<char, kMostLength> drawn;
    for (uint32_t has = 0;;) {
        for (int place = 0; place < o_.length; ++place) {
            const std::string& from = taken_[kindsAt(place, o_.length)];
            uint32_t at = numbers.choice(static_cast<uint32_t>(from.size()));
            drawn[place] = from[at];
            for (uint32_t takes = kindsAt(place, o_.length), k = 0;; ++k) {
                if (!(takes >> k & 1)) continue;
                const auto size = static_cast<uint32_t>(kinds_[k].characters.size());
                if (at < size) {
                    has |= uint32_t{1} << k;
                    break;
                }
                at -= size;
            }
        }
        if (!o_.oneOfEach || has == every) break;
        has = 0;
    }
    for (int place = 0; place < o_.length; ++place) {
        if (o_.groups && place && place % o_.groupSize == 0) out += o_.groupSeparator;
        out += drawn[place];
    }
}

} // namespace bineye::password
