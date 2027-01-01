#include <gio/gio.h>

#include "Proxy.h"

namespace bineye::requests {

std::string systemProxy(const Address& address) {
    const std::string url = address.target.scheme + "://" + address.authority + "/";
    gchar** const all =
        g_proxy_resolver_lookup(g_proxy_resolver_get_default(), url.c_str(), nullptr, nullptr);
    if (!all) return {};
    std::string proxy;
    for (gchar** one = all; *one; ++one) {
        proxy = *one;
        if (proxy == "direct://") proxy.clear();
        // libcurl has no name for "any SOCKS"; with an h the proxy looks up the name
        if (proxy.rfind("socks://", 0) == 0) proxy.replace(0, 5, "socks5h");
        if (proxy.rfind("socks5://", 0) == 0) proxy.replace(0, 6, "socks5h");
        break;
    }
    g_strfreev(all);
    return proxy;
}

} // namespace bineye::requests
