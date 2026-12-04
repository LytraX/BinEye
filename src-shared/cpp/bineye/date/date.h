#pragma once
#include "core/number.h"
#include "core/wide.h"

#include <optional>
#include <string>
#include <string_view>

namespace bineye::date {

inline constexpr int64_t kMaxYear = 300000000000;
inline constexpr int64_t kSecond = 1000000000;
inline constexpr int64_t kDay = 86400 * kSecond;

struct Error {
    const char* key;
    std::string detail;
    explicit Error(const char* key, std::string detail = {})
        : key(key), detail(std::move(detail)) {}
};

// A local day and nanoseconds since its midnight. An absent offset denotes civil time.
struct Date {
    int64_t day = 0;
    int64_t nano = 0;
    std::optional<int> offset;
    std::string fraction;
};
struct Civil {
    int64_t year;
    int month;
    int day;
};
struct Week {
    int64_t year;
    int week;
};
struct Duration {
    int64_t months = 0;
    wide::Int nanos;
};

bool leap(int64_t year);
int monthDays(int64_t year, int month);
int64_t civilDay(int64_t year, int month, int day);
Civil civil(int64_t day);
int weekday(int64_t day);
Week week(int64_t day);
int64_t weekDay(int64_t year, int week, int weekday);
void checkRange(int64_t day);
int64_t floorDiv(int64_t value, int64_t divisor);
int64_t floorMod(int64_t value, int64_t divisor);
std::string padded(int64_t value, unsigned width);
std::string isoYear(int64_t year);
std::string offsetText(int offset, bool colon = true, bool zulu = true);
int readOffset(std::string_view text);
int settingOffset(std::string_view text);
Date convertOffset(Date date, std::string_view offset);
Date fillOffset(Date date, std::string_view offset);
std::string iso(const Date& date);
Date wire(std::string_view text);
Date parse(std::string_view text, std::string_view pattern);
std::string format(const Date& date, std::string_view pattern);
void checkPattern(std::string_view pattern);

Date fromEpoch(const number::Value& input, std::string_view epoch, std::string_view assume,
               std::string_view output);
std::vector<uint8_t> toEpoch(const Date& date, std::string_view epoch);
std::string unixSeconds(const Date& date);
Date shift(Date date, std::string_view duration);
std::string difference(const Date& a, const Date& b, std::string_view form);

} // namespace bineye::date
