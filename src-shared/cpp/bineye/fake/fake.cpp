#include "fake.h"

#include "core/splitmix.h"
#include "date/date.h"
#include "password/password.h"
#include "record/format.h"
#include "record/json_value.h"
#include "text/unicode.h"
#include "text/utf8_reader.h"
#include "uuid/uuid.h"

#include <algorithm>
#include <array>
#include <bit>
#include <charconv>
#include <optional>
#include <span>
#include <tuple>
#include <unordered_set>

namespace bineye::fake {
namespace {

using namespace std::string_view_literals;

struct Names {
    std::string_view first, last;
};
struct Country {
    std::string_view id, name;
    Names pairs[2];
    std::string_view cities, cityEndings, streets, prefixes, suffixes, numbers, formats;
};

#include "lists.inc"

using List = std::vector<std::string_view>;

List split(std::string_view text) {
    List out;
    while (!text.empty()) {
        const size_t end = std::min(text.find('\n'), text.size());
        out.push_back(text.substr(0, end));
        text.remove_prefix(std::min(end + 1, text.size()));
    }
    return out;
}

// ---- 128 bits -----------------------------------------------------------------------------------

Wide add(Wide a, Wide b) {
    const uint64_t lo = a.lo + b.lo;
    return {a.hi + b.hi + (lo < a.lo ? 1 : 0), lo};
}

Wide sub(Wide a, Wide b) {
    return {a.hi - b.hi - (a.lo < b.lo ? 1 : 0), a.lo - b.lo};
}

bool less(Wide a, Wide b) {
    return a.hi != b.hi ? a.hi < b.hi : a.lo < b.lo;
}

bool isZero(Wide a) {
    return (a.hi | a.lo) == 0;
}

// The product's low 128 bits
Wide times(Wide a, uint32_t by) {
    const uint64_t low = (a.lo & 0xffffffff) * by;
    const uint64_t high = (a.lo >> 32) * by + (low >> 32);
    return {a.hi * by + (high >> 32), (high << 32) | (low & 0xffffffff)};
}

std::string decimal(Wide a) {
    if (!a.hi) return std::to_string(a.lo);
    std::string out;
    while (!isZero(a)) {
        uint32_t limbs[4] = {static_cast<uint32_t>(a.hi >> 32), static_cast<uint32_t>(a.hi),
                             static_cast<uint32_t>(a.lo >> 32), static_cast<uint32_t>(a.lo)};
        uint64_t rest = 0;
        for (uint32_t& limb : limbs) {
            rest = rest << 32 | limb;
            limb = static_cast<uint32_t>(rest / 1000000000);
            rest %= 1000000000;
        }
        a = {uint64_t{limbs[0]} << 32 | limbs[1], uint64_t{limbs[2]} << 32 | limbs[3]};
        std::string digits = std::to_string(rest);
        if (!isZero(a)) digits.insert(0, 9 - digits.size(), '0');
        out.insert(0, digits);
    }
    return out;
}

// a + b
Signed sum(Signed a, Wide b) {
    if (!a.negative) return {false, add(a.size, b)};
    if (less(b, a.size)) return {true, sub(a.size, b)};
    return {false, sub(b, a.size)};
}

Signed sum(Signed a, Signed b) {
    if (!b.negative) return sum(a, b.size);
    // -(-a + |b|)
    Signed r = sum(Signed{!a.negative && !isZero(a.size), a.size}, b.size);
    r.negative = !r.negative && !isZero(r.size);
    return r;
}

// ---- the fields ---------------------------------------------------------------------------------

constexpr std::array<std::string_view, 16> kKinds = {
    "row",  "name", "email", "company", "city",    "address", "country", "number",
    "bool", "date", "words", "oneOf",   "pattern", "uuid",    "ip",      "password"};
constexpr size_t kMaxItems = 10000;
constexpr size_t kMaxPattern = 1000;
constexpr int kMaxPlaces = 18;
constexpr size_t kMaxWhole = 20; // digits before the point
constexpr uint64_t kMaxId = 0xffffffff;

using record::JsonValue;

class Reader {
public:
    explicit Reader(const JsonValue& v) : v_(v) {}

