#include "Proxy.h"

#include "NetworkPlace.h"
#include "Transfer.h"

#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <memory>
#include <mutex>
#include <optional>
#include <thread>

namespace bineye::requests {

namespace {

// What is between the separators of Windows' lists, in small letters
template <typename Each>
void eachOf(std::string_view list, const Each& each) {
    constexpr std::string_view separators = "; \t\r\n";
    for (size_t at = list.find_first_not_of(separators); at != std::string_view::npos;) {
        const size_t end = std::min(list.find_first_of(separators, at), list.size());
        each(inSmall(list.substr(at, end - at)));
        at = list.find_first_not_of(separators, end);
    }
}

// `*` is any text, a dot too
bool isLike(std::string_view text, std::string_view pattern) {
    size_t at = 0, in = 0, star = std::string_view::npos, from = 0;
    while (at < text.size()) {
        if (in < pattern.size() && pattern[in] == '*') {
            star = in++;
            from = at;
        } else if (in < pattern.size() && pattern[in] == text[at]) {
            ++in;
            ++at;
        } else if (star != std::string_view::npos) {
            in = star + 1;
            at = ++from;
        } else {
            return false;
        }
    }
    return pattern.find_first_not_of('*', in) == std::string_view::npos;
}

} // namespace

bool isPast(std::string_view list, const Target& target) {
    bool isIn = false;
    const bool isV6 = target.host.find(':') != std::string::npos;
    const std::string host = isV6 ? "[" + target.host + "]" : target.host;
    eachOf(list, [&](std::string entry) {
        if (entry == "<local>") {
            isIn = isIn || (!isV6 && host.find('.') == std::string::npos);
            return;
        }
        if (const size_t scheme = entry.find("://"); scheme != std::string::npos) {
            if (entry.substr(0, scheme) != target.scheme) return;
            entry.erase(0, scheme + 3);
        }
        isIn =
            isIn || isLike(host, entry) || isLike(host + ":" + std::to_string(target.port), entry);
    });
    return isIn;
}

std::string proxyIn(std::string_view list, const std::string& scheme) {
    std::string forAll, forIt, socks;
    eachOf(list, [&](const std::string& entry) {
        const size_t equals = entry.find('=');
        if (equals == std::string::npos) {
            if (forAll.empty()) forAll = entry;
            return;
        }
        const std::string kind = entry.substr(0, equals), proxy = entry.substr(equals + 1);
        if (kind == scheme) forIt = proxy;
        if (kind == "socks") socks = proxy;
    });
    const auto with = [](const std::string& kind, const std::string& proxy) {
        return proxy.find("://") == std::string::npos ? kind + "://" + proxy : proxy;
    };
    if (!forIt.empty()) return with("http", forIt);
    if (!forAll.empty()) return with("http", forAll);
    return socks.empty() ? std::string() : with("socks4a", socks);
}

FoundProxy findProxy(const Address& address, int64_t timeoutMs, Cancel& cancel) {
    const auto ip = bytesOf(std::string_view(address.target.host));
    if (isLocalhost(address.target.host) || (ip && placeOf(*ip) == NetworkPlace::computer))
        return {};
    struct Asked {
        std::mutex mutex;
        std::condition_variable isThere;
        std::optional<std::string> proxy;
    };
    const auto asked = std::make_shared<Asked>();
    std::thread([asked, address] {
        std::string proxy = systemProxy(address);
        const std::lock_guard lock(asked->mutex);
        asked->proxy = std::move(proxy);
        asked->isThere.notify_one();
    }).detach();
    using Clock = std::chrono::steady_clock;
    const auto until = Clock::now() + std::chrono::milliseconds(timeoutMs);
    std::unique_lock lock(asked->mutex);
    // A Cancel tells nobody here
    while (!asked->isThere.wait_for(lock, std::chrono::milliseconds(25),
                                    [&] { return asked->proxy.has_value(); })) {
        if (cancel.isCancelled()) return {FoundProxy::Is::cancelled, {}, true};
        if (Clock::now() > until) return {FoundProxy::Is::timeout, {}, true};
    }
    return {FoundProxy::Is::found, *asked->proxy, true};
}

} // namespace bineye::requests
