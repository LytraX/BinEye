// Compose cookie (ENGINE.md, "Web values"): a Set-Cookie header's value from a cookie's record
// (Parse cookies' shape), or a Cookie header from pairs, written as a server must write them
// (RFC 6265 4.1, 4.2). Strict: a character the syntax doesn't allow is refused with its field and
// the character named, never encoded here.
//
// - Set-Cookie: name=value, then the attributes in the record's member order ("; " between),
//   named as `spelling` writes them or else with RFC 6265's spelling; `other`'s where it stands,
//   or each at its `at` among them all. Expires is written as IMF-fixdate in UTC from a date in
//   the date ops' form. A list of cookies gives a line each.
// - Cookie header: name=value pairs joined by "; ".
// - Auto: by `form` (Parse cookies writes it); else a record is one Set-Cookie cookie, and so is
//   each item of a list whose items carry attributes; any other list is a Cookie header's pairs.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../web.h"

#include <algorithm>
#include <array>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::web_cookie_compose;
using namespace web;

std::string quoted(std::string_view s) {
    return "\"" + shortText(s) + "\"";
}

// Writes cookies by the record's members
class Writer {
public:
    explicit Writer(const record::Reader& r) : r_(r) {}

    // One cookie, `item` its number in a list (0: the record alone)
    std::string setCookie(const record::Item& obj, size_t item) {
        if (obj.kind != record::Kind::Object)
            throw InputError(spec::errors::itemNotRecord,
                             {{"number", std::to_string(item)}, {"kind", kindWords(obj.kind)}});
        std::optional<record::Item> nameItem, valueItem;
        each(obj, [&](const record::Item& m, const std::string& key) {
            if (key == "name") nameItem = m;
            if (key == "value") valueItem = m;
        });
        if (!nameItem) throw InputError(spec::errors::noName);
        const std::string name = stringOf(*nameItem, "name");
        checkName(name);
        const std::string q = quoted(name);
        if (!valueItem) throw InputError(spec::errors::noValue, {{"name", q}});
        const std::string value = stringOf(*valueItem, "value");
        checkValue(value, q);
        std::array<std::string, kAttrCount> names;
        for (int k = 0; k < kAttrCount; ++k) names[k] = kAttrNames[k];
        each(obj, [&](const record::Item& m, const std::string& key) {
            if (key == "spelling") spelling(m, names);
            if (key == "form") formOf(m);
        });
        auto named = [&](const char* member) {
            for (int k = 0; k < kAttrCount; ++k)
                if (std::string_view(kAttrMembers[k]) == member) return names[k];
            return std::string();
        };
        // The attributes in the record's order; other's with `at` are placed after
        std::vector<std::string> avs;
        std::vector<std::pair<uint64_t, std::string>> placed;
        each(obj, [&](const record::Item& m, const std::string& key) {
            if (key == "name" || key == "value" || key == "problems" || key == "spelling" ||
                key == "form")
                return;
            if (key == "expires") {
                avs.push_back(named("expires") + "=" + expires(m, q));
            } else if (key == "maxAge") {
                avs.push_back(named("maxAge") + "=" + maxAge(m, q));
            } else if (key == "domain") {
                avs.push_back(named("domain") + "=" + attrValue(m, key, "Domain", q));
            } else if (key == "path") {
                avs.push_back(named("path") + "=" + attrValue(m, key, "Path", q));
            } else if (key == "secure" || key == "httpOnly" || key == "partitioned") {
                if (m.kind != record::Kind::True && m.kind != record::Kind::False)
                    throw InputError(
                        spec::errors::memberType,
                        {{"member", key}, {"kind", kindWords(m.kind)}, {"want", "a bool"}});
                if (m.kind == record::Kind::True) avs.push_back(named(key.c_str()));
            } else if (key == "sameSite") {
                std::string v = stringOf(m, key);
                if (!sameNoCase(v, "Strict") && !sameNoCase(v, "Lax") && !sameNoCase(v, "None"))
                    throw InputError(spec::errors::sameSite, {{"name", q}, {"value", quoted(v)}});
                avs.push_back(named("sameSite") + "=" + v);
            } else if (key == "other") {
                other(m, q, avs, placed);
            } else {
                throw InputError(spec::errors::unknownMember, {{"member", quoted(key)}});
            }
        });
        std::stable_sort(placed.begin(), placed.end(),
                         [](const auto& a, const auto& b) { return a.first < b.first; });
        for (auto& [at, text] : placed)
            avs.insert(
                avs.begin() + static_cast<std::ptrdiff_t>(std::min<uint64_t>(at, avs.size())),
                std::move(text));
        std::string out = name + "=" + value;
        for (const auto& a : avs) out += "; " + a;
        return out;
    }