    Field read() {
        if (!v_.isObject()) bad("a field isn't an object");
        const JsonValue* id = v_.find("id");
        if (!id) bad("a field has no id");
        f_.id = static_cast<uint64_t>(whole(*id, "id", 1, kMaxId));
        field_ = std::to_string(f_.id);
        const JsonValue* name = v_.find("name");
        if (!name || !name->isString()) bad("field " + field_ + " has no name");
        f_.name = name->text;
        if (f_.name.empty()) throw Problem{"nameEmpty", {{"fieldRef", field_}}};
        const JsonValue* kind = v_.find("kind");
        if (!kind || !kind->isString()) bad("field " + field_ + " has no kind");
        const auto at = std::find(kKinds.begin(), kKinds.end(), kind->text);
        if (at == kKinds.end()) bad("field " + field_ + " has an unknown kind, " + kind->text);
        f_.kind = static_cast<Kind>(at - kKinds.begin());
        settings();
        for (const auto& [key, value] : v_.members) {
            if (std::find(known_.begin(), known_.end(), key) == known_.end())
                bad("a field of the kind " + kind->text + " has no setting " + key);
        }
        return std::move(f_);
    }

    [[noreturn]] static void bad(const std::string& reason) {
        throw Problem{"fieldsInvalid", {{"reason", reason}}};
    }

private:
    [[noreturn]] void refuse(const char* key,
                             std::vector<std::pair<std::string, std::string>> values = {}) {
        values.insert(values.begin(), {{"fieldRef", field_}, {"fieldName", f_.name}});
        throw Problem{key, std::move(values)};
    }

    const JsonValue* setting(const char* key) {
        known_.push_back(key);
        return v_.find(key);
    }

    int64_t whole(const JsonValue& v, const char* key, int64_t least, int64_t most) {
        const auto outside = [&] {
            refuse("settingRange", {{"setting", key},
                                    {"least", std::to_string(least)},
                                    {"most", std::to_string(most)}});
        };
        if (!v.isNumber() || v.text.empty() || v.text.size() > 10 ||
            v.text.find_first_not_of("0123456789") != std::string::npos)
            outside();
        const int64_t n = std::stoll(v.text);
        if (n < least || n > most) outside();
        return n;
    }

    void whole(int& into, const char* key, int least, int most) {
        if (const JsonValue* v = setting(key)) into = static_cast<int>(whole(*v, key, least, most));
    }

    void flag(bool& into, const char* key) {
        const JsonValue* v = setting(key);
        if (v && !v->isBool()) bad(std::string(key) + " is true or false");
        if (v) into = v->type == JsonValue::Type::True;
    }

    void text(std::string& into, const char* key) {
        const JsonValue* v = setting(key);
        if (v && !v->isString()) bad(std::string(key) + " is a text");
        if (v) into = v->text;
    }

    void password() {
        password::Options o;
        std::string of = "characters";
        text(of, "of");
        if (of != "characters" && of != "words") bad("of is characters or words");
        o.words = of == "words";
        o.length = password::kFakeLength;
        whole(o.length, "length", 1, password::kMostLength);
        flag(o.lower, "lower");
        flag(o.upper, "upper");
        flag(o.digits, "digits");
        flag(o.symbols, "symbols");
        text(o.symbolSet, "symbolSet");
        std::string sets;
        bool isSet = o.symbolSet == "own";
        for (const auto& set : password::kSymbolSets) {
            sets += std::string(set.id) + ", ";
            isSet = isSet || set.id == o.symbolSet;
        }
        if (!isSet) bad("symbolSet is one of " + sets + "own");
        text(o.ownSymbols, "ownSymbols");
        flag(o.oneOfEach, "oneOfEach");
        flag(o.noLookAlikes, "noLookAlikes");
        text(o.leaveOut, "leaveOut");
        flag(o.letterFirst, "letterFirst");
        flag(o.groups, "groups");
        whole(o.groupSize, "groupSize", 1, password::kMostGroupSize);
        text(o.groupSeparator, "groupSeparator");
        whole(o.wordCount, "words", 1, password::kMostWords);
        text(o.wordSeparator, "wordSeparator");
        flag(o.capitals, "capitals");
        flag(o.addDigit, "addDigit");
        try {
            f_.password = std::make_shared<const password::Generator>(std::move(o));
        } catch (const password::Problem& p) {
            if (p.key == "kindEmpty") refuse((p.values[0].second + "Empty").c_str());
            refuse(p.key.c_str(), p.values);
        }
    }

