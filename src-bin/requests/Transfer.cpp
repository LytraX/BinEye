#include "Transfer.h"

#include <curl/curl.h>

#include <algorithm>
#include <array>
#include <charconv>
#include <chrono>
#include <cstring>
#include <filesystem>
#include <memory>

#ifndef _WIN32
#include <fcntl.h>
#include <sys/socket.h>
#endif

namespace bineye::requests {

using secrets::SecretBytes;

void Cancel::now() {
    const std::lock_guard lock(mutex_);
    isCancelled_ = true;
    if (multi_) curl_multi_wakeup(static_cast<CURLM*>(multi_));
}

bool Cancel::isCancelled() const {
    const std::lock_guard lock(mutex_);
    return isCancelled_;
}

/// The transfer that a Cancel wakes, for as long as it runs
class Running {
public:
    Running(Cancel& cancel, CURLM* multi) : cancel_(cancel) {
        const std::lock_guard lock(cancel_.mutex_);
        cancel_.multi_ = multi;
    }
    ~Running() {
        const std::lock_guard lock(cancel_.mutex_);
        cancel_.multi_ = nullptr;
    }
    Running(const Running&) = delete;
    Running& operator=(const Running&) = delete;

private:
    Cancel& cancel_;
};

namespace {

struct ListEnd {
    void operator()(curl_slist* list) const {
        for (curl_slist* one = list; one; one = one->next)
            secrets::wipe(one->data, std::strlen(one->data));
        curl_slist_free_all(list);
    }
};
using List = std::unique_ptr<curl_slist, ListEnd>;
using Easy = std::unique_ptr<CURL, decltype(&curl_easy_cleanup)>;
using Clock = std::chrono::steady_clock;
using Multi = std::unique_ptr<CURLM, decltype(&curl_multi_cleanup)>;

bool isNamed(std::string_view a, std::string_view b) {
    return a.size() == b.size() && std::equal(a.begin(), a.end(), b.begin(), [](char x, char y) {
               const auto lower = [](char c) { return c >= 'A' && c <= 'Z' ? c + 32 : c; };
               return lower(x) == lower(y);
           });
}

std::string_view trimmed(std::string_view text) {
    while (!text.empty() && std::strchr(" \t\r\n", text.back())) text.remove_suffix(1);
    while (!text.empty() && std::strchr(" \t", text.front())) text.remove_prefix(1);
    return text;
}

class Transfer {
public:
    Transfer(const Hop& hop, Cancel& cancel) : hop_(hop), cancel_(cancel) {}

    HopReply run() {
        const CURLcode code = transfer(false);
        placeTrailers();
        if (reply_.fault == Fault::none) reply_.fault = faultOf(code);
        if (reply_.fault == Fault::certificate) readCertificate();
        return std::move(reply_);
    }

private:
    CURLcode transfer(bool isLook);
    bool set(CURL* easy, bool isLook);
    Fault faultOf(CURLcode code);
    void readCertificate();
    void takeCertificates(CURL* easy);
    void takeLine(std::string_view line);
    void takeTimes(CURL* easy);
    void placeTrailers();
    int64_t sinceCall() const {
        return std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - called_)
            .count();
    }

    static size_t onHeader(char* text, size_t, size_t size, void* self) {
        static_cast<Transfer*>(self)->takeLine({text, size});
        return size;
    }
    static size_t onBody(char* bytes, size_t, size_t size, void* self) {
        auto& me = *static_cast<Transfer*>(self);
        if (me.reply_.body.size() + size > me.hop_.replyLimit) {
            me.reply_.fault = Fault::replyTooLarge;
            return CURL_WRITEFUNC_ERROR;
        }
        me.reply_.body.append(bytes, size);
        return size;
    }
    static int onDebug(CURL*, curl_infotype type, char* bytes, size_t size, void* self);
    static curl_socket_t onSocket(void* self, curlsocktype, curl_sockaddr* to);
    static int onConnected(void* self, char* ip, char*, int, int);
    static int onProgress(void* self, curl_off_t total, curl_off_t done, curl_off_t toSend,
                          curl_off_t sent);

