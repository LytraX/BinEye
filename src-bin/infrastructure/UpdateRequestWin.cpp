// The update check's request on Windows: WinHTTP, asynchronous, so a request that hangs anywhere (a
// name lookup, a proxy script, the server) can be closed at the time limit or at the quit. WinHTTP
// keeps no cache, and adds no Accept-Language and no Accept-Encoding.
#ifdef _WIN32

#include "UpdateRequest.h"

#include <condition_variable>
#include <mutex>
#include <vector>

#include <windows.h>
#include <winhttp.h>

#include "../utils/StringUtils.h"

namespace UpdateRequest {

namespace {

/// What WinHTTP's threads tell the waiting one
struct Exchange {
    std::mutex mutex;
    std::condition_variable changed;
    /// The request's bytes went to the server
    bool sent = false;
    /// The send is complete, which WinHTTP may say only when the answer starts
    bool sendDone = false;
    bool headers = false;
    bool failed = false;
    bool closed = false;
    bool cancelled = false;
    /// The last read's bytes, or -1 while it runs
    long read = -1;
};

void CALLBACK onStatus(HINTERNET, DWORD_PTR context, DWORD status, LPVOID, DWORD length) {
    auto* exchange = reinterpret_cast<Exchange*>(context);
    if (!exchange) return;
    // Told under the lock: once the waiting thread sees `closed`, the exchange is gone
    std::lock_guard<std::mutex> lock(exchange->mutex);
    switch (status) {
    case WINHTTP_CALLBACK_STATUS_REQUEST_SENT:
        exchange->sent = true;
        break;
    case WINHTTP_CALLBACK_STATUS_SENDREQUEST_COMPLETE:
        exchange->sendDone = true;
        break;
    case WINHTTP_CALLBACK_STATUS_HEADERS_AVAILABLE:
        exchange->headers = true;
        break;
    case WINHTTP_CALLBACK_STATUS_READ_COMPLETE:
        exchange->read = static_cast<long>(length);
        break;
    case WINHTTP_CALLBACK_STATUS_REQUEST_ERROR:
        exchange->failed = true;
        break;
    case WINHTTP_CALLBACK_STATUS_HANDLE_CLOSING:
        exchange->closed = true;
        break;
    default:
        return;
    }
    exchange->changed.notify_all();
}

/// A handle closed when it goes out of scope
struct Handle {
    HINTERNET handle;
    ~Handle() {
        if (handle) WinHttpCloseHandle(handle);
    }
};

void setOption(HINTERNET handle, DWORD option, DWORD value) {
    WinHttpSetOption(handle, option, &value, sizeof(value));
}

/// The exchange's steps, each started and then waited for
class Steps {
public:
    Steps(HINTERNET request, Exchange& exchange, Answer& answer)
        : request_(request), exchange_(exchange), answer_(answer) {}

    void run() {
        if (!WinHttpSendRequest(request_, L"Accept: application/json\r\n", static_cast<DWORD>(-1),
                                WINHTTP_NO_REQUEST_DATA, 0, 0,
                                reinterpret_cast<DWORD_PTR>(&exchange_)) ||
            !wait([this] { return exchange_.sendDone; }) ||
            !WinHttpReceiveResponse(request_, nullptr) ||
            !wait([this] { return exchange_.headers; })) {
            return;
        }
        DWORD status = 0;
        DWORD size = sizeof(status);
        if (!WinHttpQueryHeaders(request_, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                                 WINHTTP_HEADER_NAME_BY_INDEX, &status, &size,
                                 WINHTTP_NO_HEADER_INDEX)) {
            return;
        }
        answer_.status = static_cast<int>(status);
        if (status == 200 && !readBody()) return;
        answer_.end = Answer::End::Answered;
    }

private:
    bool readBody() {
        while (true) {
            {
                std::lock_guard<std::mutex> lock(exchange_.mutex);
                exchange_.read = -1;
            }
            if (!WinHttpReadData(request_, buffer_.data(), static_cast<DWORD>(buffer_.size()),
                                 nullptr) ||
                !wait([this] { return exchange_.read >= 0; })) {
                return false;
            }
            // Nothing writes `read` or the buffer until the next WinHttpReadData
            if (exchange_.read == 0) return true;
            answer_.body.append(buffer_.data(), static_cast<std::size_t>(exchange_.read));
            if (answer_.body.size() > MAX_BODY) {
                answer_.end = Answer::End::TooLong;
                answer_.body.clear();
                return false;
            }
        }
    }

