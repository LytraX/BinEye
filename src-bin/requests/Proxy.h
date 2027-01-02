#pragma once
// The proxy that the system's settings name for an address, also by a script of theirs. libcurl
// itself reads only the environment. One file per system. C++17
#include "Address.h"

#include <cstdint>
#include <string>
#include <string_view>

namespace bineye::requests {

class Cancel;

struct FoundProxy {
    enum class Is { found, cancelled, timeout } is = Is::found;
    /// As libcurl takes it (`http://proxy.example:8080`, `socks5h://…`); empty: none
    std::string address;
    /// Not for this computer
    bool wasAsked = false;
};

/// None for this computer. The system is asked on a thread of its own, as a script can keep it
/// waiting for a name server
FoundProxy findProxy(const Address& address, int64_t timeoutMs, Cancel& cancel);

/// The system's own word, for findProxy. Can take seconds
std::string systemProxy(const Address& address);

/// For Windows' list of hosts that go past the proxy: `*.example.com; 10.*; <local>`
bool isPast(std::string_view list, const Target& target);
/// For Windows' list of proxies: `proxy:8080`, or `http=proxy:80;https=other:8080;socks=third:1080`
std::string proxyIn(std::string_view list, const std::string& scheme);

} // namespace bineye::requests
