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

Made madeOf(std::string_view text);

Going firstOf(const Ready& ready, const std::string& userAgent);
/// True for one that says how long its body is, also when it has none
bool needsLength(const Going& going);
bool hasSecret(const Going& going, const Ready& ready);

struct Redirected {
    bool is = false;
    /// Why it isn't followed, by the names of requests.ts; else `to` is the next
    const char* stop = nullptr;
    Going to;
    std::optional<Approval> allowed; // when it's another target
};
/// What a reply sends the request to
Redirected redirectOf(const Going& going, const HopReply& reply, const Ready& ready,
                      const std::function<std::optional<Approval>(const Target&)>& allowedAt);

} // namespace bineye::requests
