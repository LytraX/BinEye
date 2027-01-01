#pragma once
// One request on its way and its reply, with libcurl: one connection, nothing sent twice, no
// redirect followed, no cookie, no cache, no sign-in. What goes wrong comes as a code of ours:
// libcurl's and the system's texts go nowhere, as they can hold what was sent. C++17
#include "../../src-shared/cpp/bineye/secrets/crypto.h"
#include "Address.h"
#include "Certificate.h"
#include "NetworkPlace.h"

#include <cstdint>
#include <functional>
#include <mutex>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace bineye::requests {

/// Ends a transfer from another thread, at once
class Cancel {
public:
    void now();
    bool isCancelled() const;

private:
    friend class Running;
    mutable std::mutex mutex_;
    void* multi_ = nullptr;
    bool isCancelled_ = false;
};

/// To find the address, connect and agree on TLS
constexpr int64_t kConnectMs = 10'000;

enum class Step { connecting, sending, waiting, receiving };

struct Hop {
    std::string method;
    Address address;
    /// All of them but `Content-Length`; a value without spaces at its ends
    std::vector<std::pair<std::string, secrets::SecretBytes>> headers;
    /// Nothing: none. Kept as it is until the transfer's end
    const secrets::SecretBytes* body = nullptr;

    /// Empty: without one
    std::string proxy;
    /// For all of it
    int64_t timeoutMs = 60'000;
    uint64_t replyLimit = 0;
    /// Asked with every address before it's connected to. Not with a proxy's
    std::function<bool(const IpBytes&)> mayConnect;
    /// `total` is -1 when nobody knows it
    std::function<void(Step, int64_t done, int64_t total)> onProgress;
};

enum class Fault {
    none,
    nearby, // an address that `mayConnect` refused: `ip`
    unknownHost,
    noConnection,
    timeout,
    tls,
    certificate,
    noTrustList,
    proxy,
    proxySignIn,
    brokenOff,
    badReply,
    replyTooLarge,
    cancelled,
    failed,
};

struct RawHeader {
    std::string name;
    std::string value;
    /// Where the value is: in the reply's `head`, for a trailer in its `chunks`; npos: unknown
    size_t at = std::string::npos;
};

/// In microseconds, one after the other. As in ReplyTimes of request.ts
struct Times {
    std::optional<int64_t> proxy, name, tls;
    int64_t connect = 0, send = 0, wait = 0, receive = 0;
    /// From the call to the last byte, without `proxy`
    int64_t all = 0;
};

struct HopReply {
    Fault fault = Fault::none;
    /// Whether the server may have something of it
    bool wasSent = false;
    bool isConnecting = false;
    CertificateWord certificate;

    std::string http; // "1.1"
    int status = 0;
    std::string reason;
    std::vector<RawHeader> headers;
    std::vector<RawHeader> trailers;
    std::string body;
    /// To the empty line, as it came
    std::string head;
    /// The body as it came, when that isn't `body`: in its chunks, with the trailers
    std::string chunks;
    /// They took too much memory: none are kept
    bool isJoined = false;
    Times times;
    std::string ip;
    bool isProxied = false;
    /// As DER, the server's own first
    std::vector<std::string> certificates;
};

bool isCookie(const RawHeader& header);
/// Where the values of its cookies are, `[from, size]` in their order
using Stretches = std::vector<std::pair<size_t, size_t>>;
Stretches cookiesIn(const std::vector<RawHeader>& headers);

/// What libcurl and its TLS set up once, done by the first `send` otherwise. They end themselves at
/// the program's exit, before what was registered with atexit ahead of this
bool setUp();

HopReply send(const Hop& hop, Cancel& cancel);

/// The file with whom this computer trusts, where the system has no other way to ask (Linux);
/// empty: there is none
std::string trustList();

/// What a test has in the place of the world: names and addresses out there, on one computer
struct TestWorld {
    /// The only certificates to trust, without the system's word
    std::string trust;
    /// `name:port:address`: a name's lookup
    std::vector<std::string> names;
    /// Where an address is said to be
    std::function<NetworkPlace(const IpBytes&)> placeOf;
};
TestWorld& testWorld();

} // namespace bineye::requests