    // A Cookie header of pairs (`one`: the record alone, one pair)
    std::string cookieHeader(const record::Item& list, uint32_t one = 0) {
        std::string out;
        for (uint32_t k = 0; k < (one ? one : list.count); ++k) {
            const record::Item it = one ? list : r_.child(list, k);
            if (it.kind != record::Kind::Object)
                throw InputError(spec::errors::itemNotRecord,
                                 {{"number", std::to_string(k + 1)}, {"kind", kindWords(it.kind)}});
            std::optional<record::Item> nameItem, valueItem;
            each(it, [&](const record::Item& m, const std::string& key) {
                if (key == "name") nameItem = m;
                if (key == "value") valueItem = m;
            });
            if (!nameItem) throw InputError(spec::errors::noName);
            const std::string name = stringOf(*nameItem, "name");
            checkName(name);
            const std::string q = quoted(name);
            if (!valueItem || valueItem->kind == record::Kind::Null)
                throw InputError(spec::errors::noValue, {{"name", q}});
            const std::string value = stringOf(*valueItem, "value");
            checkValue(value, q);
            if (k) out += "; ";
            out += name + "=" + value;
        }
        return out;
    }

private:
    template <typename F>
    void each(const record::Item& obj, F&& f) {
        for (uint32_t k = 0; k < obj.count; ++k) {
            const record::Item m = r_.child(obj, k);
            if (m.flags & record::kDupShadowed) continue;
            f(m, r_.key(m));
        }
    }

    std::string stringOf(const record::Item& m, std::string_view member) {
        if (m.kind != record::Kind::String)
            throw InputError(spec::errors::memberType, {{"member", std::string(member)},
                                                        {"kind", kindWords(m.kind)},
                                                        {"want", "a string"}});
        return r_.text(m);
    }

    static void checkName(const std::string& name) {
        if (name.empty()) throw InputError(spec::errors::nameEmpty);
        if (size_t k = badTokenChar(name); k != std::string::npos)
            throw InputError(spec::errors::nameChar,
                             {{"name", quoted(name)}, {"char", charWords(name, k)}});
    }

    static void checkValue(const std::string& value, const std::string& q) {
        ValueCheck v = checkValue(std::string_view(value));
        if (v.openQuote || v.closeQuote) throw InputError(spec::errors::valueQuote, {{"name", q}});
        if (v.bad != std::string::npos)
            throw InputError(spec::errors::valueChar,
                             {{"name", q}, {"char", charWords(value, v.bad)}});
    }

    static ValueCheck checkValue(std::string_view v) { return web::checkValue(v); }

    // An attribute's value (RFC 6265 4.1.1's av-octets: US-ASCII but controls and ";"), with no
    // white space at its ends, which reading it would drop
    static void checkAv(const std::string& v, const std::string& attribute, const std::string& q) {
        for (size_t i = 0; i < v.size(); ++i) {
            const auto c = static_cast<uint8_t>(v[i]);
            if (c < 0x20 || c >= 0x7F || c == ';')
                throw InputError(
                    spec::errors::attrChar,
                    {{"attribute", attribute}, {"name", q}, {"char", charWords(v, i)}});
        }
        if (!v.empty() && (isWsp(v.front()) || isWsp(v.back())))
            throw InputError(spec::errors::attrSpace, {{"attribute", attribute}, {"name", q}});
    }

    std::string attrValue(const record::Item& m, const std::string& key, const char* attribute,
                          const std::string& q) {
        std::string v = stringOf(m, key);
        checkAv(v, attribute, q);
        return v;
    }

