#pragma once
// The cookies that the replies of one send set, for the redirects after them (RFC 6265, 5.3
// and 5.4). Paths aren't looked at, and the last one of a name counts. C++17
#include "Going.h"

#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::requests {

struct Cookie {
    std::string name, value;
    /// The host that set it, or the domain with all hosts under it
    std::string host;
    bool isDomain = false;
    bool isSecure = false;
    bool isOver = false;
};
/// A `Set-Cookie` of that host; nothing for one that no browser takes
std::optional<Cookie> readCookie(std::string_view text, const std::string& host);

/// The parts of a `Cookie` header: each `name=value` with its place, without the spaces around it
struct CookiePart {
    size_t at = 0;
    std::string_view text, name;
};
std::vector<CookiePart> cookieParts(std::string_view text);

/// What is sought of a `name=value`, or of a whole `Set-Cookie`, also one that no browser takes:
/// the value, without its quotes
std::string_view soughtValue(std::string_view text);

class Cookies {
public:
    /// Those that `reply` of this host sets or ends
    void take(const HopReply& reply, const std::string& host);
    /// The same with those that are for its address, in the place of its own of the same names
    Going with(const Going& going) const;

private:
    std::vector<Cookie> all_;
};

} // namespace bineye::requests
