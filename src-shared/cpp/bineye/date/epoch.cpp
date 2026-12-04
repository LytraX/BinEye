#include "date/date.h"

#include "core/number_text.h"

#include <array>
#include <algorithm>
#include <charconv>
#include <cmath>

namespace bineye::date {
namespace {

using wide::Int;

struct Epoch {
    std::string_view id;
    int64_t unit;
    int64_t base = 0;
};

constexpr int64_t kGps = 315964800;
constexpr std::array epochs{
    Epoch{"unixSeconds", kSecond},        Epoch{"unixMilliseconds", 1000000},
    Epoch{"unixMicroseconds", 1000},      Epoch{"unixNanoseconds", 1},
    Epoch{"filetime", 100, -11644473600}, Epoch{"cocoa", kSecond, 978307200},
    Epoch{"hfs", kSecond, -2082844800},   Epoch{"gps", kSecond, kGps},
};

struct Leap {
    int64_t utc;
    int offset;
};
constexpr Leap leaps[]{
#include "date/iers/gps.inc"
};

const Epoch& epochFor(std::string_view id) {
    for (const auto& epoch : epochs)
        if (epoch.id == id) return epoch;
    throw Error("epoch");
}

Int scale(int64_t value, int64_t unit) {
    return wide::mul(wide::fromI64(value), wide::fromI64(unit));
}

int64_t asI64(const Int& value) {
    if (!wide::fits(value, 64, true)) throw Error("range");
    const auto text = wide::toDecimal(value);
    int64_t out{};
    std::from_chars(text.data(), text.data() + text.size(), out); // an integer (floats.h)
    return out;
}

Int inputNanos(const number::Value& input, const Epoch& epoch) {
    if (input.kind == number::Kind::Integer)
        return wide::mul(wide::fromPattern(input.bits.data(), input.width, input.negative),
                         wide::fromI64(epoch.unit));

    if (!std::isfinite(input.f)) throw Error("finite");
    std::string decimal;
    number::toText(input, {}, decimal);
    std::string_view rest(decimal);
    const bool negative = rest.front() == '-';
    if (negative) rest.remove_prefix(1);
    const auto e = rest.find('e');
    int exponent = 0;
    if (e != rest.npos) {
        auto exp = rest.substr(e + 1);
        if (exp.front() == '+') exp.remove_prefix(1);
        std::from_chars(exp.data(), exp.data() + exp.size(), exponent); // an integer (floats.h)
        rest = rest.substr(0, e);
    }
    const auto point = rest.find('.');
    if (point != rest.npos) exponent -= static_cast<int>(rest.size() - point - 1);
    Int digits;
    const auto ten = wide::fromU64(10);
    for (const char digit : rest)
        if (digit != '.') digits = wide::add(wide::mul(digits, ten), wide::fromU64(digit - '0'));
    digits = wide::mul(digits, wide::fromI64(epoch.unit));
    if (wide::isZero(digits)) return digits;
    if (exponent > 30) throw Error("range");
    for (; exponent > 0; --exponent) digits = wide::mul(digits, ten);
    for (; exponent < 0; ++exponent) {
        Int q, r;
        wide::divide(digits, ten, q, r);
        if (!wide::isZero(r)) throw Error("precision");
        digits = q;
    }
    return negative ? wide::negate(digits) : digits;
}

Date fromUnix(const Int& nanos, std::optional<int> offset = 0) {
    Int days, remainder;
    wide::divide(nanos, wide::fromI64(kDay), days, remainder);
    Date result{asI64(days), asI64(remainder), offset, {}};
    if (result.nano < 0) {
        if (result.day == INT64_MIN) throw Error("range");
        --result.day;
        result.nano += kDay;
    }
    checkRange(result.day);
    return result;
}

Int localNanos(const Date& date) {
    return wide::add(scale(date.day, kDay), wide::fromI64(date.nano));
}

Int utcNanos(const Date& date) {
    if (!date.offset) throw Error("offsetNeeded");
    return wide::sub(localNanos(date), scale(*date.offset, kSecond));
}

std::string decimalSeconds(const Int& nanos) {
    Int q, r;
    wide::divide(wide::absolute(nanos), wide::fromI64(kSecond), q, r);
    std::string output = wide::isNegative(nanos) ? "-" : "";
    output += wide::toDecimal(q);
    if (!wide::isZero(r)) {
        auto fraction = padded(asI64(r), 9);
        fraction.erase(fraction.find_last_not_of('0') + 1);
        output += "." + fraction;
    }
    return output;
}

std::vector<uint8_t> integer(const Int& value) {
    const auto width = wide::narrowest(value);
    std::vector<uint8_t> bits(width / 8);
    wide::toPattern(value, width, bits.data());
    return number::integerAt(bits.data(), width, wide::isNegative(value));
}

Date dosDate(const number::Value& input) {
    const Epoch dos{"dos", 1};
    Int value;
    try {
        value = inputNanos(input, dos);
    } catch (const Error&) {
        throw Error("dosRange");
    }
    if (!wide::fits(value, 32, false)) throw Error("dosRange");
    const auto bits = static_cast<uint32_t>(asI64(value));
    const auto year = 1980 + (bits >> 25);
    const auto month = (bits >> 21) & 15;
    const auto day = (bits >> 16) & 31;
    const auto hour = (bits >> 11) & 31;
    const auto minute = (bits >> 5) & 63;
    const auto second = (bits & 31) * 2;
    if (!month || month > 12) throw Error("field", "DOS month");
    if (!day || day > static_cast<unsigned>(monthDays(year, month)))
        throw Error("field", "DOS day");
    if (hour > 23) throw Error("field", "DOS hour");
    if (minute > 59) throw Error("field", "DOS minute");
    if (second > 59) throw Error("field", "DOS second");
    return {civilDay(year, month, day),
            (hour * 3600 + minute * 60 + second) * kSecond,
            std::nullopt,
            {}};
}

std::vector<uint8_t> dosNumber(const Date& date) {
    if (date.offset) throw Error("dosZone");
    const auto c = civil(date.day);
    if (c.year < 1980 || c.year > 2107) throw Error("dosYear");
    if (date.nano % (2 * kSecond)) throw Error("dosStep");
    const auto s = date.nano / kSecond;
    return integer(wide::fromI64(((c.year - 1980) << 25) | (c.month << 21) | (c.day << 16) |
                                 ((s / 3600) << 11) | ((s / 60 % 60) << 5) | (s % 60 / 2)));
}

Int gpsToUtc(const Int& gps) {
    for (auto i = std::rbegin(leaps); i != std::rend(leaps); ++i) {
        const auto boundary = scale(i->utc + i->offset, kSecond);
        if (wide::compare(gps, boundary) >= 0) return wide::sub(gps, scale(i->offset, kSecond));
        if (wide::compare(gps, wide::sub(boundary, wide::fromI64(kSecond))) >= 0)
            throw Error("leapSecond");
    }
    return gps;
}

Int utcToGps(const Int& utc) {
    for (auto i = std::rbegin(leaps); i != std::rend(leaps); ++i)
        if (wide::compare(utc, scale(i->utc, kSecond)) >= 0)
            return wide::add(utc, scale(i->offset, kSecond));
    return utc;
}

std::string finerEpoch(int64_t remainder) {
    if (remainder % 1000000 == 0) return "milliseconds: choose UNIX ms";
    if (remainder % 1000 == 0) return "microseconds: choose UNIX µs";
    return "nanoseconds: choose UNIX ns";
}

Date moveMonths(Date date, int64_t months) {
    const auto c = civil(date.day);
    const auto target = c.year * 12 + c.month - 1 + months;
    const auto year = floorDiv(target, 12);
    const auto month = static_cast<int>(floorMod(target, 12) + 1);
    date.day = civilDay(year, month, std::min(c.day, monthDays(year, month)));
    return date;
}

Duration readDuration(std::string_view text) {
    int sign = 1;
    if (text.starts_with("-") || text.starts_with("+")) {
        if (text.front() == '-') sign = -1;
        text.remove_prefix(1);
    }
    if (!text.starts_with("P")) throw Error("duration");
    text.remove_prefix(1);
    Duration result;
    bool time = false;
    int last = -1;
    while (!text.empty()) {
        if (!time && text.starts_with("T")) {
            time = true;
            text.remove_prefix(1);
            if (text.empty()) throw Error("duration");
        }
        const auto split = text.find_first_not_of("0123456789");
        if (split == 0 || split == text.npos) throw Error("duration");
        uint64_t value{};
        const auto parsed =
            std::from_chars(text.data(), text.data() + split, value); // an integer (floats.h)
        if (parsed.ec != std::errc{} || value > 600000000000000000ULL) throw Error("range");
        text.remove_prefix(split);
        int64_t fraction = 0;
        bool fractional = false;
        if (text.starts_with(".") || text.starts_with(",")) {
            fractional = true;
            text.remove_prefix(1);
            const auto digits = text.find_first_not_of("0123456789");
            if (digits == 0 || digits == text.npos) throw Error("duration");
            if (digits > 9) throw Error("precision");
            for (size_t i = 0; i < digits; ++i) fraction = fraction * 10 + text[i] - '0';
            for (size_t i = digits; i < 9; ++i) fraction *= 10;
            text.remove_prefix(digits);
        }
        const auto order = time ? std::string_view("HMS").find(text.front())
                                : std::string_view("YMWD").find(text.front());
        if (order == std::string_view::npos || (fractional && (!time || order != 2)))
            throw Error("duration");
        const int index = static_cast<int>(order) + (time ? 4 : 0);
        if (index <= last) throw Error("duration");
        last = index;
        text.remove_prefix(1);
        if (index < 2) {
            if (value > static_cast<uint64_t>(24 * kMaxYear)) throw Error("range");
            result.months += static_cast<int64_t>(value) * (index == 0 ? 12 : 1);
        } else {
            constexpr std::array units{7 * kDay, kDay, 3600 * kSecond, 60 * kSecond, kSecond};
            result.nanos =
                wide::add(result.nanos, scale(static_cast<int64_t>(value), units[index - 2]));
            result.nanos = wide::add(result.nanos, wide::fromI64(fraction));
        }
    }
    if (last == -1) throw Error("duration");
    if (result.months > 24 * kMaxYear) throw Error("range");
    if (sign < 0) {
        result.months = -result.months;
        result.nanos = wide::negate(result.nanos);
    }
    return result;
}

std::string isoDuration(const Int& delta, int64_t months, int sign) {
    std::string out = sign < 0 ? "-P" : "P";
    if (months >= 12) out += std::to_string(months / 12) + "Y";
    if (months % 12) out += std::to_string(months % 12) + "M";
    Int days, subDay;
    wide::divide(delta, wide::fromI64(kDay), days, subDay);
    if (!wide::isZero(days)) out += wide::toDecimal(days) + "D";
    auto remainder = asI64(subDay);
    if (remainder || out == "P") {
        out += 'T';
        if (remainder >= 3600 * kSecond) out += std::to_string(remainder / (3600 * kSecond)) + "H";
        remainder %= 3600 * kSecond;
        if (remainder >= 60 * kSecond) out += std::to_string(remainder / (60 * kSecond)) + "M";
        remainder %= 60 * kSecond;
        if (remainder || out.back() == 'T') out += decimalSeconds(wide::fromI64(remainder)) + "S";
    }
    return out;
}

} // namespace

Date fromEpoch(const number::Value& input, std::string_view id, std::string_view assume,
               std::string_view output) {
    if (id == "dos") return convertOffset(fillOffset(dosDate(input), assume), output);
    const auto& epoch = epochFor(id);
    auto nanos = wide::add(inputNanos(input, epoch), scale(epoch.base, kSecond));
    if (id == "gps") nanos = gpsToUtc(nanos);
    const auto offset = settingOffset(output);
    return fromUnix(wide::add(nanos, scale(offset, kSecond)), offset);
}

std::vector<uint8_t> toEpoch(const Date& date, std::string_view id) {
    if (id == "dos") return dosNumber(date);
    const auto& epoch = epochFor(id);
    auto nanos = utcNanos(date);
    if (id == "gps") nanos = utcToGps(nanos);
    nanos = wide::sub(nanos, scale(epoch.base, kSecond));
    if (id == "cocoa") {
        auto text = decimalSeconds(nanos);
        number::Options options;
        options.as = number::As::Float;
        const auto result = number::fromText(text, options);
        if (!result.why.empty()) throw Error("range");
        return result.value;
    }
    Int q, r;
    wide::divide(nanos, wide::fromI64(epoch.unit), q, r);
    if (!wide::isZero(r)) throw Error("fine", finerEpoch(floorMod(date.nano, kSecond)));
    return integer(q);
}

std::string unixSeconds(const Date& date) {
    return decimalSeconds(utcNanos(date));
}

Date shift(Date date, std::string_view duration) {
    const auto d = readDuration(duration);
    return fromUnix(wide::add(localNanos(moveMonths(date, d.months)), d.nanos), date.offset);
}

std::string difference(const Date& a, const Date& b, std::string_view form) {
    if (a.offset.has_value() != b.offset.has_value()) throw Error("mixed");
    const auto start = localNanos(a);
    auto endDate = b;
    if (a.offset) {
        endDate.nano += static_cast<int64_t>(*a.offset - *b.offset) * kSecond;
        endDate.day += floorDiv(endDate.nano, kDay);
        endDate.nano = floorMod(endDate.nano, kDay);
    }
    const auto end = localNanos(endDate);
    const auto delta = wide::sub(end, start);
    if (form == "seconds") return decimalSeconds(delta);
    const auto sign = wide::compare(end, start);
    if (form != "calendar" || sign == 0) return isoDuration(wide::absolute(delta), 0, sign);
    const auto ca = civil(a.day);
    const auto cb = civil(endDate.day);
    auto months = (cb.year - ca.year) * 12 + cb.month - ca.month;
    auto pivot = localNanos(moveMonths(a, months));
    if (wide::compare(pivot, end) == sign) {
        months -= sign;
        pivot = localNanos(moveMonths(a, months));
    }
    return isoDuration(wide::absolute(wide::sub(end, pivot)), months * sign, sign);
}

} // namespace bineye::date
