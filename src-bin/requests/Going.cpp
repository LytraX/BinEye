#include "Going.h"

#include <algorithm>

namespace bineye::requests {

using secrets::view;

Made madeOf(std::string_view text) {
    Made made;
    made.bytes = secrets::secretBytes(text);
    if (!text.empty()) made.stretches.push_back({0, text.size(), {}});
    return made;
}

Going firstOf(const Ready& ready, const std::string& userAgent) {
    Going going{ready.method, ready.address, {}, ready.body.has_value()};
    const auto named = [&](const char* name) {
        return std::find_if(ready.headers.begin(), ready.headers.end(),
                            [name](const Header& one) { return inSmall(one.name) == name; });
    };
    // libcurl puts it first, wherever it was, and writes its name so
    const auto host = named("host");
    going.headers.push_back({"Host", madeOf(ready.address.authority), {}});
    if (host != ready.headers.end()) {
        going.headers.front().value = host->value;
        going.headers.front().secrets = host->secrets;
    }
    const auto agent = named("user-agent");
    if (agent == ready.headers.end())
        going.headers.push_back({"User-Agent", madeOf(userAgent), {}});
    for (const auto& header : ready.headers) {
        const std::string name = inSmall(header.name);
        if (name == "host" || (name == "user-agent" && header.value.bytes.empty())) continue;
        going.headers.push_back(header);
    }
    return going;
}

bool needsLength(const Going& going) {
    return going.hasBody || going.method == "POST" || going.method == "PUT" ||
           going.method == "PATCH";
}

bool hasSecret(const Going& going, const Ready& ready) {
    return (going.hasBody && !ready.bodySecrets.empty()) ||
           std::any_of(going.headers.begin(), going.headers.end(), [](const Header& one) {
               return !one.secrets.empty() && !one.isPlainAlready;
           });
}

Redirected redirectOf(const Going& going, const HopReply& reply, const SecretSearch& search,
                      const std::function<std::optional<Approval>(const Target&)>& allowedAt) {
    const Target& from = going.address.target;
    const auto location =
        std::find_if(reply.headers.begin(), reply.headers.end(),
                     [](const RawHeader& one) { return inSmall(one.name) == "location"; });
    const int status = reply.status;
    const bool isRedirect =
        (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) &&
        location != reply.headers.end();
    Redirected out;
    out.is = isRedirect;
    if (!isRedirect) return out;
    const auto stopped = [&](const char* why) {
        out.stop = why;
        return out;
    };
    Address to;
    if (readLocation(going.address, location->value, to) != AddressFault::none)
        return stopped("badAddress");
    if (from.scheme == "https" && to.target.scheme == "http") return stopped("plain");

    Going& following = out.to;
    following = going;
    following.address = to;
    // As browsers do, and RFC 9110, 15.4 allows
    const bool isGet = (status == 303 && going.method != "HEAD") ||
                       ((status == 301 || status == 302) && going.method == "POST");
    if (isGet) {
        following.method = "GET";
        following.hasBody = false;
    }
    const auto drop = [&](const auto& isIt) {
        auto& all = following.headers;
        all.erase(std::remove_if(all.begin(), all.end(), isIt), all.end());
    };
    if (isGet) drop([](const Header& one) { return inSmall(one.name).rfind("content-", 0) == 0; });
    // Also the way from HTTP to HTTPS of one host
    const bool isSame = to.target == from ||
                        (to.target.host == from.host && from.scheme == "http" && from.port == 80 &&
                         to.target.scheme == "https" && to.target.port == 443);
    if (isSame) return out;
    out.isElsewhere = true;
    if (const auto allowed = allowedAt(to.target)) out.nearby = allowed->nearby;
    const auto ip = ipOf(to.target);
    const NetworkPlace place = ip ? whereIs(*ip) : NetworkPlace::internet;
    const bool mayLeadThere =
        place == NetworkPlace::internet ||
        std::find(out.nearby.begin(), out.nearby.end(), place) != out.nearby.end();
    std::vector<std::string> inAddress;
    search.in(to.text, inAddress);
    if (!mayLeadThere || following.hasBody || !inAddress.empty()) return stopped("notAllowed");
    drop([](const Header& one) {
        return !one.secrets.empty() ||
               !isListed("|accept|accept-language|accept-encoding|user-agent|range|", one.name);
    });
    following.headers.insert(following.headers.begin(), Header{"Host", madeOf(to.authority), {}});
    return out;
}

} // namespace bineye::requests