    /// True when `ready`; false, with the answer's end set, when it can't come any more
    template <typename Ready>
    bool wait(Ready ready) {
        std::unique_lock<std::mutex> lock(exchange_.mutex);
        const bool ended = exchange_.changed.wait_until(
            lock, deadline_, [&] { return exchange_.failed || exchange_.cancelled || ready(); });
        answer_.sent = exchange_.sent;
        if (exchange_.cancelled) {
            answer_.end = Answer::End::Cancelled;
        } else if (!ended) {
            answer_.end = Answer::End::TimedOut;
        } else if (!exchange_.failed) {
            return true;
        }
        return false;
    }

    const std::chrono::steady_clock::time_point deadline_ =
        std::chrono::steady_clock::now() + TIME_LIMIT;
    HINTERNET request_;
    Exchange& exchange_;
    Answer& answer_;
    /// WinHTTP writes here until the request's handle is closed
    std::vector<char> buffer_ = std::vector<char>(16 * 1024);
};

} // namespace

Answer fetch(const Address& address, const std::string& userAgent, Cancellation& cancellation) {
    Answer answer;
    const Handle session{WinHttpOpen(StringUtils::utf8ToWide(userAgent).c_str(),
                                     WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME,
                                     WINHTTP_NO_PROXY_BYPASS, WINHTTP_FLAG_ASYNC)};
    if (!session.handle) return answer;
    const Handle connection{WinHttpConnect(session.handle,
                                           StringUtils::utf8ToWide(address.host).c_str(),
                                           static_cast<INTERNET_PORT>(address.port), 0)};
    if (!connection.handle) return answer;
    HINTERNET request = WinHttpOpenRequest(
        connection.handle, L"GET", StringUtils::utf8ToWide(address.path).c_str(), nullptr,
        WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, address.secure ? WINHTTP_FLAG_SECURE : 0);
    if (!request) return answer;

    setOption(request, WINHTTP_OPTION_DISABLE_FEATURE,
              WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_REDIRECTS);
    // The user's sign-in answers a proxy that asks for it, never the server. A Windows without this
    // level keeps its default, which signs in to nothing outside the intranet
#ifdef WINHTTP_AUTOLOGON_SECURITY_LEVEL_PROXY_ONLY
    setOption(request, WINHTTP_OPTION_AUTOLOGON_POLICY,
              WINHTTP_AUTOLOGON_SECURITY_LEVEL_PROXY_ONLY);
#endif

    Exchange exchange;
    DWORD_PTR context = reinterpret_cast<DWORD_PTR>(&exchange);
    if (!WinHttpSetOption(request, WINHTTP_OPTION_CONTEXT_VALUE, &context, sizeof(context)) ||
        WinHttpSetStatusCallback(request, onStatus,
                                 WINHTTP_CALLBACK_FLAG_ALL_COMPLETIONS |
                                     WINHTTP_CALLBACK_FLAG_SEND_REQUEST |
                                     WINHTTP_CALLBACK_FLAG_HANDLES,
                                 0) == WINHTTP_INVALID_STATUS_CALLBACK) {
        WinHttpCloseHandle(request);
        return answer;
    }
    cancellation.onCancel([&exchange] {
        std::lock_guard<std::mutex> lock(exchange.mutex);
        exchange.cancelled = true;
        exchange.changed.notify_all();
    });

    Steps steps(request, exchange, answer);
    steps.run();

    cancellation.onCancel(nullptr);
    // Closing ends whatever still runs. After the handle's last notification nothing touches the
    // exchange or the buffer
    WinHttpCloseHandle(request);
    std::unique_lock<std::mutex> lock(exchange.mutex);
    exchange.changed.wait(lock, [&] { return exchange.closed; });
    return answer;
}

} // namespace UpdateRequest

#endif
