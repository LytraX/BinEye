#include <windows.h>
#include <winhttp.h>

#include "Proxy.h"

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

} // namespace

std::string systemProxy(const Address& address) {
    WINHTTP_CURRENT_USER_IE_PROXY_CONFIG user{};
    if (!WinHttpGetIEProxyConfigForCurrentUser(&user)) return {};
    std::string named = narrow(user.lpszProxy), past = narrow(user.lpszProxyBypass);
    const std::wstring script = user.lpszAutoConfigUrl ? user.lpszAutoConfigUrl : L"";
    for (wchar_t* text : {user.lpszProxy, user.lpszProxyBypass, user.lpszAutoConfigUrl})
        if (text) GlobalFree(text);

    if (user.fAutoDetect || !script.empty()) {
        const HINTERNET session =
            WinHttpOpen(nullptr, WINHTTP_ACCESS_TYPE_NO_PROXY, nullptr, nullptr, 0);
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
        WINHTTP_PROXY_INFO found{};
        // The script hears of the host alone, as browsers tell it
        const std::wstring url = wide(address.target.scheme + "://" + address.authority + "/");
        const bool isFound =
            session && WinHttpGetProxyForUrl(session, url.c_str(), &options, &found);
        if (isFound) {
            named = found.dwAccessType == WINHTTP_ACCESS_TYPE_NAMED_PROXY ? narrow(found.lpszProxy)
                                                                          : std::string();
            past = narrow(found.lpszProxyBypass);
            if (found.lpszProxy) GlobalFree(found.lpszProxy);
            if (found.lpszProxyBypass) GlobalFree(found.lpszProxyBypass);
        }
        if (session) WinHttpCloseHandle(session);
    }
    return named.empty() || isPast(past, address.target) ? std::string()
                                                         : proxyIn(named, address.target.scheme);
}

} // namespace bineye::requests
