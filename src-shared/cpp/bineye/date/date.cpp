#include "date/date.h"

#include <algorithm>
#include <array>
#include <charconv>
#include <cstdlib>

namespace bineye::date {

int64_t floorDiv(int64_t value, int64_t divisor) {
    return value / divisor - (value % divisor < 0);
}

int64_t floorMod(int64_t value, int64_t divisor) {
    return value - floorDiv(value, divisor) * divisor;
}

bool leap(int64_t year) {
    return year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
}

int monthDays(int64_t year, int month) {
    constexpr std::array days{31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    return days.at(month - 1) + (month == 2 && leap(year));
}

// March starts the arithmetic year, so leap day is the last day of a 400-year cycle.
int64_t civilDay(int64_t year, int month, int day) {
    year -= month <= 2;
    const auto era = floorDiv(year, 400);
    const auto y = year - era * 400;
    const auto m = month + (month > 2 ? -3 : 9);
    return era * 146097 + y * 365 + y / 4 - y / 100 + (153 * m + 2) / 5 + day - 1 - 719468;
}

Civil civil(int64_t day) {
    const auto era = floorDiv(day + 719468, 146097);
    const auto d = day + 719468 - era * 146097;
    const auto y = (d - d / 1460 + d / 36524 - d / 146096) / 365;
    const auto doy = d - (365 * y + y / 4 - y / 100);
    const auto m = (5 * doy + 2) / 153;
    return {y + era * 400 + (m >= 10), static_cast<int>(m + (m < 10 ? 3 : -9)),
            static_cast<int>(doy - (153 * m + 2) / 5 + 1)};
}

int weekday(int64_t day) {
    return static_cast<int>(floorMod(day + 3, 7) + 1);
}

static int64_t weekStart(int64_t year) {
    const auto jan4 = civilDay(year, 1, 4);
    return jan4 - (weekday(jan4) - 1);
}

Week week(int64_t day) {
    auto year = civil(day + 4 - weekday(day)).year;
    return {year, static_cast<int>((day - weekStart(year)) / 7 + 1)};
}

int64_t weekDay(int64_t year, int number, int day) {
    if (day < 1 || day > 7) throw Error("field", "weekday");
    if (number < 1 || number > (weekStart(year + 1) - weekStart(year)) / 7)
        throw Error("field", "ISO week");
    return weekStart(year) + (number - 1) * 7 + day - 1;
}

void checkRange(int64_t day) {
    if (day < civilDay(-kMaxYear, 1, 1) || day >= civilDay(kMaxYear + 1, 1, 1))
        throw Error("range");
}

std::string padded(int64_t value, unsigned width) {
    auto digits = std::to_string(value < 0 ? -value : value);
    if (digits.size() < width) digits.insert(0, width - digits.size(), '0');
    if (value < 0) digits.insert(0, 1, '-');
    return digits;
}

std::string isoYear(int64_t year) {
    return (year > 9999 ? "+" : "") + padded(year, 4);
}

std::string offsetText(int offset, bool colon, bool zulu) {
    if (!offset && zulu) return "Z";
    const auto minutes = std::abs(offset) / 60;
    return (offset < 0 ? "-" : "+") + padded(minutes / 60, 2) + (colon ? ":" : "") +
           padded(minutes % 60, 2);
}

int readOffset(std::string_view text) {
    std::string upper(text);
    for (char& c : upper)
        if (c >= 'a' && c <= 'z') c -= 'a' - 'A';
    constexpr std::array names{"Z",   "UTC", "GMT", "UT",  "EST", "EDT",
                               "CST", "CDT", "MST", "MDT", "PST", "PDT"};
    constexpr std::array hours{0, 0, 0, 0, -5, -4, -6, -5, -7, -6, -8, -7};
    for (size_t i = 0; i < names.size(); ++i)
        if (upper == names[i]) return hours[i] * 3600;
    if (text.empty() || (text.front() != '+' && text.front() != '-'))
        throw Error("zone", std::string(text));
    auto pair = [&](size_t at) {
        if (at + 2 > text.size() || text[at] < '0' || text[at] > '9' || text[at + 1] < '0' ||
            text[at + 1] > '9')
            throw Error("field", "offset");
        return (text[at] - '0') * 10 + text[at + 1] - '0';
    };
    const int h = pair(1);
    int m = 0;
    if (text.size() == 5)
        m = pair(3);
    else if (text.size() == 6 && text[3] == ':')
        m = pair(4);
    else if (text.size() != 3)
        throw Error("field", "offset");
    if (h > 23 || m > 59) throw Error("field", "offset");
    return (text.front() == '-' ? -1 : 1) * (h * 60 + m) * 60;
}

int settingOffset(std::string_view text) {
    if (text == "UTC" || text == "Z") return 0;
    if (text.size() != 6 || (text.front() != '+' && text.front() != '-') || text[3] != ':')
        throw Error("field", "offset (use UTC or ±hh:mm)");
    return readOffset(text);
}

Date convertOffset(Date date, std::string_view offset) {
    if (offset == "given" || offset.empty()) return date;
    const int target = settingOffset(offset);
    if (!date.offset) return date;
    date.nano += static_cast<int64_t>(target - *date.offset) * kSecond;
    date.day += floorDiv(date.nano, kDay);
    date.nano = floorMod(date.nano, kDay);
    checkRange(date.day);
    date.offset = target;
    return date;
}

Date fillOffset(Date date, std::string_view offset) {
    if (!date.offset && offset != "none" && !offset.empty()) date.offset = settingOffset(offset);
    return date;
}

std::string iso(const Date& date) {
    const auto d = civil(date.day);
    const auto s = date.nano / kSecond;
    auto text = isoYear(d.year) + "-" + padded(d.month, 2) + "-" + padded(d.day, 2) + "T" +
                padded(s / 3600, 2) + ":" + padded(s / 60 % 60, 2) + ":" + padded(s % 60, 2);
    if (date.nano % kSecond) {
        auto fraction = padded(date.nano % kSecond, 9);
        fraction.erase(fraction.find_last_not_of('0') + 1);
        text += "." + fraction;
    }
    if (date.offset) text += offsetText(*date.offset);
    return text;
}

} // namespace bineye::date
