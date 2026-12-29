#include "kernel.h"

#include "bm_ops_gen.h"

#include <algorithm>
#include <charconv>
#include <cstdlib>
#include <numeric>

namespace bineye::bitsmixer::convolve {
namespace {
namespace spec = ops::image_filter_convolve;

constexpr std::string_view kBetween = " \t\r,";

// The start of a number that isn't one, as the error quotes it: whole UTF-8 characters
std::string quoted(std::string_view s) {
    constexpr size_t kShown = 24;
    if (s.size() <= kShown) return std::string(s);
    size_t n = kShown;
    while (n && (static_cast<uint8_t>(s[n]) & 0xC0) == 0x80) --n;
    return std::string(s.substr(0, n)) + "\xE2\x80\xA6";
}

int64_t readWeight(std::string_view s, uint32_t row, uint32_t number) {
    const auto wrong = [&](const auto& error) {
        return InputError(error, {{"row", std::to_string(row)},
                                  {"number", std::to_string(number)},
                                  {"text", quoted(s)}});
    };
    const bool plus = s.size() > 1 && s[0] == '+' && s[1] != '-';
    const char *from = s.data() + plus, *end = s.data() + s.size();
    int64_t value = 0;
    const auto [at, code] = std::from_chars(from, end, value); // an integer (floats.h)
    if (at != end || code == std::errc::invalid_argument) throw wrong(spec::errors::notNumber);
    if (code != std::errc{} || std::abs(value) > kMostWeight) throw wrong(spec::errors::tooFar);
    return value;
}

} // namespace

Kernel readKernel(std::string_view text) {
    Kernel k;
    while (!text.empty()) {
        const size_t end = std::min(text.find('\n'), text.size());
        std::string_view line = text.substr(0, end);
        text.remove_prefix(std::min(end + 1, text.size()));
        uint32_t count = 0;
        for (;;) {
            const size_t from = line.find_first_not_of(kBetween);
            if (from == std::string_view::npos) break;
            line.remove_prefix(from);
            const size_t n = std::min(line.find_first_of(kBetween), line.size());
            k.weights.push_back(readWeight(line.substr(0, n), k.height + 1, ++count));
            line.remove_prefix(n);
        }
        if (!count) continue;
        ++k.height;
        if (k.height == 1) k.width = count;
        if (count != k.width)
            throw InputError(spec::errors::uneven, {{"row", std::to_string(k.height)},
                                                    {"count", std::to_string(count)},
                                                    {"first", std::to_string(k.width)}});
    }
    if (!k.height) throw InputError(spec::errors::noKernel);
    const auto fits = [](uint32_t n) { return n % 2 == 1 && n <= kMostSide; };
    if (!fits(k.width) || !fits(k.height))
        throw InputError(spec::errors::size, {{"width", std::to_string(k.width)},
                                              {"height", std::to_string(k.height)}});
    return k;
}

bool split(const Kernel& k, Split& out) {
    const auto row = [&](uint32_t y) { return k.weights.begin() + size_t{y} * k.width; };
    uint32_t first = 0;
    const auto any = [&](uint32_t y) {
        return std::any_of(row(y), row(y) + k.width, [](int64_t w) { return w != 0; });
    };
    while (first < k.height && !any(first)) ++first;
    if (first == k.height) return false;
    out.across.assign(row(first), row(first) + k.width);
    int64_t common = 0;
    for (const int64_t w : out.across) common = std::gcd(common, w);
    for (int64_t& w : out.across) w /= common;
    const size_t at = static_cast<size_t>(
        std::find_if(out.across.begin(), out.across.end(), [](int64_t w) { return w != 0; }) -
        out.across.begin());
    out.down.clear();
    for (uint32_t y = 0; y < k.height; ++y) {
        // The numbers across have no common divisor, so a row that is a multiple is a whole one
        const int64_t times = row(y)[at] / out.across[at];
        for (uint32_t x = 0; x < k.width; ++x)
            if (row(y)[x] != out.across[x] * times) return false;
        out.down.push_back(times);
    }
    return true;
}

} // namespace bineye::bitsmixer::convolve
