#pragma once
#include "date/date.h"

#include <re2/re2.h>

#include <vector>

namespace bineye::date {

enum class Field {
    Literal,
    Year,
    YearOfEra,
    ShortYear,
    WeekYear,
    Month,
    MonthName,
    Day,
    Ordinal,
    Weekday,
    WeekdayName,
    Week,
    Period,
    Hour,
    Hour12,
    Minute,
    Second,
    Fraction,
    Offset,
    Zone
};

struct Token {
    Field field;
    std::string spelling;
    std::string expression;
    unsigned width = 0;
};

using Pattern = std::vector<Token>;

Token yearToken(bool extended, bool basic);
Token numeric(Field field, std::string_view expression);
Token literal(std::string_view value);
std::optional<Date> match(std::string_view text, const RE2& regex, const Pattern& pattern,
                          bool email = false);
std::optional<Date> match(std::string_view text, const Pattern& pattern, bool email = false);
std::string expression(const Pattern& pattern);
Pattern readPattern(std::string_view text);
std::string render(const Date& date, const Pattern& pattern);
std::string_view weekdayName(int day);

} // namespace bineye::date
