#pragma once
// One request of a send: the first, or what a redirect makes of it. C++17
#include "Ready.h"

namespace bineye::requests {

struct Going {
    std::string method;
    Address address;
    std::vector<Header> headers; // all but `Content-Length`, in the order they go out
    bool hasBody = false;
};

/// A request as it went out, and what came of it
struct Exchange {
    Going sent;
    HopReply reply;
    int64_t sentAt = 0; // in milliseconds since 1970
    int64_t tookUs = 0; // in microseconds
    bool isCovered = false;
    /// The names of the secrets that came back in it; none for a cookie of the way
    std::vector<std::string> covered;
};

Made madeOf(std::string_view text);

Going firstOf(const Ready& ready, const std::string& userAgent);
/// True for one that says how long its body is, also when it has none
bool needsLength(const Going& going);
/// But for cookies that may go without encryption
bool hasSecret(const Going& going, const Ready& ready);

struct Redirected {
    bool is = false;
    /// Why it isn't followed, by the names of requests.ts; else `to` is the next
    const char* stop = nullptr;
    Going to;
    /// At another server: there `nearby` is where it may lead
    bool isElsewhere = false;
    std::vector<NetworkPlace> nearby;
};
/// What a reply sends the request to. Out on the internet another server needs no approval: it gets
/// nothing that is anybody's own
Redirected redirectOf(const Going& going, const HopReply& reply, const SecretSearch& search,
                      const std::function<std::optional<Approval>(const Target&)>& allowedAt);

} // namespace bineye::requests
