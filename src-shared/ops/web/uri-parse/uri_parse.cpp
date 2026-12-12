// Parse URI (ENGINE.md, "Web values"): a URI or a relative reference split into its parts by
// RFC 3986 (appendix B's reading, then the authority's userinfo, host and port), and its query's
// pairs percent-decoded. Read as logs hold URIs: a character RFC 3986 doesn't allow in a part, or
// a "%" without two hex digits, is noted in problems, not refused. Refused: a scheme with a bad
// character, a port that isn't digits or is past 65535, a "[" never closed or followed by
// anything but a port.
//
// - A part that isn't there is absent; one that is there and empty is an empty string
//   (http://h/? has an empty query, http://h/ none). The path is always there, maybe empty.
// - Only the scheme is lowercased (RFC 3986 3.1); a host is kept as written (no IDNA).
// - An IPv6 literal's host is written without its brackets, flagged ipv6 (IPvFuture: ipvFuture);
//   a zone (RFC 6874) stays in it as written, "%25" and all.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../web.h"

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::web_uri_parse;
using namespace web;

struct Uri {
    std::optional<std::string> scheme, user, password, host, port, query, fragment;
    std::string path;
    bool ipv6 = false, ipvFuture = false;
    uint64_t portNumber = 0;
    // Each part's offset in the text, for problems
    size_t userAt = 0, passwordAt = 0, hostAt = 0, pathAt = 0, queryAt = 0, fragmentAt = 0;
};

