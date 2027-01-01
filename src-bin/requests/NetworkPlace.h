#pragma once
// Where an IP address is: out on the internet, in the user's network, or on this computer. By
// IANA's two lists of addresses with a special purpose (src-shared/iana/README.md). C++17
#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

struct sockaddr;

namespace bineye::requests {

enum class NetworkPlace { internet, network, computer };

/// An IPv6 address, and an IPv4 one as IPv6 has it (`::ffff:192.0.2.1`)
using IpBytes = std::array<uint8_t, 16>;

/// Anything the lists don't call globally reachable is in the network, and so is what they say
/// nothing of but no single computer has (multicast)
NetworkPlace placeOf(const IpBytes& ip);

std::optional<IpBytes> bytesOf(const sockaddr* address);
/// For an address written as one, without a name's lookup
std::optional<IpBytes> bytesOf(std::string_view text);
std::string textOf(const IpBytes& ip);

/// `localhost`, and every name under it (RFC 6761, 6.3): never looked up
bool isLocalhost(std::string_view host);

} // namespace bineye::requests