    std::string maxAge(const record::Item& m, const std::string& q) {
        if (m.kind != record::Kind::Number)
            throw InputError(
                spec::errors::memberType,
                {{"member", "maxAge"}, {"kind", kindWords(m.kind)}, {"want", "a number"}});
        std::string t = r_.numberText(m);
        std::string_view d = t;
        if (!d.empty() && d.front() == '-') d.remove_prefix(1);
        bool ok = !d.empty() && (m.flags & record::kInteger);
        for (char c : d)
            if (!isDigit(c)) ok = false;
        if (!ok)
            throw InputError(spec::errors::maxAge,
                             {{"name", q}, {"value", t.empty() ? r_.raw(m) : t}});
        // JSON's -0 is the integer 0
        return t == "-0" ? "0" : t;
    }

    // A date in the date ops' form, or a record with one as `date` (Parse cookies' expires)
    std::string expires(const record::Item& m, const std::string& q) {
        std::string text;
        if (m.kind == record::Kind::Object) {
            std::optional<record::Item> d;
            each(m, [&](const record::Item& c, const std::string& key) {
                if (key == "date") d = c;
            });
            if (!d) throw InputError(spec::errors::expiresNoDate, {{"name", q}});
            text = stringOf(*d, "expires.date");
        } else {
            text = stringOf(m, "expires");
        }
        date::Date v;
        try {
            v = date::wire(text);
        } catch (const date::Error&) {
            throw InputError(spec::errors::expiresDate, {{"name", q}, {"value", quoted(text)}});
        }
        if (!v.offset) throw InputError(spec::errors::expiresOffset, {{"name", q}});
        try {
            v = date::convertOffset(v, "UTC");
        } catch (const date::Error&) {
            throw InputError(spec::errors::expiresYear, {{"name", q}, {"value", quoted(text)}});
        }
        if (v.nano % date::kSecond) throw InputError(spec::errors::expiresFraction, {{"name", q}});
        const auto c = date::civil(v.day);
        if (c.year < 1601 || c.year > 9999)
            throw InputError(spec::errors::expiresYear, {{"name", q}, {"value", quoted(text)}});
        return imfFixdate(CookieDate{v.day, v.nano / date::kSecond});
    }

    // spelling: an attribute's name as written, its member's own spelling in another case
    void spelling(const record::Item& m, std::array<std::string, kAttrCount>& names) {
        if (m.kind != record::Kind::Object)
            throw InputError(spec::errors::memberType,
                             {{"member", "spelling"},
                              {"kind", kindWords(m.kind)},
                              {"want", "a record of attribute names as written"}});
        each(m, [&](const record::Item& s, const std::string& key) {
            int k = 0;
            while (k < kAttrCount && key != kAttrMembers[k]) ++k;
            const std::string v = stringOf(s, "spelling's " + key);
            if (k == kAttrCount || !sameNoCase(v, kAttrNames[k]))
                throw InputError(spec::errors::spelling,
                                 {{"member", quoted(key)}, {"spelling", quoted(v)}});
            names[k] = v;
        });
    }

    // form: the header the record was read from
    void formOf(const record::Item& m) {
        if (m.kind != record::Kind::String ||
            (r_.text(m) != "Set-Cookie" && r_.text(m) != "Cookie"))
            throw InputError(
                spec::errors::memberType,
                {{"member", "form"},
                 {"kind", m.kind == record::Kind::String ? quoted(r_.text(m)) : kindWords(m.kind)},
                 {"want", "\"Set-Cookie\" or \"Cookie\""}});
    }