    const Hop& hop_;
    Cancel& cancel_;
    HopReply reply_;
    List headers_;
    List names_;
    std::array<char, CURL_ERROR_SIZE> text_{};
    bool isHeadDone_ = false; // the empty line after the last header came
    bool hasChunks_ = false;
    std::vector<std::string> trailerLines_;
    const Clock::time_point called_ = Clock::now();
    int64_t begun_ = 0;    // when libcurl's own clock began, by `called_`
    int64_t tunnelAt_ = 0; // when the proxy's answer to CONNECT came, by libcurl's clock
    long connectStatus_ = 0;
    long verify_ = 0;
    std::optional<IpBytes> refused_;
};

// The only way to the bytes before libcurl takes the chunks apart. What was sent comes by here too,
// with its secrets
int Transfer::onDebug(CURL*, curl_infotype type, char* bytes, size_t size, void* self) {
    auto& me = *static_cast<Transfer*>(self);
    if (type == CURLINFO_HEADER_IN && !me.reply_.wasSent) me.tunnelAt_ = me.sinceCall() - me.begun_;
    if (type != CURLINFO_DATA_IN || !me.hasChunks_ || me.reply_.isJoined) return 0;
    if (me.reply_.chunks.size() + size > 2 * me.hop_.replyLimit + (1 << 20)) {
        me.reply_.isJoined = true;
        me.reply_.chunks = {};
    } else {
        me.reply_.chunks.append(bytes, size);
    }
    return 0;
}

curl_socket_t Transfer::onSocket(void* self, curlsocktype, curl_sockaddr* to) {
    auto& me = *static_cast<Transfer*>(self);
    if (me.hop_.proxy.empty() && me.hop_.mayConnect) {
        const auto ip = bytesOf(&to->addr);
        if (!ip || !me.hop_.mayConnect(*ip)) {
            if (ip && !me.refused_) me.refused_ = ip;
            return CURL_SOCKET_BAD;
        }
    }
#ifdef _WIN32
    return WSASocketW(to->family, to->socktype, to->protocol, nullptr, 0,
                      WSA_FLAG_OVERLAPPED | WSA_FLAG_NO_HANDLE_INHERIT);
#else
    const int made = socket(to->family, to->socktype, to->protocol);
    if (made >= 0) fcntl(made, F_SETFD, FD_CLOEXEC);
    return made;
#endif
}

int Transfer::onConnected(void* self, char* ip, char*, int, int) {
    auto& me = *static_cast<Transfer*>(self);
    if (me.cancel_.isCancelled()) return CURL_PREREQFUNC_ABORT;
    if (me.hop_.proxy.empty() && me.hop_.mayConnect) {
        const auto there = bytesOf(std::string_view(ip));
        if (!there || !me.hop_.mayConnect(*there)) {
            me.refused_ = there;
            return CURL_PREREQFUNC_ABORT;
        }
        me.reply_.ip = textOf(*there);
    }
    me.reply_.wasSent = true;
    me.reply_.isConnecting = false;
    return CURL_PREREQFUNC_OK;
}

int Transfer::onProgress(void* self, curl_off_t total, curl_off_t done, curl_off_t toSend,
                         curl_off_t sent) {
    auto& me = *static_cast<Transfer*>(self);
    if (!me.hop_.onProgress) return 0;
    if (!me.reply_.wasSent)
        me.hop_.onProgress(Step::connecting, 0, -1);
    else if (me.isHeadDone_)
        me.hop_.onProgress(Step::receiving, done, total > 0 ? total : -1);
    else if (sent < toSend)
        me.hop_.onProgress(Step::sending, sent, toSend);
    else
        me.hop_.onProgress(Step::waiting, 0, -1);
    return 0;
}

// The status line begins a reply; one with a 1xx comes before the real one. What comes after the
// empty line is a trailer
void Transfer::takeLine(std::string_view line) {
    const std::string_view text = trimmed(line);
    if (line.substr(0, 5) == "HTTP/" && (!isHeadDone_ || reply_.status < 200)) {
        isHeadDone_ = false;
        reply_.headers.clear();
        reply_.head = line;
        const size_t version = text.find(' ');
        if (version == std::string_view::npos) return;
        reply_.http = text.substr(5, version - 5);
        const std::string_view rest = trimmed(text.substr(version));
        reply_.status = 0;
        const char* const end = rest.data() + std::min<size_t>(3, rest.size());
        std::from_chars(rest.data(), end, reply_.status); // an integer (floats.h)
        reply_.reason = trimmed(rest.substr(std::min<size_t>(3, rest.size())));
        return;
    }
    const size_t from = reply_.head.size();
    if (!isHeadDone_) reply_.head += line;
    if (text.empty()) {
        isHeadDone_ = true;
        hasChunks_ = std::any_of(
            reply_.headers.begin(), reply_.headers.end(),
            [](const RawHeader& one) { return isNamed(one.name, "transfer-encoding"); });
        return;
    }
    const size_t colon = line.find(':');
    if (colon == std::string_view::npos) return;
    const std::string_view value = trimmed(line.substr(colon + 1));
    RawHeader header{std::string(trimmed(line.substr(0, colon))), std::string(value)};
    const auto within = static_cast<size_t>(value.data() - line.data());
    if (isHeadDone_) {
        header.at = within;
        reply_.trailers.push_back(std::move(header));
        trailerLines_.emplace_back(line.substr(0, line.find_first_of("\r\n")));
    } else {
        header.at = from + within;
        reply_.headers.push_back(std::move(header));
    }
}

// libcurl doesn't say where it read them. They are the last lines
void Transfer::placeTrailers() {
    size_t end = reply_.chunks.size();
    for (size_t k = trailerLines_.size(); k-- > 0;) {
        const size_t found =
            end ? reply_.chunks.rfind("\n" + trailerLines_[k], end - 1) : std::string::npos;
        size_t& at = reply_.trailers[k].at;
        at = found == std::string::npos ? found : found + 1 + at;
        end = found == std::string::npos ? 0 : found;
    }
}

void Transfer::takeTimes(CURL* easy) {
    const auto at = [easy](CURLINFO what) {
        curl_off_t us = 0;
        curl_easy_getinfo(easy, what, &us);
        return static_cast<int64_t>(us);
    };
    Times& times = reply_.times;
    const int64_t all = at(CURLINFO_TOTAL_TIME_T);
    int64_t last = 0;
    // One that libcurl has no time for, or that was over before the one ahead of it, takes none
    const auto until = [&](int64_t us) {
        const int64_t took = std::max<int64_t>(std::min(us, all) - last, 0);
        last += took;
        return took;
    };
    std::string_view looked = hop_.address.target.host;
    if (!hop_.proxy.empty()) {
        looked = hop_.proxy;
        if (const size_t scheme = looked.find("://"); scheme != std::string_view::npos)
            looked.remove_prefix(scheme + 3);
        looked = looked.substr(0, looked.rfind(':'));
        if (!looked.empty() && looked.front() == '[') looked = looked.substr(1, looked.size() - 2);
    }
    const int64_t name = until(at(CURLINFO_NAMELOOKUP_TIME_T));
    const bool isNumber = bytesOf(looked).has_value();
    if (!isNumber) times.name = name;
    const bool isTls = hop_.address.target.scheme == "https";
    times.connect = until(isTls ? std::max(at(CURLINFO_CONNECT_TIME_T), tunnelAt_)
                                : at(CURLINFO_PRETRANSFER_TIME_T)) +
                    (isNumber ? name : 0);
    if (isTls) times.tls = until(at(CURLINFO_APPCONNECT_TIME_T));
    times.send = until(at(CURLINFO_POSTTRANSFER_TIME_T));
    times.wait = until(at(CURLINFO_STARTTRANSFER_TIME_T));
    times.receive = until(all);
    times.all = begun_ + all;
}

bool Transfer::set(CURL* easy, bool isLook) {
    bool isSet = true;
    const auto put = [&](CURLoption option, auto value) {
        isSet = curl_easy_setopt(easy, option, value) == CURLE_OK && isSet;
    };
    put(CURLOPT_URL, hop_.address.text.c_str());
    put(CURLOPT_ERRORBUFFER, text_.data());
    put(CURLOPT_PROTOCOLS_STR, "http,https");
    put(CURLOPT_PATH_AS_IS, 1L);
    put(CURLOPT_FOLLOWLOCATION, 0L);
    put(CURLOPT_NOSIGNAL, 1L);
    // Without these libcurl sends again by itself when a kept connection was closed
    put(CURLOPT_FRESH_CONNECT, 1L);
    put(CURLOPT_FORBID_REUSE, 1L);
    // Always both: without them libcurl reads the proxies of the environment
    put(CURLOPT_PROXY, hop_.proxy.c_str());
    put(CURLOPT_NOPROXY, "");
    put(CURLOPT_SUPPRESS_CONNECT_HEADERS, 1L);
    put(CURLOPT_HTTP_CONTENT_DECODING, 0L);
    put(CURLOPT_HTTP_VERSION, long{CURL_HTTP_VERSION_1_1});
    put(CURLOPT_TIMEOUT_MS, static_cast<long>(isLook ? kConnectMs : hop_.timeoutMs));
    put(CURLOPT_CONNECTTIMEOUT_MS, static_cast<long>(std::min(kConnectMs, hop_.timeoutMs)));
    // A name's lookup can't be stopped: nobody waits for its end
    put(CURLOPT_QUICK_EXIT, 1L);
    put(CURLOPT_OPENSOCKETFUNCTION, &Transfer::onSocket);
    put(CURLOPT_OPENSOCKETDATA, this);

    put(CURLOPT_SSLVERSION, long{CURL_SSLVERSION_TLSv1_2});
    put(CURLOPT_CERTINFO, 1L);
    const std::string trust = trustList();
    if (!trust.empty()) put(CURLOPT_CAINFO, trust.c_str());
#if defined(_WIN32)
    // A certificate whose list of revoked ones can't be fetched is taken, as browsers do
    put(CURLOPT_SSL_OPTIONS, long{CURLSSLOPT_REVOKE_BEST_EFFORT});
#endif
    const auto add = [&isSet](List& list, std::string_view text) {
        SecretBytes whole = secrets::secretBytes(text);
        whole.push_back('\0');
        curl_slist* const longer = curl_slist_append(list.get(), whole.data());
        isSet = isSet && longer;
        if (!longer) return;
        (void)list.release();
        list.reset(longer);
    };
    for (const auto& name : testWorld().names) add(names_, name);
    if (names_) put(CURLOPT_RESOLVE, names_.get());
    if (isLook) {
        put(CURLOPT_SSL_VERIFYPEER, 0L);
        put(CURLOPT_SSL_VERIFYHOST, 0L);
        put(CURLOPT_CONNECT_ONLY, 1L);
        return isSet;
    }

    put(CURLOPT_PREREQFUNCTION, &Transfer::onConnected);
    put(CURLOPT_PREREQDATA, this);
    put(CURLOPT_NOPROGRESS, 0L);
    put(CURLOPT_XFERINFOFUNCTION, &Transfer::onProgress);
    put(CURLOPT_XFERINFODATA, this);
    put(CURLOPT_DEBUGFUNCTION, &Transfer::onDebug);
    put(CURLOPT_DEBUGDATA, this);
    if (isSet) put(CURLOPT_VERBOSE, 1L); // without the function it writes all to stderr
    put(CURLOPT_HEADERFUNCTION, &Transfer::onHeader);
    put(CURLOPT_HEADERDATA, this);
    put(CURLOPT_WRITEFUNCTION, &Transfer::onBody);
    put(CURLOPT_WRITEDATA, this);

    if (hop_.method == "HEAD") {
        put(CURLOPT_NOBODY, 1L);
    } else if (hop_.body) {
        put(CURLOPT_POST, 1L);
        put(CURLOPT_POSTFIELDS, hop_.body->empty() ? "" : hop_.body->data());
        put(CURLOPT_POSTFIELDSIZE_LARGE, static_cast<curl_off_t>(hop_.body->size()));
    } else {
        put(CURLOPT_HTTPGET, 1L);
    }
    put(CURLOPT_CUSTOMREQUEST, hop_.method.c_str());

    // First, also before one of the user's: libcurl looks at the first alone, sends the user's and
    // leaves out what belongs to it. It would wait for a 100, and send a request that is answered
    // with a 417 a second time by itself
    add(headers_, "Expect:");
    // libcurl adds these by itself where nobody says anything of them
    for (const char* own : {"Accept", "Content-Type", "User-Agent", "Proxy-Connection"}) {
        const bool isGiven =
            std::any_of(hop_.headers.begin(), hop_.headers.end(),
                        [own](const auto& one) { return isNamed(one.first, own); });
        if (!isGiven) add(headers_, std::string(own) + ":");
    }
    for (const auto& [name, value] : hop_.headers) {
        SecretBytes text = secrets::secretBytes(name);
        // libcurl's own way to write an empty one
        text.push_back(value.empty() ? ';' : ':');
        if (!value.empty()) {
            text.push_back(' ');
            text.insert(text.end(), value.begin(), value.end());
        }
        add(headers_, secrets::view(text));
    }
    put(CURLOPT_HTTPHEADER, headers_.get());
    return isSet;
}

void Transfer::takeCertificates(CURL* easy) {
    curl_certinfo* info = nullptr;
    if (curl_easy_getinfo(easy, CURLINFO_CERTINFO, &info) != CURLE_OK || !info) return;
    std::vector<std::string> found;
    for (int k = 0; k < info->num_of_certs; ++k)
        for (const curl_slist* one = info->certinfo[k]; one; one = one->next)
            if (!std::strncmp(one->data, "Cert:", 5)) found.push_back(derOf(one->data + 5));
    found.erase(std::remove(found.begin(), found.end(), std::string()), found.end());
    if (!found.empty()) reply_.certificates = std::move(found);
}

CURLcode Transfer::transfer(bool isLook) {
    const Multi multi(curl_multi_init(), curl_multi_cleanup);
    const Easy easy(curl_easy_init(), curl_easy_cleanup);
    if (!setUp() || !multi || !easy || !set(easy.get(), isLook)) return CURLE_FAILED_INIT;
    curl_multi_setopt(multi.get(), CURLMOPT_QUICK_EXIT, 1L);
    const Running running(cancel_, multi.get());
    if (!isLook) reply_.isConnecting = true;

    CURLcode code = CURLE_FAILED_INIT;
    begun_ = sinceCall();
    if (curl_multi_add_handle(multi.get(), easy.get()) != CURLM_OK) return code;
    for (bool isDone = false; !isDone;) {
        int still = 0, left = 0;
        if (cancel_.isCancelled()) {
            code = CURLE_ABORTED_BY_CALLBACK;
            break;
        }
        if (curl_multi_perform(multi.get(), &still) != CURLM_OK) break;
        while (const CURLMsg* message = curl_multi_info_read(multi.get(), &left))
            if (message->msg == CURLMSG_DONE) {
                code = message->data.result;
                isDone = true;
            }
        if (!isDone && curl_multi_poll(multi.get(), nullptr, 0, 1000, nullptr) != CURLM_OK) break;
    }
    takeCertificates(easy.get());
    if (!isLook) {
        takeTimes(easy.get());
        long isProxied = 0;
        curl_easy_getinfo(easy.get(), CURLINFO_USED_PROXY, &isProxied);
        reply_.isProxied = isProxied != 0;
        curl_easy_getinfo(easy.get(), CURLINFO_HTTP_CONNECTCODE, &connectStatus_);
        curl_easy_getinfo(easy.get(), CURLINFO_SSL_VERIFYRESULT, &verify_);
    }
    curl_multi_remove_handle(multi.get(), easy.get());
    return code;
}

Fault Transfer::faultOf(CURLcode code) {
    if (cancel_.isCancelled()) return Fault::cancelled;
    const bool hasProxy = !hop_.proxy.empty();
    if (hasProxy && (connectStatus_ == 407 || (code == CURLE_OK && reply_.status == 407)))
        return Fault::proxySignIn;
    switch (code) {
    case CURLE_OK:
        // A connection closed in the middle of the headers is no fault for libcurl
        return isHeadDone_ && reply_.status >= 200 ? Fault::none : Fault::brokenOff;
    case CURLE_COULDNT_RESOLVE_PROXY:
    case CURLE_PROXY:
        return Fault::proxy;
    case CURLE_COULDNT_RESOLVE_HOST:
        return Fault::unknownHost;
    case CURLE_ABORTED_BY_CALLBACK:
    case CURLE_COULDNT_CONNECT:
        if (refused_) {
            reply_.ip = textOf(*refused_);
            return Fault::nearby;
        }
        return hasProxy ? Fault::proxy : Fault::noConnection;
    case CURLE_OPERATION_TIMEDOUT:
        return Fault::timeout;
    case CURLE_SSL_CONNECT_ERROR:
        return Fault::tls;
    case CURLE_PEER_FAILED_VERIFICATION:
    case CURLE_SSL_ISSUER_ERROR:
        return Fault::certificate;
    case CURLE_SSL_CACERT_BADFILE:
        return Fault::noTrustList;
    case CURLE_GOT_NOTHING:
    case CURLE_SEND_ERROR:
    case CURLE_RECV_ERROR:
    case CURLE_PARTIAL_FILE:
        if (!reply_.wasSent) return hasProxy && connectStatus_ ? Fault::proxy : Fault::tls;
        return Fault::brokenOff;
    case CURLE_UNSUPPORTED_PROTOCOL: // HTTP/0.9, or another HTTP than 1
    case CURLE_WEIRD_SERVER_REPLY:
    case CURLE_BAD_CONTENT_ENCODING:
    case CURLE_TOO_LARGE:
        return Fault::badReply;
    default:
        return Fault::failed;
    }
}

void Transfer::readCertificate() {
    std::optional<CertificateFault> system;
#ifdef _WIN32
    // Schannel's texts are in the language and the code page of the system; its code is in them
    const std::string_view text(text_.data());
    const auto has = [&](std::string_view one) { return text.find(one) != std::string_view::npos; };
    if (has("SEC_E_CERT_EXPIRED") || has("0x80090328"))
        system = CertificateFault::expired;
    else if (has("SEC_E_WRONG_PRINCIPAL") || has("0x80090322"))
        system = CertificateFault::otherName;
    else if (has("SEC_E_UNTRUSTED_ROOT") || has("0x80090325"))
        system = CertificateFault::untrusted;
    else if (has("CRYPT_E_REVOKED") || has("0x80092010"))
        system = CertificateFault::revoked;
    // It doesn't give a refused certificate. A second connection that isn't checked, and that
    // nothing is sent on, has it
    if (reply_.certificates.empty()) transfer(true);
#else
    // X509_V_ERR_CERT_REVOKED, X509_V_ERR_CERT_HAS_EXPIRED
    if (verify_ == 23) system = CertificateFault::revoked;
    if (verify_ == 10) system = CertificateFault::expired;
#endif
    const std::string leaf = reply_.certificates.empty() ? "" : reply_.certificates.front();
    reply_.certificate = readFault(leaf, hop_.address.target.host, system);
}

} // namespace

