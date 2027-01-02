#include <windows.h>
#include <winhttp.h>

#include "Proxy.h"

#include <optional>

namespace bineye::requests {

namespace {

std::wstring wide(const std::string& text) {
    return {text.begin(), text.end()}; // an address is ASCII
}

std::string narrow(const wchar_t* text) {
    if (!text) return {};
    std::string out;
    for (; *text; ++text) out += *text < 128 ? static_cast<char>(*text) : '?';
    return out;
}

struct Asked {
    HANDLE isAnswered;
    bool isFound;
};

void CALLBACK onStatus(HINTERNET, DWORD_PTR context, DWORD status, void*, DWORD) {
    if (status != WINHTTP_CALLBACK_STATUS_GETPROXYFORURL_COMPLETE &&
        status != WINHTTP_CALLBACK_STATUS_REQUEST_ERROR)
        return;
    auto* const asked = reinterpret_cast<Asked*>(context);
    asked->isFound = status == WINHTTP_CALLBACK_STATUS_GETPROXYFORURL_COMPLETE;
    SetEvent(asked->isAnswered);
}

// The script's word, or nothing where it has none. Only this way to ask it also tells of SOCKS:
// WinHttpGetProxyForUrl says "without a proxy" then
std::optional<std::string> byScript(const Address& address, WINHTTP_AUTOPROXY_OPTIONS& options) {
    const HINTERNET session =
        WinHttpOpen(nullptr, WINHTTP_ACCESS_TYPE_NO_PROXY, nullptr, nullptr, WINHTTP_FLAG_ASYNC);
    Asked asked{CreateEventW(nullptr, FALSE, FALSE, nullptr), false};
    HINTERNET resolver = nullptr;
    WINHTTP_PROXY_RESULT found{};
    if (session && asked.isAnswered) {
        WinHttpSetStatusCallback(
            session, onStatus,
            WINHTTP_CALLBACK_FLAG_REQUEST_ERROR | WINHTTP_CALLBACK_FLAG_GETPROXYFORURL_COMPLETE, 0);
        WinHttpCreateProxyResolver(session, &resolver);
    }
    // The script hears of the host alone, as browsers tell it
    const std::wstring url = wide(address.target.scheme + "://" + address.authority + "/");
    std::optional<std::string> out;
    if (resolver &&
        WinHttpGetProxyForUrlEx(resolver, url.c_str(), &options,
                                reinterpret_cast<DWORD_PTR>(&asked)) == ERROR_IO_PENDING) {
        WaitForSingleObject(asked.isAnswered, INFINITE);
        if (asked.isFound && !WinHttpGetProxyResult(resolver, &found) && found.cEntries) {
            const auto& first = found.pEntries[0];
            const bool isSocks = first.ProxyScheme == INTERNET_SCHEME_SOCKS;
            out = first.fProxy && !first.fBypass
                      ? (isSocks ? "socks4a://" : "http://") + narrow(first.pwszProxy) + ":" +
                            std::to_string(first.ProxyPort)
                      : std::string();
            WinHttpFreeProxyResult(&found);
        }
    }
    if (resolver) WinHttpCloseHandle(resolver);
    if (session) WinHttpCloseHandle(session);
    if (asked.isAnswered) CloseHandle(asked.isAnswered);
    return out;
}

} // namespace

std::string systemProxy(const Address& address) {
    WINHTTP_CURRENT_USER_IE_PROXY_CONFIG user{};
    if (!WinHttpGetIEProxyConfigForCurrentUser(&user)) return {};
    const std::string named = narrow(user.lpszProxy), past = narrow(user.lpszProxyBypass);
    const std::wstring script = user.lpszAutoConfigUrl ? user.lpszAutoConfigUrl : L"";
    for (wchar_t* text : {user.lpszProxy, user.lpszProxyBypass, user.lpszAutoConfigUrl})
        if (text) GlobalFree(text);

    if (user.fAutoDetect || !script.empty()) {
        WINHTTP_AUTOPROXY_OPTIONS options{};
        if (user.fAutoDetect) {
            options.dwFlags |= WINHTTP_AUTOPROXY_AUTO_DETECT;
            options.dwAutoDetectFlags =
                WINHTTP_AUTO_DETECT_TYPE_DHCP | WINHTTP_AUTO_DETECT_TYPE_DNS_A;
        }
        if (!script.empty()) {
            options.dwFlags |= WINHTTP_AUTOPROXY_CONFIG_URL;
            options.lpszAutoConfigUrl = script.c_str();
        }
        if (const auto found = byScript(address, options)) return *found;
    }
    return named.empty() || isPast(past, address.target) ? std::string()
                                                         : proxyIn(named, address.target.scheme);
}

} // namespace bineye::requests