    // Other attributes, pairs: a name (av-octets without "=", not empty), a value or null, and
    // `at`, the attribute's place among them all, or none: where `other` stands
    void other(const record::Item& m, const std::string& q, std::vector<std::string>& avs,
               std::vector<std::pair<uint64_t, std::string>>& placed) {
        if (m.kind != record::Kind::Array)
            throw InputError(spec::errors::memberType,
                             {{"member", "other"},
                              {"kind", kindWords(m.kind)},
                              {"want", "a list of { name, value } records"}});
        for (uint32_t k = 0; k < m.count; ++k) {
            const record::Item it = r_.child(m, k);
            if (it.kind != record::Kind::Object)
                throw InputError(spec::errors::memberType,
                                 {{"member", "other"},
                                  {"kind", "a list holding " + std::string(kindWords(it.kind))},
                                  {"want", "a list of { name, value } records"}});
            std::optional<record::Item> n, v, at;
            each(it, [&](const record::Item& c, const std::string& key) {
                if (key == "name") n = c;
                if (key == "value") v = c;
                if (key == "at") at = c;
            });
            if (!n) throw InputError(spec::errors::otherNoName, {{"name", q}});
            std::string name = stringOf(*n, "other's name");
            if (name.empty()) throw InputError(spec::errors::otherNoName, {{"name", q}});
            for (size_t i = 0; i < name.size(); ++i)
                if (name[i] == '=')
                    throw InputError(spec::errors::attrChar,
                                     {{"attribute", "The name of other attribute " + quoted(name)},
                                      {"name", q},
                                      {"char", charWords(name, i)}});
            checkAv(name, "The name of other attribute " + quoted(name), q);
            std::string text = name;
            if (v && v->kind != record::Kind::Null) {
                std::string value = stringOf(*v, "other's value");
                checkAv(value, "Other attribute " + quoted(name), q);
                text += "=" + value;
            }
            if (!at) {
                avs.push_back(std::move(text));
                continue;
            }
            const bool whole = at->kind == record::Kind::Number && (at->flags & record::kInteger);
            std::string n2 = whole ? r_.numberText(*at) : std::string();
            if (n2 == "-0") n2 = "0";
            if (!whole || n2.empty() || n2.front() == '-')
                throw InputError(spec::errors::memberType, {{"member", "other's at"},
                                                            {"kind", kindWords(at->kind)},
                                                            {"want", "a whole number 0 or more"}});
            // Past the attributes' count it's the end: no place that large is written
            placed.emplace_back(n2.size() > 9 ? UINT64_MAX : std::stoull(n2), std::move(text));
        }
    }

    const record::Reader& r_;
};

// A record's form member, when it's "Set-Cookie" or "Cookie"
std::optional<bool> formSet(const record::Reader& r, const record::Item& obj) {
    for (uint32_t m = 0; m < obj.count; ++m) {
        const record::Item c = r.child(obj, m);
        if (c.flags & record::kDupShadowed || r.key(c) != "form" || c.kind != record::Kind::String)
            continue;
        const std::string v = r.text(c);
        if (v == "Set-Cookie") return true;
        if (v == "Cookie") return false;
    }
    return std::nullopt;
}

// Set-Cookie for Auto: a record unless its form says Cookie; a list when an item says Set-Cookie
// (Parse cookies' Cookies of Set-Cookie headers) or carries a member beside name, value, form and
// problems
bool autoSet(const record::Reader& r, const record::Item& root) {
    if (root.kind == record::Kind::Object) return formSet(r, root).value_or(true);
    for (uint32_t k = 0; k < root.count; ++k) {
        const record::Item it = r.child(root, k);
        if (it.kind != record::Kind::Object) continue;
        if (formSet(r, it) == std::optional<bool>(true)) return true;
        for (uint32_t m = 0; m < it.count; ++m) {
            const std::string key = r.key(r.child(it, m));
            if (key != "name" && key != "value" && key != "problems" && key != "form") return true;
        }
    }
    return false;
}

class ComposeCookie : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        auto rec = recordInput(ctx, spec::inputs::in);
        if (!rec) throw InputError(spec::errors::notJson);
        record::Reader r(*rec);
        if (!r.valid() || record::markupFormat(r.format()))
            throw InputError(spec::errors::notCookie, {{"kind", "markup"}});
        const record::Item root = r.root();
        if (root.kind != record::Kind::Object && root.kind != record::Kind::Array)
            throw InputError(spec::errors::notCookie, {{"kind", kindWords(root.kind)}});
        const bool set =
            p.form == spec::Form::setCookie || (p.form == spec::Form::auto_ && autoSet(r, root));
        Writer w(r);
        std::string out;
        if (!set) {
            // A record alone is a pair only when its form says so (Parse cookies' Cookie record)
            if (root.kind != record::Kind::Array && formSet(r, root) != std::optional<bool>(false))
                throw InputError(spec::errors::headerNeedsPairs);
            out = root.kind == record::Kind::Array ? w.cookieHeader(root) : w.cookieHeader(root, 1);
        } else if (root.kind == record::Kind::Object) {
            out = w.setCookie(root, 0);
        } else {
            for (uint32_t k = 0; k < root.count; ++k) {
                if (k) out += '\n';
                out += w.setCookie(r.child(root, k), k + 1);
                ctx.checkCancel();
            }
        }
        ctx.out(spec::outputs::out).write(reinterpret_cast<const uint8_t*>(out.data()), out.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(web_cookie_compose, ComposeCookie)