bool isCookie(const RawHeader& header) {
    return isNamed(header.name, "set-cookie") || isNamed(header.name, "set-cookie2");
}

Stretches cookiesIn(const std::vector<RawHeader>& headers) {
    Stretches out;
    for (const auto& one : headers) {
        if (!isCookie(one)) continue;
        // All of it rather than none when its place isn't known
        if (one.at == std::string::npos) return {{0, std::string::npos}};
        out.emplace_back(one.at, one.value.size());
    }
    return out;
}

std::string trustList() {
    if (!testWorld().trust.empty()) return testWorld().trust;
#ifdef __linux__
    // Where the distributions keep them
    for (const char* place :
         {"/etc/ssl/certs/ca-certificates.crt", "/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem",
          "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/ca-bundle.pem", "/etc/pki/tls/cacert.pem",
          "/etc/ssl/cert.pem"}) {
        std::error_code error;
        if (std::filesystem::is_regular_file(place, error)) return place;
    }
#endif
    return {};
}

TestWorld& testWorld() {
    static auto* const world = new TestWorld();
    return *world;
}

bool setUp() {
    static const CURLcode done = curl_global_init(CURL_GLOBAL_DEFAULT);
    return done == CURLE_OK;
}

HopReply send(const Hop& hop, Cancel& cancel) {
#ifdef __linux__
    if (hop.address.target.scheme == "https" && trustList().empty()) {
        HopReply reply;
        reply.fault = Fault::noTrustList;
        return reply;
    }
#endif
    return Transfer(hop, cancel).run();
}

} // namespace bineye::requests
