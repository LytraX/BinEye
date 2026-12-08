// Parse cookies (ENGINE.md, "Web values"): a Cookie header's pairs, or Set-Cookie headers (one a
// line) as cookie records, read as a user agent reads them (RFC 6265 5.2, 5.4), with what breaks
// the server syntax (4.1, 4.2) listed in each cookie's problems rather than refused.
//
// - Auto: Set-Cookie when a line starts with "Set-Cookie:", a Cookie header when one starts with
//   "Cookie:" (the first such line decides), else Set-Cookie when some line has an attribute of a
//   known name after its first ";", else a Cookie header.
// - Set-Cookie attributes: written order kept in the record; the last of a name counts (5.3), an
//   earlier one and any attribute a user agent ignores (an Expires that isn't a date, a Max-Age
//   that isn't a number, an empty Domain) go to `other` with the rest, so nothing is dropped.
// - The record keeps what writing it back needs: each other attribute's place (`at`), the attribute
//   names written in another case (`spelling`), and the form it was read as (`form`).
// - A part with no "=": a nameless cookie, its text the value, as RFC 6265bis 5.6 and browsers
//   read it; noted. A Cookie header whose very first part has no "=" is refused: nothing in it
//   reads as a pair.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../web.h"

#include <array>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::web_cookie_parse;
using namespace web;

enum class Header : uint8_t { none, cookie, setCookie };

struct Line {
    std::string_view text; // after its header name, trimmed
    Header header = Header::none;
};

// A leading "Cookie:" or "Set-Cookie:" (any case, white space before the colon allowed) taken off
Line lineOf(std::string_view raw) {
    Line l;
    std::string_view t = trimWsp(raw);
    for (auto [name, h] : {std::pair{std::string_view("set-cookie"), Header::setCookie},
                           std::pair{std::string_view("cookie"), Header::cookie}}) {
        if (t.size() > name.size() && sameNoCase(t.substr(0, name.size()), name)) {
            std::string_view rest = trimWsp(t.substr(name.size()));
            if (!rest.empty() && rest.front() == ':') {
                l.header = h;
                l.text = trimWsp(rest.substr(1));
                return l;
            }
        }
    }
    l.text = t;
    return l;
}

// The parts between ";", each as written (white space kept, to check the separators)
std::vector<std::string_view> parts(std::string_view s) {
    std::vector<std::string_view> out;
    size_t i = 0;
    while (true) {
        size_t j = s.find(';', i);
        out.push_back(s.substr(i, j == s.npos ? s.npos : j - i));
        if (j == s.npos) return out;
        i = j + 1;
    }
}

// Whether a part after a ";" starts with one space and no more white space (4.1.1, 4.2.1)
bool oneSpace(std::string_view part) {
    return part.size() >= 2 && part[0] == ' ' && !isWsp(part[1]);
}

struct Cookie {
    std::string name, value;
    std::vector<std::string> problems;
};

// A name=value pair's problems against the server syntax
void pairProblems(Cookie& c, std::string_view rawName, std::string_view rawValue, bool hasEq) {
    if (!hasEq) {
        c.problems.push_back(c.value.empty()
                                 ? "it's empty: a cookie with no name and no value, which "
                                   "browsers ignore (RFC 6265bis 5.6)"
                                 : "it has no \"=\": browsers read it as a cookie with no name "
                                   "and this value (RFC 6265bis 5.6)");
        return;
    }
    if (c.name.empty())
        c.problems.push_back(c.value.empty() ? "its name and value are empty: browsers ignore it"
                                             : "its name is empty");
    if (size_t k = badTokenChar(c.name); k != std::string_view::npos)
        c.problems.push_back("its name holds " + charWords(c.name, k) +
                             ", which a token can't hold");
    if (rawName.size() != trimWsp(rawName).size() ||
        (!rawValue.empty() && isWsp(rawValue.front())) ||
        (!rawValue.empty() && isWsp(rawValue.back())))
        c.problems.push_back(
            "white space around its name or value, which a server doesn't "
            "write");
    ValueCheck v = checkValue(c.value);
    if (v.openQuote) c.problems.push_back("its value opens a double quote it doesn't close");
    if (v.closeQuote) c.problems.push_back("its value closes a double quote it doesn't open");
    if (v.bad != std::string_view::npos)
        c.problems.push_back("its value holds " + charWords(c.value, v.bad) +
                             ", which a cookie value can't hold");
}