class ParseUri : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        bool notUtf8 = false;
        const std::string all = validUtf8(readAll(ctx.input().rope()), &notUtf8);
        std::vector<std::string> problems;
        if (notUtf8)
            problems.push_back(
                "the text isn't all UTF-8: U+FFFD stands for the bytes that "
                "aren't");
        // A byte order mark, and white space and controls around the text (a log line's end), are
        // left out, and noted
        size_t from = 0, to = all.size();
        if (std::string_view(all).substr(0, 3) == "\xEF\xBB\xBF") {
            from = 3;
            problems.push_back("a byte order mark before the URI is left out");
        }
        const size_t bom = from;
        auto space = [](char c) { return static_cast<uint8_t>(c) <= 0x20; };
        while (from < to && space(all[from])) ++from;
        while (to > from && space(all[to - 1])) --to;
        if (from != bom || to != all.size())
            problems.push_back("white space around the URI is left out");
        const std::string_view text = std::string_view(all).substr(from, to - from);

        Uri u = split(text, from, problems);
        check(u, problems);

        // The query's pairs: "&"-separated, empty parts left out, each split at its first "="
        std::vector<Pair> pairs;
        bool queryBad = false;
        if (u.query) {
            std::string_view q = *u.query;
            size_t i = 0;
            while (i <= q.size()) {
                size_t j = q.find('&', i);
                if (j == q.npos) j = q.size();
                std::string_view part = q.substr(i, j - i);
                if (!part.empty()) {
                    const size_t eq = part.find('=');
                    Pair pr;
                    pr.name = validUtf8(percentDecode(part.substr(0, eq), p.plus), &queryBad);
                    if (eq != part.npos)
                        pr.value = validUtf8(percentDecode(part.substr(eq + 1), p.plus), &queryBad);
                    pairs.push_back(std::move(pr));
                }
                i = j + 1;
            }
        }
        if (queryBad)
            problems.push_back(
                "the query's pairs decoded aren't all UTF-8: U+FFFD stands for the bytes "
                "that aren't (the query member keeps them)");

        record::TreeRecord tr(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder b(tr);
        b.beginRoot(0, 0);
        if (u.scheme) b.string("scheme", *u.scheme);
        if (u.user) b.string("user", *u.user);
        if (u.password) b.string("password", *u.password);
        if (u.host) b.string("host", *u.host);
        if (u.ipv6) b.boolean("ipv6", true);
        if (u.ipvFuture) b.boolean("ipvFuture", true);
        if (u.port) b.number("port", u.portNumber);
        b.string("path", u.path);
        if (u.query) b.string("query", *u.query);
        if (u.fragment) b.string("fragment", *u.fragment);
        b.beginObject("decoded");
        auto decoded = [&](const char* member, const std::optional<std::string>& part,
                           const char* words, bool host = false) {
            if (!part) return;
            bool bad = false;
            std::string d = validUtf8(percentDecode(*part, false), &bad);
            // An IPv6 zone: "%25" (RFC 6874) or a lone "%" before it, as Compose URI writes it
            if (const Zone z = host && u.ipv6 ? ipv6Zone(*part) : Zone();
                z.at != std::string_view::npos) {
                bad = false;
                d = validUtf8(part->substr(0, z.at) + "%" +
                                  percentDecode(part->substr(z.at + (z.written ? 3 : 1)), false),
                              &bad);
            }
            b.string(member, d);
            if (bad)
                problems.push_back(std::string(words) +
                                   " decoded isn't UTF-8: U+FFFD stands for "
                                   "the bytes that aren't");
        };
        decoded("user", u.user, "the user");
        decoded("password", u.password, "the password");
        decoded("host", u.host, "the host", true);
        decoded("path", u.path, "the path");
        decoded("fragment", u.fragment, "the fragment");
        b.end();
        b.beginArray("problems");
        for (const auto& s : problems) b.string("", s);
        b.end();
        b.end();

        record::TreeRecord qr(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder qb(qr);
        qb.beginRoot(0, 0, true);
        pairItems(qb, pairs);
        qb.end();
        tr.finish(ctx.out(spec::outputs::uri), b.item());
        qr.finish(ctx.out(spec::outputs::query), qb.item());
    }

private:
    // RFC 3986 appendix B, then 3.2's authority; `base` is the text's offset in the input
    static Uri split(std::string_view t, size_t base, std::vector<std::string>& problems) {
        Uri u;
        size_t i = 0;
        const size_t stop = t.find_first_of(":/?#");
        if (stop != t.npos && t[stop] == ':') {
            const std::string_view s = t.substr(0, stop);
            if (s.empty()) throw InputError(spec::errors::emptyScheme);
            if (size_t k = badSchemeChar(s); k != s.npos)
                throw InputError(spec::errors::badScheme,
                                 {{"scheme", shortText(s)}, {"char", charWords(s, k)}});
            std::string lowered(s);
            for (char& c : lowered) c = lower(c);
            u.scheme = lowered;
            i = stop + 1;
        }
        if (t.substr(i, 2) == "//") {
            i += 2;
            size_t end = t.find_first_of("/?#", i);
            if (end == t.npos) end = t.size();
            authority(t.substr(i, end - i), base + i, u, problems);
            i = end;
        }
        size_t end = t.find_first_of("?#", i);
        if (end == t.npos) end = t.size();
        u.path = std::string(t.substr(i, end - i));
        u.pathAt = base + i;
        i = end;
        if (i < t.size() && t[i] == '?') {
            end = t.find('#', i + 1);
            if (end == t.npos) end = t.size();
            u.query = std::string(t.substr(i + 1, end - i - 1));
            u.queryAt = base + i + 1;
            i = end;
        }
        if (i < t.size() && t[i] == '#') {
            u.fragment = std::string(t.substr(i + 1));
            u.fragmentAt = base + i + 1;
        }
        return u;
    }

    static void authority(std::string_view a, size_t at, Uri& u,
                          std::vector<std::string>& problems) {
        // The userinfo ends at the last "@": RFC 3986 allows none inside it, and logs hold them
        const size_t atSign = a.rfind('@');
        std::string_view hp = a;
        size_t hpAt = at;
        if (atSign != a.npos) {
            const std::string_view ui = a.substr(0, atSign);
            if (ui.find('@') != ui.npos)
                problems.push_back(
                    "the user information holds \"@\", which RFC 3986 doesn't "
                    "allow there: the last \"@\" ends it");
            const size_t colon = ui.find(':');
            u.user = std::string(ui.substr(0, colon));
            u.userAt = at;
            if (colon != ui.npos) {
                u.password = std::string(ui.substr(colon + 1));
                u.passwordAt = at + colon + 1;
            }
            hp = a.substr(atSign + 1);
            hpAt = at + atSign + 1;
        }
        std::string_view portText;
        bool hasPort = false;
        if (!hp.empty() && hp.front() == '[') {
            const size_t close = hp.find(']');
            if (close == hp.npos)
                throw InputError(spec::errors::unclosedBracket, {{"offset", std::to_string(hpAt)}});
            std::string_view inside = hp.substr(1, close - 1);
            std::string_view after = hp.substr(close + 1);
            if (!after.empty() && after.front() != ':')
                throw InputError(
                    spec::errors::afterBracket,
                    {{"text", shortText(after)}, {"offset", std::to_string(hpAt + close + 1)}});
            if (!after.empty()) {
                hasPort = true;
                portText = after.substr(1);
            }
            u.host = std::string(inside);
            u.hostAt = hpAt + 1;
            if (!inside.empty() && (inside.front() == 'v' || inside.front() == 'V')) {
                u.ipvFuture = true;
                // IPvFuture: "v" 1*HEXDIG "." 1*( unreserved / sub-delims / ":" )
                size_t dot = inside.find('.');
                bool ok = dot != inside.npos && dot > 1 && dot + 1 < inside.size();
                for (size_t k = 1; ok && k < dot; ++k)
                    if (hexValue(inside[k]) < 0) ok = false;
                for (size_t k = dot + 1; ok && k < inside.size(); ++k)
                    if (!allowedIn(Part::ipLiteral, inside[k])) ok = false;
                if (!ok)
                    problems.push_back("the host " + quoted(inside) +
                                       " isn't an IPvFuture literal (v, hex digits, a dot, then "
                                       "the address)");
            } else {
                u.ipv6 = true;
                std::string_view addr = inside;
                const size_t pct = inside.find('%');
                if (pct != inside.npos) {
                    addr = inside.substr(0, pct);
                    if (inside.substr(pct, 3) != "%25" || pct + 3 == inside.size())
                        problems.push_back(
                            "the host's zone isn't written as RFC 6874 writes it: "
                            "\"%25\" and then the zone");
                }
                if (!ipv6Address(addr))
                    problems.push_back("the host " + quoted(addr) + " isn't an IPv6 address");
            }
        } else {
            const size_t colon = hp.find(':');
            u.host = std::string(hp.substr(0, colon));
            u.hostAt = hpAt;
            if (colon != hp.npos) {
                hasPort = true;
                portText = hp.substr(colon + 1);
            }
        }
        if (hasPort) {
            if (portText.empty()) {
                problems.push_back("the port is empty (a \":\" with no digits): it's left out");
                return;
            }
            for (size_t k = 0; k < portText.size(); ++k) {
                if (!isDigit(portText[k])) {
                    const bool v6 = !u.ipv6 && portText.find(':') != portText.npos;
                    throw InputError(
                        v6 ? spec::errors::portIpv6 : spec::errors::portDigits,
                        {{"port", shortText(portText)}, {"char", charWords(portText, k)}});
                }
            }
            size_t z = portText.find_first_not_of('0');
            std::string_view d = z == portText.npos ? std::string_view("0") : portText.substr(z);
            if (d.size() > 5 || std::stoul(std::string(d)) > 65535)
                throw InputError(spec::errors::portRange, {{"port", shortText(portText)}});
            u.port = std::string(portText);
            u.portNumber = std::stoul(std::string(d));
            if (d.size() != portText.size())
                problems.push_back("the port " + quoted(portText) + " has leading zeros");
        }
    }

    static std::string quoted(std::string_view s) { return "\"" + shortText(s) + "\""; }

    // Each part's characters against RFC 3986: one problem per part for the characters it doesn't
    // allow, and one per "%" without two hex digits
    static void check(const Uri& u, std::vector<std::string>& problems) {
        auto part = [&](const std::optional<std::string>& s, size_t at, Part p) {
            if (!s) return;
            std::string_view t = *s;
            size_t first = t.npos, count = 0;
            for (size_t i = 0; i < t.size();) {
                size_t len = 1;
                codePointAt(t, i, len);
                if (t[i] == '%') {
                    if (!escapeAt(t, i))
                        problems.push_back(std::string(partWords(p)) + " has a \"%\" at byte " +
                                           std::to_string(at + i) +
                                           " without two hex digits after it");
                } else if (len > 1 || !allowedIn(p, t[i])) {
                    if (first == t.npos) first = i;
                    ++count;
                }
                i += len;
            }
            if (count) {
                std::string s2 = std::string(partWords(p)) + " holds " + charWords(t, first);
                if (count > 1) s2 += " and " + std::to_string(count - 1) + " more";
                problems.push_back(s2 + ", which RFC 3986 doesn't allow there unencoded");
            }
        };
        part(u.user, u.userAt, Part::user);
        part(u.password, u.passwordAt, Part::password);
        part(u.host, u.hostAt, u.ipv6 || u.ipvFuture ? Part::ipLiteral : Part::host);
        part(std::optional<std::string>(u.path), u.pathAt, Part::path);
        part(u.query, u.queryAt, Part::query);
        part(u.fragment, u.fragmentAt, Part::fragment);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(web_uri_parse, ParseUri)