    // A number × 10^places, given as a JSON number or as text. A bare number of more than 15 digits
    // is refused: a program that holds its JSON's numbers as binary64 has already changed it
    Signed number(const char* key, const char* absent, int places) {
        const JsonValue* v = setting(key);
        if (v && !v->isNumber() && !v->isString()) bad(std::string(key) + " is a number");
        const std::string text = v ? v->text : absent;
        const auto invalid = [&] { refuse("numberInvalid", {{"setting", key}, {"text", text}}); };
        std::string_view rest = text;
        const bool negative = rest.starts_with('-');
        if (negative) rest.remove_prefix(1);
        const size_t point = rest.find('.');
        const std::string_view before = rest.substr(0, point);
        const std::string_view after =
            point == std::string_view::npos ? std::string_view{} : rest.substr(point + 1);
        const auto digits = [](std::string_view s) {
            return !s.empty() && s.find_first_not_of("0123456789") == std::string_view::npos;
        };
        if (!digits(before) || before.size() > kMaxWhole) invalid();
        if (point != std::string_view::npos && !digits(after)) invalid();
        if (v && v->isNumber() && before.size() + after.size() > 15) invalid();
        if (after.size() > static_cast<size_t>(places))
            refuse("tooPrecise",
                   {{"setting", key}, {"text", text}, {"places", std::to_string(places)}});
        Wide n;
        const auto put = [&](char c) {
            n = add(times(n, 10), {0, static_cast<uint64_t>(c - '0')});
        };
        for (char c : before) put(c);
        for (size_t i = 0; i < static_cast<size_t>(places); ++i)
            put(i < after.size() ? after[i] : '0');
        return {negative && !isZero(n), n};
    }

    int64_t day(const char* key, const char* absent) {
        const JsonValue* v = setting(key);
        if (v && !v->isString()) bad(std::string(key) + " is a date as text");
        const std::string text = v ? v->text : absent;
        const auto part = [&](size_t at, size_t size) {
            int n = 0;
            for (char c : std::string_view(text).substr(at, size)) {
                if (c < '0' || c > '9') return -1;
                n = n * 10 + (c - '0');
            }
            return n;
        };
        if (text.size() == 10 && text[4] == '-' && text[7] == '-') {
            const int year = part(0, 4), month = part(5, 2), day = part(8, 2);
            if (year >= 1 && month >= 1 && month <= 12 && day >= 1 &&
                day <= date::monthDays(year, month))
                return date::civilDay(year, month, day);
        }
        refuse("dateInvalid", {{"setting", key}, {"text", text}});
    }

    std::string shown(const char* key, const char* absent) {
        const JsonValue* v = v_.find(key);
        return v ? v->text : absent;
    }

    void settings() {
        whole(f_.empty, "empty", 0, 100);
        switch (f_.kind) {
        case Kind::Row:
            f_.first = number("first", "1", 0);
            f_.step = number("step", "1", 0);
            break;
        case Kind::Name:
            if (const JsonValue* v = setting("part")) {
                if (v->isString() && v->text == "first")
                    f_.part = Part::First;
                else if (v->isString() && v->text == "last")
                    f_.part = Part::Last;
                else if (!v->isString() || v->text != "full")
                    bad("part is full, first or last");
            }
            break;
        case Kind::Number: {
            whole(f_.places, "decimals", 0, kMaxPlaces);
            f_.from = number("from", "0", f_.places);
            const Signed to = number("to", "100", f_.places);
            const Signed span =
                sum(to, Signed{!f_.from.negative && !isZero(f_.from.size), f_.from.size});
            if (span.negative)
                refuse("rangeReversed", {{"from", shown("from", "0")}, {"to", shown("to", "100")}});
            f_.span = span.size;
            break;
        }
        case Kind::Bool:
            whole(f_.percent, "percent", 0, 100);
            break;
        case Kind::Date: {
            f_.day = day("from", "2020-01-01");
            const int64_t last = day("to", "2029-12-31");
            if (last < f_.day)
                refuse("rangeReversed",
                       {{"from", shown("from", "2020-01-01")}, {"to", shown("to", "2029-12-31")}});
            f_.days = static_cast<uint64_t>(last - f_.day);
            flag(f_.time, "time");
            break;
        }
        case Kind::Words:
            f_.count = 5;
            whole(f_.count, "count", 1, 100);
            break;
        case Kind::OneOf:
            if (const JsonValue* v = setting("items")) {
                if (!v->isArray()) bad("items is a list of texts");
                if (v->items.size() > kMaxItems)
                    refuse("tooManyItems", {{"limit", std::to_string(kMaxItems)}});
                for (const JsonValue& item : v->items) {
                    if (!item.isString()) bad("items is a list of texts");
                    f_.items.push_back(item.text);
                }
            }
            if (f_.items.empty()) refuse("listEmpty");
            break;
        case Kind::Pattern: {
            f_.pattern = "AAA-####";
            if (const JsonValue* v = setting("pattern")) {
                if (!v->isString()) bad("pattern is a text");
                f_.pattern = v->text;
            }
            if (f_.pattern.size() > kMaxPattern)
                refuse("patternLong", {{"limit", std::to_string(kMaxPattern)}});
            const size_t last = f_.pattern.find_last_not_of('\\');
            const size_t after = last == std::string::npos ? 0 : last + 1;
            if ((f_.pattern.size() - after) % 2) refuse("patternEnd");
            break;
        }
        case Kind::Ip:
            if (const JsonValue* v = setting("version")) {
                if (!v->isNumber() || (v->text != "4" && v->text != "6")) bad("version is 4 or 6");
                f_.version = v->text == "6" ? 6 : 4;
            }
            break;
        case Kind::Password:
            password();
            break;
        default:
            break;
        }
    }

