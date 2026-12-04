#include "date/pattern.h"

#include <algorithm>
#include <array>
#include <charconv>
#include <cstdlib>
#include <map>

namespace bineye::date {
namespace {

constexpr std::array<std::string_view, 12> months{
    "January", "February", "March",     "April",   "May",      "June",
    "July",    "August",   "September", "October", "November", "December",
};
constexpr std::array<std::string_view, 7> weekdays{
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
};

bool letter(char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
}

char lower(char c) {
    return c >= 'A' && c <= 'Z' ? static_cast<char>(c + ('a' - 'A')) : c;
}

bool equalName(std::string_view a, std::string_view b) {
    return std::ranges::equal(a, b, {}, lower, lower);
}

template <size_t N>
std::string names(const std::array<std::string_view, N>& words, bool shortName) {
    std::string result = "(?i:";
    for (const auto word : words) {
        if (result.size() > 4) result += '|';
        result += shortName ? word.substr(0, 3) : word;
    }
    return result + ")";
}

template <size_t N>
int nameIndex(std::string_view text, const std::array<std::string_view, N>& words) {
    for (size_t i = 0; i < words.size(); ++i)
        if (equalName(text, text.size() == 3 ? words[i].substr(0, 3) : words[i]))
            return static_cast<int>(i + 1);
    throw Error("patternMatch");
}

std::string digits(unsigned width, unsigned max = 0) {
    auto range = std::to_string(width);
    if (max && max != width) range += "," + std::to_string(max);
    return "[0-9]{" + range + "}";
}

Token unicodeToken(std::string_view raw) {
    const auto n = static_cast<unsigned>(raw.size());
    Field field;
    std::string regex;
    switch (raw.front()) {
    case 'u':
    case 'Y':
        if (n > 12) throw Error("patternToken", std::string(raw));
        field = raw.front() == 'u' ? Field::Year : Field::WeekYear;
        regex = "[+-]?" + digits(n, 12);
        break;
    case 'y':
        if (n != 1 && n != 2 && n != 4) throw Error("patternToken", std::string(raw));
        field = n == 2 ? Field::ShortYear : Field::YearOfEra;
        regex = digits(n, n == 2 ? 2 : 12);
        break;
    case 'M':
        if (n > 4) throw Error("patternToken", std::string(raw));
        field = n >= 3 ? Field::MonthName : Field::Month;
        regex = n >= 3 ? names(months, n == 3) : digits(n, 2);
        break;
    case 'E':
        if (n > 4) throw Error("patternToken", std::string(raw));
        field = Field::WeekdayName;
        regex = names(weekdays, n != 4);
        break;
    case 'D':
        if (n > 3) throw Error("patternToken", std::string(raw));
        field = Field::Ordinal;
        regex = digits(n, 3);
        break;
    case 'S':
        if (n > 9) throw Error("patternToken", std::string(raw));
        field = Field::Fraction;
        regex = digits(n);
        break;
    case 'a':
    case 'z':
    case 'Z':
    case 'e':
        if (n != 1) throw Error("patternToken", std::string(raw));
        if (raw.front() == 'a') {
            field = Field::Period;
            regex = "(?i:am|pm)";
        } else if (raw.front() == 'z') {
            field = Field::Zone;
            regex = "[A-Za-z]+|[+-][0-9]{2}(?::?[0-9]{2})?";
        } else if (raw.front() == 'Z') {
            field = Field::Offset;
            regex = "[+-][0-9]{4}";
        } else {
            field = Field::Weekday;
            regex = digits(1);
        }
        break;
    case 'X':
    case 'x':
        if (n > 3) throw Error("patternToken", std::string(raw));
        field = Field::Offset;
        regex = n == 1   ? "[+-][0-9]{2}(?:[0-9]{2})?"
                : n == 2 ? "[+-][0-9]{4}"
                         : "[+-][0-9]{2}:[0-9]{2}";
        if (raw.front() == 'X') regex += "|[Zz]";
        break;
    case 'd':
        field = Field::Day;
        break;
    case 'w':
        field = Field::Week;
        break;
    case 'h':
        field = Field::Hour12;
        break;
    case 'H':
        field = Field::Hour;
        break;
    case 'm':
        field = Field::Minute;
        break;
    case 's':
        field = Field::Second;
        break;
    default:
        throw Error("patternToken", std::string(raw));
    }
    if (regex.empty()) {
        if (n > 2) throw Error("patternToken", std::string(raw));
        regex = digits(n, 2);
    }
    return {field, std::string(raw), std::move(regex), n};
}

void addPosix(Pattern& pattern, char code) {
    constexpr std::string_view codes = "YymdjHIMSpaAbBZGVu";
    constexpr std::array<std::string_view, 18> equivalents{
        "uuuu", "yy",  "MM",   "dd",  "DDD",  "HH", "hh",   "mm", "ss",
        "a",    "EEE", "EEEE", "MMM", "MMMM", "z",  "YYYY", "ww", "e",
    };
    if (auto index = codes.find(code); index != codes.npos) {
        pattern.push_back(unicodeToken(equivalents[index]));
    } else {
        switch (code) {
        case 'e':
            pattern.push_back({Field::Day, "%e", " [0-9]|[0-9]{2}", 2});
            break;
        case 'f':
            pattern.push_back({Field::Fraction, "%f", digits(1, 6), 6});
            break;
        case 'N':
            pattern.push_back({Field::Fraction, "%N", digits(1, 9), 9});
            break;
        case 'z':
            pattern.push_back({Field::Offset, "%z", "[Zz]|[+-][0-9]{2}:?[0-9]{2}", 2});
            break;
        case '%':
            pattern.push_back(literal("%"));
            break;
        case 'F':
        case 'T': {
            const auto fields = code == 'F' ? std::string_view("Ymd") : std::string_view("HMS");
            for (size_t i = 0; i < fields.size(); ++i) {
                if (i) pattern.push_back(literal(code == 'F' ? "-" : ":"));
                addPosix(pattern, fields[i]);
            }
            break;
        }
        default:
            throw Error("patternToken", std::string("%") + code);
        }
    }
}

int64_t checkedNumber(std::string_view text) {
    if (text.starts_with("+") || text.starts_with(" ")) text.remove_prefix(1);
    int64_t value{};
    auto result =
        std::from_chars(text.data(), text.data() + text.size(), value); // an integer (floats.h)
    if (result.ec == std::errc::result_out_of_range) throw Error("range");
    if (result.ec != std::errc{} || result.ptr != text.data() + text.size())
        throw Error("patternMatch");
    return value;
}

struct Fields {
    std::map<Field, int64_t> values;
    std::string fraction;
    bool isoFraction = false;
    void put(Field field, int64_t value) {
        const auto [it, inserted] = values.emplace(field, value);
        if (!inserted && it->second != value) throw Error("conflict");
    }
    int64_t get(Field field, int64_t fallback = 0) const {
        const auto it = values.find(field);
        return it == values.end() ? fallback : it->second;
    }
    bool has(Field field) const { return values.contains(field); }
};

void capture(Fields& fields, const Token& token, std::string_view value, bool email) {
    auto field = token.field;
    int64_t number{};
    switch (field) {
    case Field::MonthName:
        field = Field::Month;
        number = nameIndex(value, months);
        break;
    case Field::WeekdayName:
        field = Field::Weekday;
        number = nameIndex(value, weekdays);
        break;
    case Field::Period:
        number = lower(value.front()) == 'p';
        break;
    case Field::Fraction:
        if (value.size() > 9) throw Error("precision");
        if (fields.fraction.empty()) fields.fraction = value;
        fields.isoFraction = token.width == 0;
        number = checkedNumber(value);
        for (size_t n = value.size(); n < 9; ++n) number *= 10;
        break;
    case Field::Zone:
    case Field::Offset:
        if (email &&
            (value == "-0000" || (value.size() == 1 && letter(value.front()) &&
                                  lower(value.front()) != 'j' && lower(value.front()) != 'z')))
            return;
        field = Field::Offset;
        number = readOffset(value);
        break;
    case Field::ShortYear:
        field = Field::Year;
        number = checkedNumber(value);
        number += number >= 50 ? 1900 : 2000;
        break;
    case Field::YearOfEra:
        field = Field::Year;
        number = checkedNumber(value);
        if (number < 1) throw Error("field", "year of era");
        break;
    case Field::Year:
        number = checkedNumber(value);
        if (email && value.size() == 2) number += number >= 50 ? 1900 : 2000;
        if (email && value.size() == 3) number += 1900;
        break;
    default:
        number = checkedNumber(value);
        break;
    }
    fields.put(field, number);
}

Date fromFields(const Fields& f) {
    const auto bounded = [&](Field field, std::string_view label, int min, int max,
                             int fallback = 0) {
        const auto n = f.get(field, fallback);
        if (n < min || n > max) throw Error("field", std::string(label));
        return static_cast<int>(n);
    };
    const auto checkedYear = [&](Field field, int64_t limit) {
        const auto y = f.get(field);
        if (y < -limit || y > limit) throw Error("range");
        return y;
    };

    std::optional<int64_t> day;
    const auto acceptDay = [&](int64_t candidate) {
        if (day && *day != candidate) throw Error("conflict");
        day = candidate;
    };
    const auto year = checkedYear(Field::Year, kMaxYear);
    const auto dayOfWeek = bounded(Field::Weekday, "weekday", 1, 7, 1);
    if (f.has(Field::Week)) {
        if (!f.has(Field::WeekYear) && !f.has(Field::Year)) throw Error("patternDate");
        if (!f.has(Field::Weekday)) throw Error("patternDate");
        const auto wy = f.has(Field::WeekYear) ? checkedYear(Field::WeekYear, kMaxYear + 1) : year;
        acceptDay(weekDay(wy, bounded(Field::Week, "ISO week", 1, 53), dayOfWeek));
    }
    if (f.has(Field::Year) && f.has(Field::Ordinal))
        acceptDay(civilDay(year, 1, 1) +
                  bounded(Field::Ordinal, "day of the year", 1, 365 + leap(year)) - 1);
    if (f.has(Field::Year) && f.has(Field::Month) && f.has(Field::Day)) {
        const auto month = bounded(Field::Month, "month", 1, 12);
        acceptDay(civilDay(year, month,
                           bounded(Field::Day, "day of the month", 1, monthDays(year, month))));
    }
    if (!day) throw Error("patternDate");
    checkRange(*day);
    const auto c = civil(*day);
    if ((f.has(Field::Month) && f.get(Field::Month) != c.month) ||
        (f.has(Field::Day) && f.get(Field::Day) != c.day) ||
        (f.has(Field::WeekYear) && f.get(Field::WeekYear) != week(*day).year) ||
        (f.has(Field::Ordinal) && f.get(Field::Ordinal) != *day - civilDay(c.year, 1, 1) + 1) ||
        (f.has(Field::Year) && year != c.year) ||
        (f.has(Field::Weekday) && dayOfWeek != weekday(*day)))
        throw Error("conflict");

    int hour = bounded(Field::Hour, "hour", 0, 23);
    if (f.has(Field::Hour12)) {
        if (!f.has(Field::Period)) throw Error("patternDate");
        const auto onClock = bounded(Field::Hour12, "12-hour clock hour", 1, 12);
        const auto converted = onClock % 12 + static_cast<int>(f.get(Field::Period)) * 12;
        if (f.has(Field::Hour) && hour != converted) throw Error("conflict");
        hour = converted;
    }
    if (f.has(Field::Period) && hour / 12 != f.get(Field::Period)) throw Error("conflict");
    if (f.get(Field::Second) == 60) throw Error("leapSecond");
    const auto minute = bounded(Field::Minute, "minute", 0, 59);
    const auto second = bounded(Field::Second, "second", 0, 59);
    const auto offset =
        f.has(Field::Offset) ? std::optional(static_cast<int>(f.get(Field::Offset))) : std::nullopt;
    const auto fractionUnit = !f.isoFraction || f.has(Field::Second) ? 1
                              : f.has(Field::Minute)                 ? 60
                                                                     : 3600;
    return {*day,
            (hour * 3600 + minute * 60 + second) * kSecond + f.get(Field::Fraction) * fractionUnit,
            offset, f.fraction};
}

std::string fieldText(const Date& date, const Civil& c, const Token& token) {
    const auto seconds = date.nano / kSecond;
    const auto w = token.width;
    switch (token.field) {
    case Field::Literal:
        return token.spelling;
    case Field::Year:
        return padded(c.year, w);
    case Field::YearOfEra:
        return padded(c.year > 0 ? c.year : 1 - c.year, w);
    case Field::ShortYear:
        return padded((c.year > 0 ? c.year : 1 - c.year) % 100, 2);
    case Field::WeekYear:
        return padded(week(date.day).year, w);
    case Field::Month:
        return padded(c.month, w);
    case Field::MonthName: {
        auto name = months[c.month - 1];
        return std::string(w == 3 ? name.substr(0, 3) : name);
    }
    case Field::Day: {
        if (token.spelling == "%e" && c.day < 10) return " " + std::to_string(c.day);
        return padded(c.day, w);
    }
    case Field::Ordinal:
        return padded(date.day - civilDay(c.year, 1, 1) + 1, w);
    case Field::Weekday:
        return std::to_string(weekday(date.day));
    case Field::WeekdayName: {
        auto name = weekdayName(weekday(date.day));
        return std::string(w != 4 ? name.substr(0, 3) : name);
    }
    case Field::Week:
        return padded(week(date.day).week, w);
    case Field::Period:
        return seconds < 43200 ? "AM" : "PM";
    case Field::Hour:
        return padded(seconds / 3600, w);
    case Field::Hour12:
        return padded((seconds / 3600 + 11) % 12 + 1, w);
    case Field::Minute:
        return padded(seconds / 60 % 60, w);
    case Field::Second:
        return padded(seconds % 60, w);
    case Field::Fraction:
        return padded(date.nano % kSecond, 9).substr(0, w);
    case Field::Offset: {
        if (!date.offset) return {};
        const auto code = token.spelling.front();
        auto text = offsetText(*date.offset, w == 3, code == 'X');
        if (w == 1 && code != 'Z' && *date.offset % 3600 == 0 && text.size() == 5) text.resize(3);
        return text;
    }
    case Field::Zone:
        if (!date.offset) return {};
        return *date.offset == 0 ? "UTC" : offsetText(*date.offset);
    }
    return {};
}

} // namespace

std::string_view weekdayName(int day) {
    return weekdays.at(day - 1);
}

Token yearToken(bool extended, bool basic) {
    if (!extended) return numeric(Field::Year, "[0-9]{4}");
    return numeric(Field::Year, basic ? "[+-][0-9]{4,12}|[0-9]{4}" : "[+-][0-9]{4,}|[0-9]{4}");
}

Token numeric(Field field, std::string_view regex) {
    return {field, {}, std::string(regex)};
}

Token literal(std::string_view value) {
    return {Field::Literal, std::string(value), {}};
}

Pattern readPattern(std::string_view text) {
    if (text.empty()) throw Error("patternEmpty");
    if (text.size() > 4096) throw Error("patternLong");
    Pattern result;
    const bool posix = text.find('%') != text.npos;
    for (size_t i = 0; i < text.size();) {
        const char c = text[i++];
        if (posix && c == '%') {
            if (i == text.size()) throw Error("patternToken", "%");
            if (text.substr(i).starts_with(":z")) {
                result.push_back({Field::Offset, "%:z", "[+-][0-9]{2}:[0-9]{2}", 3});
                i += 2;
            } else {
                addPosix(result, text[i++]);
            }
        } else if (!posix && c == '\'') {
            std::string value;
            bool closed = false;
            if (i < text.size() && text[i] == '\'') {
                ++i;
                value = "'";
                closed = true;
            }
            while (!closed && i < text.size()) {
                const auto next = text[i++];
                if (next != '\'')
                    value += next;
                else if (i < text.size() && text[i] == '\'') {
                    ++i;
                    value += '\'';
                } else
                    closed = true;
            }
            if (!closed) throw Error("patternQuote");
            result.push_back(literal(value));
        } else if (!posix && letter(c)) {
            const auto first = i - 1;
            while (i < text.size() && text[i] == c) ++i;
            result.push_back(unicodeToken(text.substr(first, i - first)));
        } else {
            const auto first = i - 1;
            while (i < text.size() &&
                   (posix ? text[i] != '%' : text[i] != '\'' && !letter(text[i])))
                ++i;
            result.push_back(literal(text.substr(first, i - first)));
        }
    }
    return result;
}

std::string expression(const Pattern& pattern) {
    std::string regex;
    for (const auto& token : pattern) {
        if (token.field == Field::Literal)
            regex += RE2::QuoteMeta(token.spelling);
        else
            regex += "(" + token.expression + ")";
    }
    return regex;
}

std::optional<Date> match(std::string_view text, const RE2& regex, const Pattern& pattern,
                          bool email) {
    if (!regex.ok()) throw Error("patternLong");
    std::vector<re2::StringPiece> groups(static_cast<size_t>(regex.NumberOfCapturingGroups()) + 1);
    if (!regex.Match(text, 0, text.size(), RE2::ANCHOR_BOTH, groups.data(),
                     static_cast<int>(groups.size())))
        return std::nullopt;
    Fields fields;
    size_t i = 1;
    for (const auto& token : pattern) {
        if (token.field == Field::Literal) continue;
        const auto& group = groups.at(i++);
        if (!group.empty())
            capture(fields, token, std::string_view(group.data(), group.size()), email);
    }
    return fromFields(fields);
}

std::optional<Date> match(std::string_view text, const Pattern& pattern, bool email) {
    RE2::Options options;
    options.set_log_errors(false);
    const RE2 regex(expression(pattern), options);
    return match(text, regex, pattern, email);
}

std::string render(const Date& date, const Pattern& pattern) {
    const auto c = civil(date.day);
    std::string out;
    for (const auto& token : pattern) out += fieldText(date, c, token);
    return out;
}

void checkPattern(std::string_view pattern) {
    readPattern(pattern);
}

} // namespace bineye::date
