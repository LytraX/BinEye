#pragma once
// An address that a request goes to, taken apart by libcurl: what is checked and what is connected
// to are then the same. C++17
#include <string>
#include <string_view>

namespace bineye::requests {

/// What an answer of the user's holds for
struct Target {
    std::string scheme; // "http" or "https"
    std::string host;   // in small letters, an IPv6 address without its brackets
    int port = 0;

    bool operator==(const Target& other) const {
        return scheme == other.scheme && host == other.host && port == other.port;
    }
    bool operator!=(const Target& other) const { return !(*this == other); }
};

struct Address {
    Target target;
    /// All of it, as it goes out: without what is after a #
    std::string text;
    /// What `Host` has
    std::string authority;
};

enum class AddressFault { none, address, scheme };

AddressFault readAddress(std::string_view text, Address& out);
/// A reply's `Location`, which may be relative to the address that gave it (RFC 3986, 5.2)
AddressFault readLocation(const Address& from, std::string_view location, Address& out);

/// In small letters, ASCII's alone: hosts and names of headers
std::string inSmall(std::string_view text);

} // namespace bineye::requests
