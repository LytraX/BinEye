#pragma once

// The update check's one request (docs/en/architecture/UPDATES.md): a GET of latest.json through
// the system's own HTTP stack (WinHTTP, NSURLSession, libsoup 3), so the user's proxy and
// certificates apply. The headers are BinEye's version, what it accepts and what HTTP needs. No
// cookies, no cache, no referrer, no redirect followed. C++17, and no webview: the tests build it
// alone.

#include <chrono>
#include <cstddef>
#include <functional>
#include <mutex>
#include <string>

namespace UpdateRequest {

// What the page gets as `error` (HostErrorCodes in bindings.ts)
/// Nothing was reached: no network, no such host, a connection or a certificate refused
constexpr const char* UPDATE_ERROR_OFFLINE = "offline";
/// The request was sent and no whole answer came in time
constexpr const char* UPDATE_ERROR_TIMEOUT = "timeout";
/// Any status but 200, a redirect included; `status` has it
constexpr const char* UPDATE_ERROR_HTTP = "http";
/// An answer without a version in it: cut short, too long, or not the JSON expected
constexpr const char* UPDATE_ERROR_INVALID = "invalid";

constexpr std::chrono::seconds TIME_LIMIT{15};
constexpr std::size_t MAX_BODY = 64 * 1024;

struct Address {
    bool secure = true;
    std::string host;
    int port = 443;
    std::string path;

    std::string url() const;
};

/// The address of latest.json. Only a debug build takes another one, from BINEYE_UPDATE_URL.
Address address();

/// An http or https URL's parts; false when it isn't one
bool parseAddress(const std::string& url, Address& address);

/// Stops a request from another thread: `fetch` gives what wakes it up, and takes it back.
class Cancellation {
public:
    void cancel();
    bool cancelled() const;
    void onCancel(std::function<void()> wake);

private:
    mutable std::mutex mutex_;
    bool cancelled_ = false;
    std::function<void()> wake_;
};

struct Answer {
    enum class End {
        Answered, // `status`, and `body` when it's 200
        TooLong,  // more than MAX_BODY
        Failed,   // an error before the whole answer
        TimedOut,
        Cancelled
    };
    End end = End::Failed;
    /// The request went out, so the server may have it, whatever came after
    bool sent = false;
    int status = 0;
    std::string body;
};

/// The GET, on the calling thread: it returns when it ends, at TIME_LIMIT, or when it's cancelled.
/// One implementation per system (UpdateRequestWin.cpp, UpdateRequestMac.mm, UpdateRequestGtk.cpp).
Answer fetch(const Address& address, const std::string& userAgent, Cancellation& cancellation);

/// The version in latest.json's text, or empty: a JSON object whose `version` is `x.y.z`
std::string versionIn(const std::string& body);

/// The page's result: `{ success: true, version }` or `{ success: false, error, status? }`
std::string resultJson(const Answer& answer);

} // namespace UpdateRequest
