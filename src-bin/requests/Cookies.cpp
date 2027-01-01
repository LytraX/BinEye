#include "Cookies.h"

#include <curl/curl.h>

#include <algorithm>
#include <ctime>

namespace bineye::requests {

using secrets::view;

namespace {

std::string_view trimmed(std::string_view text) {
    const auto isSpace = [](char c) { return c == ' ' || c == '\t'; };
    while (!text.empty() && isSpace(text.front())) text.remove_prefix(1);
    while (!text.empty() && isSpace(text.back())) text.remove_suffix(1);
    return text;
}

std::pair<std::string_view, std::string_view> atEquals(std::string_view text) {
    const size_t equals = text.find('=');
    if (equals == std::string_view::npos) return {text, {}};
    return {trimmed(text.substr(0, equals)), trimmed(text.substr(equals + 1))};
}

// RFC 6265, 5.1.3
bool isUnder(const std::string& host, const std::string& domain) {
    if (host == domain) return true;
    return host.size() > domain.size() && !bytesOf(std::string_view(host)) &&
           host.compare(host.size() - domain.size() - 1, std::string::npos, "." + domain) == 0;
}

} // namespace

std::vector<CookiePart> cookieParts(std::string_view text) {
    std::vector<CookiePart> out;
    for (size_t at = 0; at < text.size();) {
        const size_t end = std::min(text.find(';', at), text.size());
        const std::string_view part = trimmed(text.substr(at, end - at));
        if (!part.empty())
            out.push_back(
                {static_cast<size_t>(part.data() - text.data()), part, atEquals(part).first});
        at = end + 1;
    }
    return out;
}

std::string_view soughtValue(std::string_view text) {
    const std::string_view pair = text.substr(0, text.find(';'));
    std::string_view value = trimmed(pair.substr(pair.find('=') + 1)); // all of it without one
    while (!value.empty() && value.front() == '"') value.remove_prefix(1);
    while (!value.empty() && value.back() == '"') value.remove_suffix(1);
    return value;
}

std::optional<Cookie> readCookie(std::string_view text, const std::string& host) {
    const size_t end = std::min(text.find(';'), text.size());
    const std::string_view pair = text.substr(0, end);
    const auto [name, value] = atEquals(pair);
    const bool isText = std::all_of(pair.begin(), pair.end(), [](char c) {
        return static_cast<unsigned char>(c) >= 0x20 && c != 0x7f;
    });
    if (pair.find('=') == std::string_view::npos || name.empty() || !isText) return std::nullopt;
    Cookie out{std::string(name), std::string(value), host};
    std::optional<bool> isOverByAge;
    bool isOverByDay = false, isForIt = true;
    for (const CookiePart& part : cookieParts(text.substr(end))) {
        const std::string_view its = atEquals(part.text).second;
        const std::string what = inSmall(part.name);
        if (what == "secure") {
            out.isSecure = true;
        } else if (what == "max-age") {
            const bool isMinus = !its.empty() && its.front() == '-';
            const std::string_view digits = its.substr(isMinus ? 1 : 0);
            if (!digits.empty() && digits.find_first_not_of("0123456789") == digits.npos)
                isOverByAge = isMinus || digits.find_first_not_of('0') == digits.npos;
        } else if (what == "expires") {
            const time_t day = curl_getdate(std::string(its).c_str(), nullptr);
            isOverByDay = day != -1 && day <= std::time(nullptr);
        } else if (what == "domain") {
            std::string domain = inSmall(its);
            if (!domain.empty() && domain.front() == '.') domain.erase(0, 1);
            // One without a dot would be all of `com`
            out.isDomain = domain.find('.') != std::string::npos && !bytesOf(its);
            isForIt = domain.empty() || domain == host || (out.isDomain && isUnder(host, domain));
            out.host = out.isDomain ? domain : host;
        }
    }
    out.isOver = isOverByAge.value_or(isOverByDay);
    return isForIt ? std::optional(out) : std::nullopt;
}

void Cookies::take(const HopReply& reply, const std::string& host) {
    for (const auto& header : reply.headers) {
        auto one = isCookie(header) ? readCookie(header.value, host) : std::nullopt;
        if (!one) continue;
        const auto isIt = [&](const Cookie& old) {
            return old.name == one->name && old.host == one->host && old.isDomain == one->isDomain;
        };
        all_.erase(std::remove_if(all_.begin(), all_.end(), isIt), all_.end());
        all_.push_back(std::move(*one));
    }
}

Going Cookies::with(const Going& going) const {
    const Target& to = going.address.target;
    std::vector<const Cookie*> its;
    for (const Cookie& one : all_) {
        const bool isFor = one.isDomain ? isUnder(to.host, one.host) : one.host == to.host;
        if (!isFor || (one.isSecure && to.scheme != "https")) continue;
        const auto isIt = [&](const Cookie* old) { return old->name == one.name; };
        its.erase(std::remove_if(its.begin(), its.end(), isIt), its.end());
        its.push_back(&one);
    }
    Going out = going;
    if (its.empty()) return out;
    Header cookie{"Cookie", {}, {}};
    cookie.isPlainAlready = true;
    const auto add = [&cookie](const Made& from, size_t at, size_t size) {
        if (!cookie.value.bytes.empty()) append(cookie.value, madeOf("; "), 0, 2);
        append(cookie.value, from, at, size);
    };
    for (const auto& header : going.headers) {
        if (inSmall(header.name) != "cookie") continue;
        for (const CookiePart& part : cookieParts(view(header.value.bytes)))
            if (std::none_of(its.begin(), its.end(),
                             [&](const Cookie* one) { return one->name == part.name; }))
                add(header.value, part.at, part.text.size());
        cookie.secrets.insert(cookie.secrets.end(), header.secrets.begin(), header.secrets.end());
        cookie.isPlainAlready =
            cookie.isPlainAlready && (header.isPlainAlready || header.secrets.empty());
    }
    for (const Cookie* one : its) {
        if (one->isOver) continue;
        Made made = madeOf(one->name + "=" + one->value);
        made.stretches.front().isCookies = true;
        add(made, 0, made.bytes.size());
    }
    auto& all = out.headers;
    const auto isOld = [](const Header& one) { return inSmall(one.name) == "cookie"; };
    const auto at = std::find_if(all.begin(), all.end(), isOld) - all.begin();
    all.erase(std::remove_if(all.begin() + at, all.end(), isOld), all.end());
    if (!cookie.value.bytes.empty()) all.insert(all.begin() + at, std::move(cookie));
    return out;
}

} // namespace bineye::requests