    const JsonValue& v_;
    Field f_;
    std::string field_;
    std::vector<std::string_view> known_ = {"id", "name", "kind"};
};

// ---- a name in ASCII ----------------------------------------------------------------------------

// Latin letters that no accent makes, so that taking accents off leaves them
struct Letter {
    uint32_t cp;
    std::string_view ascii;
};
constexpr Letter kLetters[] = {{0xC6, "ae"}, {0xD0, "d"},  {0xD8, "o"},   {0xDE, "th"},
                               {0xDF, "ss"}, {0xE6, "ae"}, {0xF0, "d"},   {0xF8, "o"},
                               {0xFE, "th"}, {0x110, "d"}, {0x111, "d"},  {0x131, "i"},
                               {0x141, "l"}, {0x142, "l"}, {0x152, "oe"}, {0x153, "oe"}};

// A name as an email has it: small ASCII letters and digits. Nothing where a letter has none
std::optional<std::string> ascii(std::string_view name) {
    std::vector<uint32_t> cps;
    text::Utf8Reader reader;
    uint64_t at = 0;
    for (char c : name) {
        if (reader.push(static_cast<uint8_t>(c), at++) == text::Utf8Reader::Step::Char)
            cps.push_back(reader.cp());
    }
    std::string out;
    for (uint32_t cp : unicode::normalize(cps, unicode::Form::NFC, true)) {
        if (cp >= 'A' && cp <= 'Z') cp += 'a' - 'A';
        if ((cp >= 'a' && cp <= 'z') || (cp >= '0' && cp <= '9')) {
            out += static_cast<char>(cp);
        } else if (cp >= 0x80 && cp != 0x2019) { // ’ goes as ' does
            const auto* letter = std::find_if(std::begin(kLetters), std::end(kLetters),
                                              [&](const Letter& l) { return l.cp == cp; });
            if (letter == std::end(kLetters)) return std::nullopt;
            out += letter->ascii;
        }
    }
    if (out.empty()) return std::nullopt;
    return out;
}

const Country* findCountry(std::string_view id) {
    for (const Country& c : kCountries)
        if (c.id == id) return &c;
    return nullptr;
}

} // namespace

std::vector<Field> readFields(std::string_view json) {
    if (json.size() > kMaxFieldsBytes)
        throw Problem{"fieldsLong", {{"limit", std::to_string(kMaxFieldsBytes)}}};
    record::JsonValueLimits limits;
    limits.maxDepth = 8;
    limits.maxValues = 200000;
    JsonValue v;
    try {
        v = record::parseJsonValue(json, limits);
    } catch (const record::JsonValueError& e) {
        Reader::bad(e.reason + " at byte " + std::to_string(e.offset));
    }
    if (!v.isObject()) Reader::bad("not an object");
    const JsonValue* version = v.find("fakeVersion");
    if (!version || !version->isNumber()) Reader::bad("no fakeVersion");
    if (version->text != "1") throw Problem{"fieldsVersion", {{"version", version->text}}};
    for (const auto& [key, value] : v.members)
        if (key != "fakeVersion" && key != "fields") Reader::bad("an unknown setting, " + key);
    const JsonValue* list = v.find("fields");
    if (!list || !list->isArray()) Reader::bad("no list of fields");
    if (list->items.size() > kMaxFields)
        throw Problem{"tooManyFields", {{"limit", std::to_string(kMaxFields)}}};
    std::vector<Field> fields;
    std::unordered_set<std::string> names;
    std::unordered_set<uint64_t> ids;
    for (const JsonValue& item : list->items) {
        fields.push_back(Reader(item).read());
        const Field& f = fields.back();
        if (!ids.insert(f.id).second) Reader::bad("two fields have the id " + std::to_string(f.id));
        if (!names.insert(f.name).second)
            throw Problem{"nameTwice", {{"fieldRef", std::to_string(f.id)}, {"fieldName", f.name}}};
    }
    return fields;
}

bool hasCountry(std::string_view id) {
    return findCountry(id) != nullptr;
}

// ---- the draw -----------------------------------------------------------------------------------

class Table::Draw {
public:
    explicit Draw(uint64_t state) : numbers_(state) {}

