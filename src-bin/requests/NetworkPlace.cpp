#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#endif

#include "NetworkPlace.h"

#include <algorithm>
#include <cstring>

namespace bineye::requests {

namespace {

struct Range {
    const char* block;
    int bits;
    bool isOpen; // IANA's "Globally Reachable"
};

// The registry's rows in its order. Updated 2026-12-08
constexpr Range kV4[] = {
    {"0.0.0.0", 8, false},      {"0.0.0.0", 32, false},         {"10.0.0.0", 8, false},
    {"100.64.0.0", 10, false},  {"127.0.0.0", 8, false},        {"169.254.0.0", 16, false},
    {"172.16.0.0", 12, false},  {"192.0.0.0", 24, false},       {"192.0.0.0", 29, false},
    {"192.0.0.8", 32, false},   {"192.0.0.9", 32, true},        {"192.0.0.10", 32, true},
    {"192.0.0.170", 32, false}, {"192.0.0.171", 32, false},     {"192.0.2.0", 24, false},
    {"192.31.196.0", 24, true}, {"192.52.193.0", 24, true},     {"192.88.99.0", 24, false},
    {"192.88.99.2", 32, false}, {"192.168.0.0", 16, false},     {"192.175.48.0", 24, true},
    {"198.18.0.0", 15, false},  {"198.51.100.0", 24, false},    {"203.0.113.0", 24, false},
    {"240.0.0.0", 4, false},    {"255.255.255.255", 32, false},
};

// Updated 2025-10-09
constexpr Range kV6[] = {
    {"::1", 128, false},        {"::", 128, false},         {"::ffff:0:0", 96, false},
    {"64:ff9b::", 96, true},    {"64:ff9b:1::", 48, false}, {"100::", 64, false},
    {"100:0:0:1::", 64, false}, {"2001::", 23, false},      {"2001::", 32, false},
    {"2001:1::1", 128, true},   {"2001:1::2", 128, true},   {"2001:1::3", 128, true},
    {"2001:2::", 48, false},    {"2001:3::", 32, true},     {"2001:4:112::", 48, true},
    {"2001:10::", 28, false},   {"2001:20::", 28, true},    {"2001:30::", 28, true},
    {"2001:db8::", 32, false},  {"2002::", 16, false},      {"2620:4f:8000::", 48, true},
    {"3fff::", 20, false},      {"5f00::", 16, false},      {"fc00::", 7, false},
    {"fe80::", 10, false},
};

constexpr uint8_t kMapped[12] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff};

bool isV4(const IpBytes& ip) {
    return std::equal(std::begin(kMapped), std::end(kMapped), ip.begin());
}

bool isIn(const IpBytes& ip, const IpBytes& block, int bits) {
    const auto whole = static_cast<size_t>(bits / 8);
    if (!std::equal(ip.begin(), ip.begin() + whole, block.begin())) return false;
    const int rest = bits % 8;
    return !rest || ((ip[whole] ^ block[whole]) >> (8 - rest)) == 0;
}

// The narrowest range of the list that it's in says what it is; none says it's an ordinary one
template <size_t N>
bool isOpen(const IpBytes& ip, const Range (&list)[N], int shift) {
    int bits = -1;
    bool open = true;
    for (const Range& range : list)
        if (range.bits > bits && isIn(ip, *bytesOf(range.block), range.bits + shift)) {
            bits = range.bits;
            open = range.isOpen;
        }
    return open;
}

IpBytes v4At(const IpBytes& ip, size_t at) {
    IpBytes out{};
    std::copy(std::begin(kMapped), std::end(kMapped), out.begin());
    std::copy_n(ip.begin() + at, 4, out.begin() + 12);
    return out;
}

} // namespace

std::optional<IpBytes> bytesOf(std::string_view text) {
    const std::string address(text);
    IpBytes out{};
    if (inet_pton(AF_INET6, address.c_str(), out.data()) == 1) return out;
    std::copy(std::begin(kMapped), std::end(kMapped), out.begin());
    if (inet_pton(AF_INET, address.c_str(), out.data() + 12) == 1) return out;
    return std::nullopt;
}

std::optional<IpBytes> bytesOf(const sockaddr* address) {
    IpBytes out{};
    if (address->sa_family == AF_INET6) {
        sockaddr_in6 v6;
        std::memcpy(&v6, address, sizeof v6);
        std::memcpy(out.data(), &v6.sin6_addr, 16);
        return out;
    }
    if (address->sa_family != AF_INET) return std::nullopt;
    sockaddr_in v4;
    std::memcpy(&v4, address, sizeof v4);
    std::copy(std::begin(kMapped), std::end(kMapped), out.begin());
    std::memcpy(out.data() + 12, &v4.sin_addr, 4);
    return out;
}

std::string textOf(const IpBytes& ip) {
    char text[INET6_ADDRSTRLEN] = "";
    if (isV4(ip))
        inet_ntop(AF_INET, ip.data() + 12, text, sizeof text);
    else
        inet_ntop(AF_INET6, ip.data(), text, sizeof text);
    return text;
}

NetworkPlace placeOf(const IpBytes& ip) {
    if (isV4(ip)) {
        // 0.0.0.0 reaches this computer on Linux and macOS
        if (ip[12] == 127 || (!ip[12] && !ip[13] && !ip[14] && !ip[15]))
            return NetworkPlace::computer;
        const bool isMulticast = (ip[12] & 0xf0) == 0xe0;
        return isOpen(ip, kV4, 96) && !isMulticast ? NetworkPlace::internet : NetworkPlace::network;
    }
    if (std::all_of(ip.begin(), ip.begin() + 15, [](uint8_t b) { return b == 0; }) && ip[15] <= 1)
        return NetworkPlace::computer;
    // Those with an IPv4 address inside lead to that one: its translation (RFC 6052), 6to4
    // (RFC 3056) and the old form without `ffff` (RFC 4291, 2.5.5.1)
    if (isIn(ip, *bytesOf("64:ff9b::"), 96) || isIn(ip, *bytesOf("::"), 96))
        return placeOf(v4At(ip, 12));
    if (isIn(ip, *bytesOf("2002::"), 16)) return placeOf(v4At(ip, 2));
    // All that was ever given out is in 2000::/3 (RFC 4291, 2.4)
    const bool isGivenOut = (ip[0] & 0xe0) == 0x20;
    return isGivenOut && isOpen(ip, kV6, 0) ? NetworkPlace::internet : NetworkPlace::network;
}

bool isLocalhost(std::string_view host) {
    if (!host.empty() && host.back() == '.') host.remove_suffix(1);
    constexpr std::string_view name = "localhost";
    if (host.size() < name.size() || host.substr(host.size() - name.size()) != name) return false;
    return host.size() == name.size() || host[host.size() - name.size() - 1] == '.';
}

} // namespace bineye::requests
