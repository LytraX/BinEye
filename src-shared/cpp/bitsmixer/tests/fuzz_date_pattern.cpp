#include "date/date.h"

#include <algorithm>
#include <cstdlib>
#include <string_view>

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size == 0) return 0;
    const auto text = std::string_view(reinterpret_cast<const char*>(data), size);
    const auto split = text.find('\0');
    const auto pattern = text.substr(0, split);
    const auto input =
        split == text.npos ? std::string_view("2026-12-04T21:29:07") : text.substr(split + 1);
    using namespace bineye::date;
    try {
        checkPattern(pattern);
        const auto sample = wire("2026-12-04T21:29:07.123456789+02:00");
        format(sample, pattern);
        const auto date = parse(input, pattern);
        if (iso(wire(iso(date))) != iso(date)) std::abort();
    } catch (const Error&) {
        // Bad syntax, mismatched input and out-of-range fields are ordinary refusals.
    }
    return 0;
}