// White space at the start of a part left out (the one after a ";" is the separator)
std::string_view leftTrimmed(std::string_view s) {
    size_t i = 0;
    while (i < s.size() && isWsp(s[i])) ++i;
    return s.substr(i);
}

// The pair of a part: its name and value trimmed; with no "=", no name and the part as the value
Cookie pairOf(std::string_view part) {
    Cookie c;
    const std::string_view t = leftTrimmed(part);
    const size_t eq = t.find('=');
    if (eq == t.npos) {
        c.value = std::string(trimWsp(t));
        pairProblems(c, {}, {}, false);
        return c;
    }
    const std::string_view rawName = t.substr(0, eq), rawValue = t.substr(eq + 1);
    c.name = std::string(trimWsp(rawName));
    c.value = std::string(trimWsp(rawValue));
    pairProblems(c, rawName, rawValue, true);
    return c;
}

struct Av {
    std::string name;  // as written, trimmed
    std::string value; // trimmed
    bool hasEq = false;
    std::optional<Attr> attr;
    bool other = false; // in `other`: an unknown name, an earlier one of a name, one ignored
    std::optional<CookieDate> date;
    std::string maxAge; // Max-Age as a JSON integer
};

class ParseCookies : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        std::string all = validUtf8(readAll(ctx.input().rope()));
        std::string_view text = all;
        if (text.substr(0, 3) == "\xEF\xBB\xBF") text.remove_prefix(3);
        std::vector<Line> lines;
        size_t i = 0;
        while (i <= text.size()) {
            size_t j = text.find_first_of("\r\n", i);
            if (j == text.npos) j = text.size();
            Line l = lineOf(text.substr(i, j - i));
            if (!l.text.empty()) lines.push_back(l);
            if (j < text.size() && text[j] == '\r' && j + 1 < text.size() && text[j + 1] == '\n')
                ++j;
            i = j + 1;
        }
        if (lines.empty()) throw InputError(spec::errors::empty);

        const bool set = p.form == spec::Form::setCookie ||
                         (p.form == spec::Form::auto_ && autoSetCookie(lines));
        record::TreeRecord cookies(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder cb(cookies);
        cb.beginRoot(0, 0, true);
        std::vector<Pair> pairs;
        if (set) {
            for (const Line& l : lines) {
                Cookie c;
                std::vector<Av> avs;
                readSetCookie(l, c, avs);
                pairs.push_back({c.name, c.value});
                writeSetCookie(cb, c, avs);
                ctx.checkCancel();
            }
        } else {
            readCookieHeader(lines, cb, pairs);
        }
        cb.end();

        record::TreeRecord pr(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder pb(pr);
        pb.beginRoot(0, 0, true);
        pairItems(pb, pairs);
        pb.end();
        cookies.finish(ctx.out(spec::outputs::cookies), cb.item());
        pr.finish(ctx.out(spec::outputs::pairs), pb.item());
    }

private:
    static bool autoSetCookie(const std::vector<Line>& lines) {
        for (const Line& l : lines)
            if (l.header != Header::none) return l.header == Header::setCookie;
        for (const Line& l : lines) {
            auto ps = parts(l.text);
            for (size_t k = 1; k < ps.size(); ++k) {
                std::string_view t = trimWsp(ps[k]);
                if (attrOf(trimWsp(t.substr(0, t.find('='))))) return true;
            }
        }
        return false;
    }

    static void headerProblem(Cookie& c, Header h, bool set) {
        if (h == Header::cookie && set)
            c.problems.push_back("its line starts with \"Cookie:\", read as Set-Cookie");
        if (h == Header::setCookie && !set)
            c.problems.push_back("its line starts with \"Set-Cookie:\", read as a Cookie header");
    }

    // A Cookie header (RFC 6265 4.2, 5.4): "; "-separated pairs, the lines one after another as
    // HTTP/2's several cookie fields are
    static void readCookieHeader(const std::vector<Line>& lines, record::TreeBuilder& b,
                                 std::vector<Pair>& pairs) {
        bool first = true;
        std::vector<Cookie> cookies;
        for (const Line& l : lines) {
            auto ps = parts(l.text);
            std::vector<std::string> pending; // an empty part's note, for the next cookie
            for (size_t k = 0; k < ps.size(); ++k) {
                std::string_view t = trimWsp(ps[k]);
                if (first) {
                    if (t.find('=') == t.npos)
                        throw InputError(spec::errors::noPair, {{"part", shortText(t)}});
                    first = false;
                }
                if (t.empty()) {
                    std::string note = k + 1 == ps.size()
                                           ? "a \";\" ends its line, which a Cookie header "
                                             "doesn't write"
                                           : "an empty part (two \";\" together) follows it";
                    if (k > 0 && !cookies.empty())
                        cookies.back().problems.push_back(std::move(note));
                    else
                        pending.push_back(std::move(note));
                    continue;
                }
                Cookie c = pairOf(ps[k]);
                if (k > 0 && !oneSpace(ps[k]))
                    c.problems.push_back("the \";\" before it isn't followed by one space");
                headerProblem(c, l.header, false);
                for (auto& n : pending) c.problems.push_back(std::move(n));
                pending.clear();
                cookies.push_back(std::move(c));
            }
        }
        for (Cookie& c : cookies) {
            pairs.push_back({c.name, c.value});
            b.beginObject("");
            b.string("name", c.name);
            b.string("value", c.value);
            b.string("form", "Cookie");
            problems(b, c.problems);
            b.end();
        }
    }

    static void problems(record::TreeBuilder& b, const std::vector<std::string>& ps) {
        b.beginArray("problems");
        for (const auto& s : ps) b.string("", s);
        b.end();
    }

    // One Set-Cookie line (RFC 6265 5.2)
    static void readSetCookie(const Line& l, Cookie& c, std::vector<Av>& avs) {
        auto ps = parts(l.text);
        c = pairOf(ps[0]);
        headerProblem(c, l.header, true);
        for (size_t k = 1; k < ps.size(); ++k) {
            std::string_view t = trimWsp(ps[k]);
            if (t.empty()) {
                c.problems.push_back(k + 1 == ps.size()
                                         ? "a \";\" ends it, which a server doesn't write"
                                         : "an empty attribute (two \";\" together)");
                continue;
            }
            Av a;
            if (!oneSpace(ps[k]))
                c.problems.push_back("the \";\" before " +
                                     quoted(trimWsp(t.substr(0, t.find('=')))) +
                                     " isn't followed by one space");
            const size_t eq = t.find('=');
            a.hasEq = eq != t.npos;
            a.name = std::string(trimWsp(t.substr(0, eq)));
            if (a.hasEq) a.value = std::string(trimWsp(t.substr(eq + 1)));
            // Its text as written but the separator's space, against its name and value trimmed
            const std::string_view lt = leftTrimmed(ps[k]);
            if (lt.size() != a.name.size() + (a.hasEq ? 1 + a.value.size() : 0))
                c.problems.push_back("white space around the name or value of " + quoted(a.name) +
                                     ", which a server doesn't write");
            a.attr = attrOf(a.name);
            if (!a.attr) a.other = true;
            avs.push_back(std::move(a));
        }
        // Each attribute's own reading: the ones a user agent ignores go to other
        for (Av& a : avs) {
            if (!a.attr) continue;
            switch (*a.attr) {
            case Attr::expires: {
                std::string why;
                a.date = cookieDate(a.value, why);
                if (!a.date) {
                    a.other = true;
                    c.problems.push_back("Expires " + quoted(a.value) + " isn't a date (" + why +
                                         "): browsers ignore it, so it's in other");
                } else if (a.value != imfFixdate(*a.date)) {
                    const std::string want = imfFixdate(*a.date);
                    if (a.value.size() == want.size() && a.value.substr(3) == want.substr(3))
                        c.problems.push_back("Expires " + quoted(a.value) +
                                             " names the wrong "
                                             "weekday: the date is a " +
                                             want.substr(0, 3));
                    else
                        c.problems.push_back("Expires " + quoted(a.value) +
                                             " isn't in the form servers write (" + want + ")");
                }
                break;
            }
            case Attr::maxAge: {
                // 5.2.2: a digit or "-" first, then digits only
                std::string_view v = a.value;
                bool neg = !v.empty() && v.front() == '-';
                std::string_view ds = neg ? v.substr(1) : v;
                bool ok = !ds.empty();
                for (char ch : ds)
                    if (!isDigit(ch)) ok = false;
                if (!ok) {
                    a.other = true;
                    c.problems.push_back("Max-Age " + quoted(a.value) +
                                         " isn't a number: browsers ignore it, so it's in other");
                    break;
                }
                size_t z = ds.find_first_not_of('0');
                std::string digits = z == ds.npos ? "0" : std::string(ds.substr(z));
                if (digits.size() != ds.size())
                    c.problems.push_back("Max-Age " + quoted(a.value) + " has leading zeros");
                else if (neg && digits == "0")
                    c.problems.push_back(
                        "Max-Age \"-0\" is 0, which a server writes without "
                        "the sign");
                a.maxAge = (neg && digits != "0" ? "-" : "") + digits;
                break;
            }
            case Attr::domain:
                if (a.value.empty()) {
                    a.other = true;
                    c.problems.push_back("an empty Domain: browsers ignore it, so it's in other");
                } else if (a.value.front() == '.') {
                    c.problems.push_back("Domain " + quoted(a.value) +
                                         " starts with a dot, which RFC 6265 drops");
                }
                break;
            case Attr::path:
                if (a.value.empty() || a.value.front() != '/')
                    c.problems.push_back("Path " + quoted(a.value) +
                                         " doesn't start with \"/\": browsers use the request's "
                                         "own directory instead");
                break;
            case Attr::secure:
            case Attr::httpOnly:
            case Attr::partitioned:
                if (a.hasEq)
                    c.problems.push_back(std::string(kAttrNames[static_cast<int>(*a.attr)]) +
                                         " takes no value: " + quoted(a.value) + " is ignored");
                break;
            case Attr::sameSite:
                if (!sameNoCase(a.value, "Strict") && !sameNoCase(a.value, "Lax") &&
                    !sameNoCase(a.value, "None"))
                    c.problems.push_back("SameSite " + quoted(a.value) +
                                         " isn't Strict, Lax or None: browsers use their "
                                         "default");
                break;
            }
        }
        // The last of a name counts (5.3); an earlier one goes to other
        for (size_t k = 0; k < avs.size(); ++k) {
            if (!avs[k].attr || avs[k].other) continue;
            for (size_t m = k + 1; m < avs.size(); ++m) {
                if (avs[m].attr == avs[k].attr && !avs[m].other) {
                    avs[k].other = true;
                    c.problems.push_back(std::string(kAttrNames[static_cast<int>(*avs[k].attr)]) +
                                         " is given more than once: the last counts, the "
                                         "others are in other");
                    break;
                }
            }
        }
    }

    static std::string quoted(std::string_view s) { return "\"" + shortText(s) + "\""; }

    // The cookie's record: name, value, its attributes in their written order (other where its
    // first attribute stood, each with `at`, its place among the attributes), form, spelling (the
    // attribute names written in another case than RFC 6265's), problems
    static void writeSetCookie(record::TreeBuilder& b, const Cookie& c,
                               const std::vector<Av>& avs) {
        b.beginObject("");
        b.string("name", c.name);
        b.string("value", c.value);
        bool otherWritten = false;
        for (const Av& a : avs) {
            if (a.other) {
                if (otherWritten) continue;
                otherWritten = true;
                b.beginArray("other");
                for (size_t k = 0; k < avs.size(); ++k) {
                    const Av& o = avs[k];
                    if (!o.other) continue;
                    b.beginObject("");
                    b.string("name", o.name);
                    if (o.hasEq)
                        b.string("value", o.value);
                    else
                        b.null("value");
                    b.number("at", static_cast<uint64_t>(k));
                    b.end();
                }
                b.end();
                continue;
            }
            const char* member = kAttrMembers[static_cast<int>(*a.attr)];
            switch (*a.attr) {
            case Attr::expires:
                b.beginObject(member);
                b.string("text", a.value);
                b.string("date", isoOf(*a.date));
                b.end();
                break;
            case Attr::maxAge:
                b.numberText(member, a.maxAge, true);
                break;
            case Attr::domain:
                b.string(member, a.value.front() == '.' ? a.value.substr(1) : a.value);
                break;
            case Attr::path:
            case Attr::sameSite:
                b.string(member, a.value);
                break;
            case Attr::secure:
            case Attr::httpOnly:
            case Attr::partitioned:
                b.boolean(member, true);
                break;
            }
        }
        b.string("form", "Set-Cookie");
        bool spelled = false;
        for (const Av& a : avs) {
            if (a.other || a.name == kAttrNames[static_cast<int>(*a.attr)]) continue;
            if (!spelled) b.beginObject("spelling");
            spelled = true;
            b.string(kAttrMembers[static_cast<int>(*a.attr)], a.name);
        }
        if (spelled) b.end();
        problems(b, c.problems);
        b.end();
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(web_cookie_parse, ParseCookies)
