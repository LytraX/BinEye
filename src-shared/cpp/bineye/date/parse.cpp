#include "date/date.h"
#include "date/pattern.h"

#include <array>

namespace bineye::date {
namespace {

using enum Field;

struct Reader {
    Pattern pattern;
    RE2 regex;
    bool email;

    Reader(Pattern p, std::string source, bool email = false)
        : pattern(std::move(p)), regex(source), email(email) {}

    std::optional<Date> read(std::string_view text) const {
        return match(text, regex, pattern, email);
    }
};

Reader isoReader(bool basic, bool onlyWire) {
    Pattern tokens;
    const auto add = [&](Field field, std::string_view regex) {
        tokens.push_back(numeric(field, regex));
        return "(" + std::string(regex) + ")";
    };
    const auto sep = basic ? "" : "-";
    const auto timeSep = basic ? "" : ":";
    const auto year = yearToken(true, basic);
    tokens.push_back(year);
    std::string regex = "(" + year.expression + ")" + sep;
    if (!onlyWire) regex += "(?:";
    regex += add(Month, "[0-9]{2}");
    regex += sep;
    regex += add(Day, "[0-9]{2}");
    if (!onlyWire) {
        regex += "|" + add(Ordinal, "[0-9]{3}");
        regex += ")";
    }
    regex += onlyWire ? "T" : "(?:[Tt ]";
    regex += add(Hour, "[0-9]{2}");
    if (!onlyWire) regex += "(?:";
    regex += timeSep;
    regex += add(Minute, "[0-9]{2}");
    if (!onlyWire) regex += "(?:";
    regex += timeSep;
    regex += add(Second, "[0-9]{2}");
    if (!onlyWire) regex += ")?)?";
    regex += onlyWire ? "(?:\\." : "(?:[.,]";
    regex += add(Fraction, "[0-9]+") + ")?";
    if (!onlyWire) regex += ")?";
    if (onlyWire) {
        regex += add(Offset, basic ? "Z|[+-][0-9]{4}" : "Z|[+-][0-9]{2}:[0-9]{2}") + "?";
    } else {
        regex += "(?: ?" + add(Offset, "[A-Za-z]+|[+-][0-9]{2}(?::?[0-9]{2})?") + ")?";
    }
    return {std::move(tokens), std::move(regex)};
}

Reader calendarWeekReader(bool basic) {
    const auto sep = basic ? "" : "-";
    const auto timeSep = basic ? "" : ":";
    auto year = yearToken(true, basic);
    year.field = WeekYear;
    Pattern tokens{
        year,
        numeric(Week, "[0-9]{2}"),
        numeric(Weekday, "[0-9]"),
        numeric(Hour, "[0-9]{2}"),
        numeric(Minute, "[0-9]{2}"),
        numeric(Second, "[0-9]{2}"),
        numeric(Fraction, "[0-9]+"),
        numeric(Offset, "[A-Za-z]+|[+-][0-9]{2}(?::?[0-9]{2})?"),
    };
    const auto group = [&](size_t i) { return "(" + tokens[i].expression + ")"; };
    auto regex = group(0) + sep + "[Ww]" + group(1) + sep + group(2) + "(?:[Tt ]" + group(3) +
                 "(?:" + timeSep + group(4) + "(?:" + timeSep + group(5) +
                 ")?)?"
                 "(?:[.,]" +
                 group(6) + ")?)?(?: ?" + group(7) + ")?";
    return {std::move(tokens), std::move(regex)};
}

Reader custom(std::string_view text) {
    auto p = readPattern(text);
    auto regex = expression(p);
    return {std::move(p), std::move(regex)};
}

Reader emailReader() {
    auto p = readPattern("EEE d MMM u HH:mm:ss z");
    Pattern fields{p[0], p[2], p[4], numeric(Year, "[0-9]{2,}"), p[8], p[10], p[12], p[14]};
    const auto group = [&](size_t i) { return "(" + fields[i].expression + ")"; };
    auto regex = "(?:" + group(0) + " ?, ?)?" + group(1) + " " + group(2) + " " + group(3) + " " +
                 group(4) + " ?: ?" + group(5) + "(?: ?: ?" + group(6) + ")? " + group(7);
    return {std::move(fields), std::move(regex), true};
}

std::string emailText(std::string_view text) {
    std::string out;
    bool space = false;
    bool escaped = false;
    size_t comment = 0;
    for (size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        if (escaped) {
            escaped = false;
        } else if (comment && c == '\\') {
            escaped = true;
        } else if (c == '(') {
            ++comment;
            space = true;
        } else if (comment) {
            if (c == ')') --comment;
        } else if (c == '\r' || c == '\n') {
            if (c == '\r' && i + 1 < text.size() && text[i + 1] == '\n') ++i;
            if (i + 1 == text.size() || (text[i + 1] != ' ' && text[i + 1] != '\t')) return {};
            space = true;
        } else if (c == ' ' || c == '\t') {
            space = true;
        } else {
            if (space && !out.empty()) out += ' ';
            out += c;
            space = false;
        }
    }
    if (comment || escaped) return {};
    return out;
}

std::string_view noFinalBreak(std::string_view text) {
    if (text.ends_with("\r\n"))
        text.remove_suffix(2);
    else if (text.ends_with("\n") || text.ends_with("\r"))
        text.remove_suffix(1);
    return text;
}

Date atUnix(std::string_view input) {
    const auto integer =
        number::fromText(input, {number::Mark::Dot, number::Group::None, number::As::Integer});
    if (integer.why == "tooWide") throw Error("range");
    if (!integer.why.empty()) throw Error("patternMatch");
    return fromEpoch(number::read(integer.value).value, "unixSeconds", "none", "UTC");
}

std::optional<Date> readIso(std::string_view text) {
    static const auto isoExtended = isoReader(false, false);
    static const auto isoBasic = isoReader(true, false);
    static const auto weekExtended = calendarWeekReader(false);
    static const auto weekBasic = calendarWeekReader(true);
    for (const auto* reader : {&isoExtended, &isoBasic, &weekExtended, &weekBasic})
        if (auto date = reader->read(text)) return date;
    return std::nullopt;
}

std::optional<Date> readHttp(std::string_view text) {
    static const auto http = custom("EEE, dd MMM uuuu HH:mm:ss 'GMT'");
    static const auto oldHttp = custom("EEEE, dd-MMM-yy HH:mm:ss 'GMT'");
    static const auto asctime = custom("%a %b %e %T %Y");
    for (const auto* reader : {&http, &oldHttp, &asctime})
        if (auto date = reader->read(text)) return fillOffset(*date, "UTC");
    return std::nullopt;
}

std::optional<Date> readLog(std::string_view text) {
    static const auto log = custom("dd/MMM/uuuu:HH:mm:ss Z");
    if (text.starts_with("[") && text.ends_with("]")) text = text.substr(1, text.size() - 2);
    return log.read(text);
}

std::optional<Date> readEmail(std::string_view text) {
    static const auto email = emailReader();
    if (auto date = email.read(text)) return date;
    if (text.find_first_of("(\r\n\t") != text.npos || text.find("  ") != text.npos)
        return email.read(emailText(text));
    return std::nullopt;
}

Date autoDate(std::string_view text) {
    if (auto date = readIso(text)) return *date;
    static const RE2 unixTime("@([+-]?[0-9]+)");
    re2::StringPiece unixValue;
    if (RE2::FullMatch(text, unixTime, &unixValue))
        return atUnix(std::string_view(unixValue.data(), unixValue.size()));

    static const RE2 numericDate("([0-9]{1,2})[/.\\-]([0-9]{1,2})[/.\\-]([0-9]{2}|[0-9]{4})");
    int first, second;
    if (RE2::FullMatch(text, numericDate, &first, &second)) {
        if (first >= 1 && first <= 12 && second >= 1 && second <= 12) throw Error("ambiguous");
        throw Error("numeric");
    }
    static const RE2 relative(
        "(?i)(?:[+-]?[0-9]+ "
        "+[a-z]+.*|(?:next|last|this|today|tomorrow|yesterday|now|ago|noon|midnight)\\b.*|[a-z]+ "
        "+ago)");
    static const auto phpDay = custom("d MMMM uuuu");
    static const auto phpShortDay = custom("d MMM uuuu");
    static const auto phpMonth = custom("MMM d, uuuu");
    static const auto phpLongMonth = custom("MMMM d, uuuu");
    if (auto date = readHttp(text)) return *date;
    for (const auto* reader : {&phpDay, &phpShortDay, &phpMonth, &phpLongMonth})
        if (auto date = reader->read(text)) return *date;
    if (auto date = readLog(text)) return *date;
    if (auto date = readEmail(text)) return *date;
    if (RE2::FullMatch(text, relative)) throw Error("relative");
    throw Error("autoMatch");
}

struct Preset {
    std::string_view name;
    std::string_view pattern;
};

constexpr std::array presets{
    Preset{"RFC 5322", "EEE, dd MMM uuuu HH:mm:ss Z"},
    Preset{"HTTP date", "EEE, dd MMM uuuu HH:mm:ss 'GMT'"},
    Preset{"Web server log", "dd/MMM/uuuu:HH:mm:ss Z"},
    Preset{"UNIX date", "%a %b %e %T %Z %Y"},
    Preset{"ISO week date", "YYYY-'W'ww-e"},
};

const Preset* presetFor(std::string_view name) {
    for (const auto& preset : presets)
        if (name == preset.name) return &preset;
    return nullptr;
}

} // namespace

Date wire(std::string_view text) {
    static const auto extended = isoReader(false, true);
    static const auto basic = isoReader(true, true);
    for (const auto* reader : {&extended, &basic})
        if (auto result = reader->read(text)) return *result;
    throw Error("wire");
}

Date parse(std::string_view text, std::string_view pattern) {
    text = noFinalBreak(text);
    if (pattern == "Auto") return autoDate(text);
    std::optional<Date> result;
    if (pattern == "ISO 8601") {
        result = readIso(text);
    } else if (pattern == "RFC 3339") {
        static const auto extended = isoReader(false, true);
        result = extended.read(text);
    } else if (pattern == "RFC 5322") {
        result = readEmail(text);
    } else if (pattern == "HTTP date") {
        result = readHttp(text);
    } else if (pattern == "Web server log") {
        result = readLog(text);
    } else if (pattern == "UNIX date") {
        static const auto withZone = custom("%a %b %e %T %Z %Y");
        static const auto civil = custom("%a %b %e %T %Y");
        result = withZone.read(text);
        if (!result) result = civil.read(text);
    } else {
        const auto* preset = presetFor(pattern);
        result = match(text, readPattern(preset ? preset->pattern : pattern));
    }
    if (result) return *result;
    throw Error("patternMatch");
}

std::string format(const Date& date, std::string_view pattern) {
    if (pattern == "ISO 8601" || pattern == "RFC 3339") return iso(date);
    auto value = date;
    if (const auto* preset = presetFor(pattern)) {
        pattern = preset->pattern;
        if (preset->name == "HTTP date") {
            if (value.offset)
                value = convertOffset(value, "UTC");
            else
                pattern = pattern.substr(0, pattern.size() - 6);
        } else if (!value.offset && pattern.ends_with(" Z")) {
            pattern.remove_suffix(2);
        } else if (!value.offset && preset->name == "UNIX date") {
            pattern = "%a %b %e %T %Y";
        }
    }
    return render(value, readPattern(pattern));
}

} // namespace bineye::date