    uint64_t next() { return numbers_.next(); }

    // One of 0 to `last`, each as likely: as many low bits as `last` has, drawn again while they
    // are past it (a remainder would favour the first ones)
    uint64_t upTo(uint64_t last) {
        if (!last) return 0;
        const uint64_t mask = UINT64_MAX >> std::countl_zero(last);
        for (;;) {
            const uint64_t n = next() & mask;
            if (n <= last) return n;
        }
    }

    Wide upTo(Wide last) {
        if (!last.hi) return {0, upTo(last.lo)};
        const uint64_t mask = UINT64_MAX >> std::countl_zero(last.hi);
        for (;;) {
            Wide n;
            n.lo = next();
            n.hi = next() & mask;
            if (!less(last, n)) return n;
        }
    }

    size_t of(size_t count) { return static_cast<size_t>(upTo(count - 1)); }
    std::string_view of(const List& list) { return list[of(list.size())]; }

private:
    SplitMix64 numbers_;
};

struct Table::Lists {
    struct Pair {
        List first, last;
        std::vector<std::optional<std::string>> firstAscii, lastAscii;
    };
    std::string_view name;
    std::vector<Pair> pairs;
    List cities, cityEndings, streets, prefixes, suffixes, numbers, formats;
    List countries = split(kCountryNames), endings = split(kCompanyEndings), lorem = split(kLorem);
};

Table::Table(uint64_t seed, std::string_view country, std::vector<Field> fields)
    : seeded_(SplitMix64(seed).next()), fields_(std::move(fields)) {
    const Country* c = findCountry(country);
    if (!c) throw std::logic_error("no lists for the country");
    auto lists = std::make_unique<Lists>();
    const bool emails = std::any_of(fields_.begin(), fields_.end(),
                                    [](const Field& f) { return f.kind == Kind::Email; });
    lists->name = c->name;
    for (const Names& names : c->pairs) {
        if (names.first.empty()) continue;
        Lists::Pair pair{split(names.first), split(names.last), {}, {}};
        if (emails) {
            for (auto n : pair.first) pair.firstAscii.push_back(ascii(n));
            for (auto n : pair.last) pair.lastAscii.push_back(ascii(n));
        }
        lists->pairs.push_back(std::move(pair));
    }
    lists->cities = split(c->cities);
    lists->cityEndings = split(c->cityEndings);
    lists->streets = split(c->streets);
    lists->prefixes = split(c->prefixes);
    lists->suffixes = split(c->suffixes);
    lists->numbers = split(c->numbers);
    lists->formats = split(c->formats);
    lists_ = std::move(lists);

    for (const Field& f : fields_) {
        names_.push_back(record::jsonQuoted(f.name) + ":");
        if (f.kind != Kind::Name) continue;
        // By the smallest id, not the first in the table: a field that is moved changes no email
        const Field*& person = f.part == Part::Full    ? full_
                               : f.part == Part::First ? first_
                                                       : last_;
        if (!person || f.id < person->id) person = &f;
    }
}

Table::~Table() = default;

Table::Draw Table::draw(uint64_t source, uint64_t row) const {
    return Draw(SplitMix64(SplitMix64(seeded_ ^ source).next() ^ row).next());
}

size_t Table::pair(uint64_t row) const {
    return draw(0, row).of(lists_->pairs.size());
}

void Table::name(const Field& f, uint64_t row, std::string& out) const {
    const auto& pair = lists_->pairs[this->pair(row)];
    Draw d = draw(f.id * 2, row);
    const std::string_view first = d.of(pair.first), last = d.of(pair.last);
    if (f.part == Part::First) {
        out += first;
    } else if (f.part == Part::Last) {
        out += last;
    } else {
        for (size_t i = 0; i < lists_->name.size(); ++i) {
            if (lists_->name[i] != '$')
                out += lists_->name[i];
            else
                out += lists_->name[++i] == 'f' ? first : last;
        }
    }
}

void Table::email(const Field& f, uint64_t row, std::string& out) const {
    const auto& pair = lists_->pairs[this->pair(row)];
    Draw d = draw(f.id * 2, row);
    // The name of its own is drawn either way, so what follows doesn't depend on the other fields
    size_t first = d.of(pair.first.size()), last = d.of(pair.last.size());
    bool hasFirst = true, hasLast = true;
    const auto from = [&](const Field& person) {
        Draw p = draw(person.id * 2, row);
        const size_t a = p.of(pair.first.size()), b = p.of(pair.last.size());
        return std::pair{a, b};
    };
    if (full_) {
        std::tie(first, last) = from(*full_);
    } else if (first_ || last_) {
        hasFirst = first_ != nullptr;
        hasLast = last_ != nullptr;
        if (hasFirst) first = from(*first_).first;
        if (hasLast) last = from(*last_).second;
    }
    constexpr std::string_view hosts[] = {"example.com", "example.org", "example.net"};
    const std::string_view host = hosts[d.of(3)];
    const uint64_t number = d.upTo(999998) + 1;
    const auto& a = pair.firstAscii[first];
    const auto& b = pair.lastAscii[last];
    if ((hasFirst && !a) || (hasLast && !b)) {
        out += "user" + std::to_string(number);
    } else {
        if (hasFirst) out += *a;
        if (hasFirst && hasLast) out += '.';
        if (hasLast) out += *b;
    }
    out += '@';
    out += host;
}

void Table::company(Draw& d, std::string& out) const {
    const List& last = lists_->pairs[0].last;
    const size_t form = d.of(3);
    std::array<size_t, 3> who{};
    const size_t count = form == 2 ? 3 : 2;
    for (size_t i = 0; i < count; ++i) {
        do {
            who[i] = d.of(last.size());
        } while (std::find(who.begin(), who.begin() + i, who[i]) != who.begin() + i);
    }
    out += last[who[0]];
    out += form == 0 ? " & " : form == 1 ? "-" : ", ";
    out += last[who[1]];
    if (form == 2) {
        out += " & ";
        out += last[who[2]];
    } else {
        out += ' ';
        out += d.of(lists_->endings);
    }
}

void Table::address(Draw& d, std::string& out) const {
    const std::string_view format = d.of(lists_->formats);
    for (size_t i = 0; i < format.size(); ++i) {
        if (format[i] == '#') {
            bool leading = true;
            for (char c : d.of(lists_->numbers)) {
                if (c != '#') {
                    out += c;
                    continue;
                }
                // A house's number doesn't begin with 0
                out += static_cast<char>(leading ? '1' + d.of(9) : '0' + d.of(10));
                leading = false;
            }
        } else if (format[i] == '$') {
            switch (format[++i]) {
            case 'f':
                out += d.of(lists_->pairs[0].first);
                break;
            case 'l':
                out += d.of(lists_->pairs[0].last);
                break;
            case 'n':
                out += d.of(lists_->streets);
                break;
            case 'p':
                out += d.of(lists_->prefixes);
                break;
            default:
                out += d.of(lists_->suffixes);
            }
        } else {
            out += format[i];
        }
    }
}

void Table::value(const Field& f, uint64_t row, std::string& out) const {
    if (f.empty && draw(f.id * 2 + 1, row).of(100) < static_cast<size_t>(f.empty)) {
        out += "null";
        return;
    }
    Draw d = draw(f.id * 2, row);
    std::string text;
    switch (f.kind) {
    case Kind::Row: {
        const Signed n = sum(f.first, Signed{f.step.negative && row != 0,
                                             times(f.step.size, static_cast<uint32_t>(row))});
        if (n.negative) out += '-';
        out += decimal(n.size);
        return;
    }
    case Kind::Number: {
        const Signed n = sum(f.from, d.upTo(f.span));
        if (n.negative) out += '-';
        std::string digits = decimal(n.size);
        const auto places = static_cast<size_t>(f.places);
        if (digits.size() <= places) digits.insert(0, places + 1 - digits.size(), '0');
        out.append(digits, 0, digits.size() - places);
        if (places) {
            out += '.';
            out.append(digits, digits.size() - places);
        }
        return;
    }
    case Kind::Bool:
        out += d.of(100) < static_cast<size_t>(f.percent) ? "true" : "false";
        return;
    case Kind::Name:
        name(f, row, text);
        break;
    case Kind::Email:
        email(f, row, text);
        break;
    case Kind::Company:
        company(d, text);
        break;
    case Kind::City:
        if (lists_->cities.empty()) {
            text += d.of(lists_->pairs[0].last);
            text += ' ';
            text += d.of(lists_->cityEndings);
        } else {
            text += d.of(lists_->cities);
        }
        break;
    case Kind::Address:
        address(d, text);
        break;
    case Kind::Country:
        text += d.of(lists_->countries);
        break;
    case Kind::Date: {
        const date::Civil day = date::civil(f.day + static_cast<int64_t>(d.upTo(f.days)));
        text += date::padded(day.year, 4);
        text += '-';
        text += date::padded(day.month, 2);
        text += '-';
        text += date::padded(day.day, 2);
        if (f.time) {
            const auto second = static_cast<int64_t>(d.of(86400));
            text += 'T';
            text += date::padded(second / 3600, 2);
            text += ':';
            text += date::padded(second / 60 % 60, 2);
            text += ':';
            text += date::padded(second % 60, 2);
            text += 'Z';
        }
        break;
    }
    case Kind::Words:
        for (int i = 0; i < f.count; ++i) {
            if (i) text += ' ';
            text += d.of(lists_->lorem);
        }
        break;
    case Kind::OneOf:
        text = f.items[d.of(f.items.size())];
        break;
    case Kind::Pattern:
        for (size_t i = 0; i < f.pattern.size(); ++i) {
            const char c = f.pattern[i];
            if (c == '#')
                text += static_cast<char>('0' + d.of(10));
            else if (c == 'A' || c == 'a')
                text += static_cast<char>(c + d.of(26));
            else
                text += c == '\\' ? f.pattern[++i] : c;
        }
        break;
    case Kind::Uuid: {
        // RFC 9562, 5.4: 122 bits of the draw, the version and the variant in the others
        uuid::Bytes bytes{};
        uuid::put(std::span(bytes).first(8), d.next());
        uuid::put(std::span(bytes).last(8), d.next());
        uuid::layout(bytes, 4);
        text = uuid::format(bytes, "-");
        break;
    }
    case Kind::Ip:
        if (f.version == 4) {
            constexpr std::string_view nets[] = {"192.0.2.", "198.51.100.", "203.0.113."};
            text += nets[d.of(3)];
            text += std::to_string(d.of(256));
        } else {
            text += "2001:db8";
            // No group is 0, so there is never a run of them to write as `::` (RFC 5952)
            for (int i = 0; i < 6; ++i) {
                char group[4];
                const auto n = d.of(65535) + 1;
                const auto end =
                    std::to_chars(group, group + 4, n, 16).ptr; // an integer (floats.h)
                text += ':';
                text.append(group, end);
            }
        }
        break;
    case Kind::Password: {
        struct Numbers final : password::Numbers {
            explicit Numbers(Draw& from) : d(from) {}
            uint32_t choice(uint32_t n) override { return static_cast<uint32_t>(d.of(n)); }
            Draw& d;
        } numbers(d);
        f.password->make(numbers, text);
        break;
    }
    }
    // quotedKept: a text of the person's own may hold half of a surrogate pair
    out += record::quotedKept(text);
}

void Table::row(uint64_t row, std::string& out) const {
    out += '{';
    for (size_t i = 0; i < fields_.size(); ++i) {
        if (i) out += ',';
        out += names_[i];
        value(fields_[i], row, out);
    }
    out += '}';
}

} // namespace bineye::fake
