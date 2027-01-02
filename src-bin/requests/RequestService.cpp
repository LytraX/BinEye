#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

#include "RequestService.h"

#include "../../src-shared/cpp/bineye/secrets/json_text.h"
#include "Cookies.h"
#include "Going.h"
#include "Proxy.h"

#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <map>
#include <mutex>
#include <set>

namespace bineye::requests {

namespace json = secrets::json;
using secrets::SecretBytes;
using Clock = std::chrono::steady_clock;

namespace {

constexpr uint64_t kBodyPiece = 3ull << 20;
constexpr size_t kMostQuestions = 64;
constexpr size_t kMostRedirects = 5;
constexpr auto kProgressPause = std::chrono::milliseconds(100);

const char* nameOf(Fault fault) {
    switch (fault) {
    case Fault::unknownHost:
        return "unknownHost";
    case Fault::noConnection:
        return "noConnection";
    case Fault::timeout:
        return "timeout";
    case Fault::tls:
        return "tls";
    case Fault::certificate:
        return "certificate";
    case Fault::noTrustList:
        return "noTrustList";
    case Fault::proxy:
        return "proxy";
    case Fault::proxySignIn:
        return "proxySignIn";
    case Fault::brokenOff:
        return "brokenOff";
    case Fault::badReply:
        return "badReply";
    case Fault::replyTooLarge:
        return "replyTooLarge";
    case Fault::cancelled:
        return "cancelled";
    default:
        return "failed";
    }
}

// Whether this computer has a way out at all. Nothing is sent: a UDP socket's connect only looks
// for the way, here to an address that documentation has (RFC 5737, RFC 3849)
bool isOffline() {
    const auto hasWay = [](const char* text, int family) {
        sockaddr_storage to{};
        socklen_t size = 0;
        if (family == AF_INET) {
            auto* v4 = reinterpret_cast<sockaddr_in*>(&to);
            v4->sin_family = AF_INET;
            v4->sin_port = htons(443);
            inet_pton(AF_INET, text, &v4->sin_addr);
            size = sizeof(sockaddr_in);
        } else {
            auto* v6 = reinterpret_cast<sockaddr_in6*>(&to);
            v6->sin6_family = AF_INET6;
            v6->sin6_port = htons(443);
            inet_pton(AF_INET6, text, &v6->sin6_addr);
            size = sizeof(sockaddr_in6);
        }
        const auto made = socket(family, SOCK_DGRAM, 0);
#ifdef _WIN32
        if (made == INVALID_SOCKET) return false;
        const bool is = connect(made, reinterpret_cast<sockaddr*>(&to), size) == 0;
        closesocket(made);
#else
        if (made < 0) return false;
        const bool is = connect(made, reinterpret_cast<sockaddr*>(&to), size) == 0;
        close(made);
#endif
        return is;
    };
    return !hasWay("192.0.2.1", AF_INET) && !hasWay("2001:db8::1", AF_INET6);
}

// `at`: the server it came to, another's after a redirect
Problem problemOf(const HopReply& reply, const Ready& ready, const Address& at) {
    Problem problem{nameOf(reply.fault)};
    const bool isNoWay = reply.fault == Fault::unknownHost || reply.fault == Fault::noConnection ||
                         reply.fault == Fault::proxy;
    const auto ip = ipOf(at.target);
    const bool isNear = ip && whereIs(*ip) != NetworkPlace::internet;
    if (isNoWay && !isNear && isOffline()) problem.code = "offline";
    if (reply.fault == Fault::certificate) problem.certificate = reply.certificate;
    if (reply.fault == Fault::timeout) {
        problem.ms = reply.isConnecting ? std::min(ready.timeoutMs, kConnectMs) : ready.timeoutMs;
        problem.isConnecting = reply.isConnecting;
    }
    if (reply.fault == Fault::replyTooLarge) problem.limit = ready.replyLimit;
    return problem;
}

// What the page says the user put in themselves. What is half typed is left out, and so is an
// address whose server a value gives
std::optional<Allowed> ownOf(const std::vector<json::Member>& call, const PathOf& pathOf) {
    const auto all = json::items(json::get(call, "own"));
    if (!all) return std::nullopt;
    Allowed out;
    out.fromValues = json::get(call, "fromValues") == "true";
    for (const auto one : *all) {
        const auto own = json::members(one);
        const auto uses = own ? json::items(json::get(*own, "secrets")) : std::nullopt;
        const auto files = own ? json::items(json::get(*own, "files")) : std::nullopt;
        std::vector<Piece> address;
        if (!uses || !files || !readPieces(json::get(*own, "address"), address))
            return std::nullopt;
        const Written written = writtenOf(address);
        if (!written.target) continue;
        Approval its{*written.target, {}, {}, {NetworkPlace::network, NetworkPlace::computer}};
        for (const auto text : *uses) {
            const auto use = json::members(text);
            const auto place = use ? json::members(json::get(*use, "place")) : std::nullopt;
            const std::string in = place ? json::getText(*place, "in") : "";
            if (in != kInBody && in != "header") return std::nullopt;
            const std::string name =
                in == kInBody ? in : std::string(kHeader) + json::getText(*place, "name");
            its.secrets.push_back(keyOf({json::getText(*use, "secret"), name},
                                        json::getText(*own, "method"), written.path));
        }
        for (const auto text : *files) {
            const auto id = json::text(text);
            const auto path = id ? pathOf(std::string(secrets::view(*id))) : std::nullopt;
            if (!path) return std::nullopt;
            if (!path->empty()) its.files.push_back(*path);
        }
        out.add({{its}, false});
    }
    return out;
}

// Which bytes of a reply: the body, all of it as it came, or all of a redirect before it
struct Part {
    bool isRaw = false;
    std::optional<uint64_t> redirect;
};
std::optional<Part> partOf(const std::vector<json::Member>& call) {
    const auto given = json::get(call, "part");
    if (given.empty()) return Part{};
    if (given == "\"raw\"") return Part{true, std::nullopt};
    const auto object = json::members(given);
    const auto at = object ? json::number(json::get(*object, "redirect")) : std::nullopt;
    return at ? std::optional(Part{true, at}) : std::nullopt;
}

// All but the stretches, which are in their order
void searchBeside(const SecretSearch& search, std::string_view bytes, const Stretches& stretches,
                  std::vector<std::string>& found, const std::function<bool()>& isOver) {
    size_t at = 0;
    for (const auto& [from, size] : stretches) {
        const size_t start = std::min(from, bytes.size());
        search.in(bytes.substr(at, start - at), found, isOver);
        at = start + std::min(size, bytes.size() - start);
    }
    search.in(bytes.substr(at), found, isOver);
}

// The cookies that a reply sets: the text of a login often says its session too
void addCookies(const HopReply& reply, SecretSearch& search) {
    for (const auto* headers : {&reply.headers, &reply.trailers})
        for (const auto& header : *headers)
            if (isCookie(header)) search.add("", soughtValue(header.value), kShortestCookie);
}

// Each that came is covered by itself. A cookie of the way is sought in those before it too
void cover(Exchange& one, const SecretSearch& search, const std::function<bool()>& isOver) {
    const HopReply& reply = one.reply;
    std::vector<std::string> found;
    search.in(reply.body, found, isOver);
    // Cookies are covered by themselves: a server that sends the same session again with each reply
    // would cover all of them
    searchBeside(search, reply.head, cookiesIn(reply.headers), found, isOver);
    searchBeside(search, reply.chunks, cookiesIn(reply.trailers), found, isOver);
    for (const auto& trailer : reply.trailers) {
        if (isCookie(trailer)) continue;
        search.in(trailer.name, found);
        search.in(trailer.value, found);
    }
    search.in(one.sent.address.text, found);
    one.isCovered = !found.empty();
    found.erase(std::remove(found.begin(), found.end(), ""), found.end());
    one.covered = std::move(found);
}

struct Question {
    std::string owner;
    std::string method;
    std::string address;
    Approval allows;
};

} // namespace

struct RequestService::Work {
    Work(const std::filesystem::path& file, Surroundings with)
        : approvals(file), around(std::move(with)) {}

    Approvals approvals;
    const Surroundings around;

    struct Kept {
        std::shared_ptr<const std::string> body;
        /// What is before it as it came, and in its place when it came in chunks
        std::shared_ptr<const std::string> head, chunks;
        bool isCovered = false;
        /// Also by cookies, which the body alone hasn't
        bool isRawCovered = false;
    };
    std::mutex mutex;
    std::condition_variable isIdle;
    bool hasEnded = false;
    std::map<std::string, std::shared_ptr<Cancel>> running;
    int count = 0; // also those of a page that is gone
    /// Each with the redirects before it, in their order, and the reply itself last
    std::map<std::string, std::vector<Kept>> bodies;
    /// The cookies that came over HTTP, each with its host before it
    std::set<std::string> openCookies;
    std::map<std::string, Question> questions;
    std::vector<std::string> order; // the questions', the oldest first
    uint64_t page = 0;

    /// A question is answered once
    std::optional<Question> take(const std::string& name) {
        const std::lock_guard lock(mutex);
        const auto found = questions.find(name);
        if (found == questions.end()) return std::nullopt;
        std::optional<Question> out = std::move(found->second);
        questions.erase(found);
        order.erase(std::find(order.begin(), order.end(), name));
        return out;
    }

    std::optional<Kept> keptOf(const std::string& id, const Part& part) {
        const std::lock_guard lock(mutex);
        const auto found = bodies.find(id);
        if (found == bodies.end()) return std::nullopt;
        const auto& all = found->second;
        if (!part.redirect) return all.back();
        if (*part.redirect >= all.size() - 1) return std::nullopt;
        return all[static_cast<size_t>(*part.redirect)];
    }

    void cancelAll() {
        for (const auto& [id, cancel] : running) cancel->now();
    }

    std::string send(const std::vector<json::Member>& call);
    std::string sendNow(const std::vector<json::Member>& call, const std::string& id,
                        uint64_t itsPage, Cancel& cancel);
    std::string other(const std::string& op, const std::vector<json::Member>& call);
    std::string body(const std::vector<json::Member>& call);
};

std::string RequestService::Work::sendNow(const std::vector<json::Member>& call,
                                          const std::string& id, uint64_t itsPage, Cancel& cancel) {
    const std::string owner =
        around.owner(json::getText(call, "doc"), json::getText(call, "docPath"));
    if (owner.empty()) return textOf(Problem{"notApproved"});
    Ready ready;
    SecretSearch search;
    const auto value = [&](const std::string& node, const std::string& port, uint64_t most) {
        return around.value(node, port, most, cancel);
    };
    const auto openCookie = [](const std::string& host, const std::string& cookie) {
        return host + " " + cookie;
    };
    const auto cameOpen = [&](const std::string& host, const std::string& cookie) {
        const std::lock_guard lock(mutex);
        return openCookies.count(openCookie(host, cookie)) > 0;
    };
    if (const auto problem = readReady(call, value, around.pathOf, cameOpen, ready, search))
        return textOf(*problem);

    const Allowed kept = approvals.of(owner);
    // That, and what an answer adds for this once
    std::optional<Approval> allowed = kept.at(ready.address.target);
    std::optional<Approval> given;
    bool isAlways = false;
    if (const auto text = json::get(call, "answer"); !text.empty()) {
        const auto answer = json::members(text);
        const std::string allow = answer ? json::getText(*answer, "allow") : "";
        if (allow != "once" && allow != "always") return textOf(Problem{"badRequest"});
        const auto question = take(json::getText(*answer, "question"));
        if (!question || question->owner != owner || question->method != ready.method ||
            question->address != ready.address.text)
            return textOf(Problem{"badAnswer"});
        given = question->allows;
        isAlways = allow == "always";
        if (!allowed) allowed = Approval{given->target, {}, {}, {}};
        allowed->add(*given);
    }

    const auto ask = [&](const Asking& asking, const std::string& ip,
                         std::optional<NetworkPlace> place) {
        Approval allows{ready.address.target, {}, ready.files, {}};
        for (const auto& use : ready.uses)
            allows.secrets.push_back(keyOf(use, ready.method, ready.written.path));
        if (place) allows.nearby.push_back(*place);
        const std::string name = "q" + secrets::toBase64(secrets::randomBytes(18));
        const std::lock_guard lock(mutex);
        if (itsPage != page || hasEnded) return textOf(Problem{"cancelled"});
        if (order.size() == kMostQuestions) {
            questions.erase(order.front());
            order.erase(order.begin());
        }
        order.push_back(name);
        questions.emplace(name,
                          Question{owner, ready.method, ready.address.text, std::move(allows)});
        return questionText(name, ready, asking, ip, place);
    };
    if (const Asking asking = askingFor(ready, allowed, kept.fromValues, ready.place);
        asking.isSome()) {
        // An answer doesn't reach to what came into the request after it
        if (given) return textOf(Problem{"badAnswer"});
        return ask(asking, ready.ip ? textOf(*ready.ip) : "", ready.place);
    }
    // One that can't be kept only asks again
    if (isAlways) approvals.add(owner, {{*given}, false});

    const auto begun = Clock::now();
    const int64_t sentAt = std::chrono::duration_cast<std::chrono::milliseconds>(
                               std::chrono::system_clock::now().time_since_epoch())
                               .count();
    const auto usSince = [&] {
        return std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - begun).count();
    };
    const auto msSince = [&] { return usSince() / 1000; };
    std::optional<Step> lastStep;
    Clock::time_point lastTold{};
    int64_t lastDone = -1;
    const auto tell = [&](Step step, int64_t done, int64_t total) {
        const auto at = Clock::now();
        const bool isWhole = total >= 0 && done == total;
        if (lastStep == step && (done == lastDone || (!isWhole && at - lastTold < kProgressPause)))
            return;
        lastStep = step;
        lastDone = done;
        lastTold = at;
        around.onProgress(progressText(id, step, done, total));
    };

    const SecretBytes nothing;
    Going going = firstOf(ready, around.userAgent);
    Cookies cookies;
    std::vector<std::pair<std::string, std::string>> setCookies;
    Exchange last;
    std::vector<Exchange> redirects;
    uint64_t size = 0; // of all that came
    const char* stop = nullptr;
    bool wasSent = false;
    int64_t tookUs = 0;
    std::vector<NetworkPlace> nearby = allowed ? allowed->nearby : std::vector<NetworkPlace>{};

    for (;;) {
        const Target target = going.address.target;
        const bool isHere = isLocalhost(target.host);
        const bool isSecret = hasSecret(going, ready);
        std::optional<NetworkPlace> found;
        Going sent = cookies.with(going); // and the cookies of the way
        // They have no name of a secret, and are sought like one
        for (const auto& header : sent.headers)
            for (const Stretch& one : header.value.stretches) {
                if (!one.isCookies) continue;
                search.add("", soughtValue(view(header.value.bytes).substr(one.from, one.size)),
                           kShortestCookie);
            }
        Hop hop;
        hop.method = going.method;
        hop.address = going.address;
        for (const auto& header : sent.headers)
            hop.headers.emplace_back(header.name, header.value.bytes);
        if (needsLength(going)) hop.body = going.hasBody ? &ready.body->bytes : &nothing;
        hop.replyLimit = ready.replyLimit - size;
        hop.onProgress = tell;
        hop.mayConnect = [&](const IpBytes& ip) {
            const NetworkPlace place = whereIs(ip);
            // What is meant for this computer stays on it, and so does what isn't encrypted
            const bool isOnlyHere = isHere || (isSecret && target.scheme == "http");
            if (isOnlyHere && place != NetworkPlace::computer) return false;
            if (place == NetworkPlace::internet ||
                std::find(nearby.begin(), nearby.end(), place) != nearby.end())
                return true;
            if (!found) found = place;
            return false;
        };

        tell(Step::connecting, 0, -1);
        const int64_t left = ready.timeoutMs - msSince();
        FoundProxy proxy;
        const int64_t askedAt = usSince();
        if (around.proxyOf)
            proxy = {FoundProxy::Is::found, around.proxyOf(going.address), true};
        else if (left > 0)
            proxy = findProxy(going.address, std::min(left, kConnectMs), cancel);
        hop.proxy = proxy.address;
        const int64_t calledAt = usSince();
        hop.timeoutMs = ready.timeoutMs - calledAt / 1000;

        HopReply next;
        if (proxy.is == FoundProxy::Is::cancelled) {
            next.fault = Fault::cancelled;
        } else if (proxy.is == FoundProxy::Is::timeout || hop.timeoutMs <= 0) {
            next.fault = Fault::timeout;
            next.isConnecting = true;
        } else {
            next = requests::send(hop, cancel);
        }
        if (next.fault == Fault::nearby && !redirects.empty()) {
            // The redirect is the reply
            last = std::move(redirects.back());
            redirects.pop_back();
            stop = "notAllowed";
            break;
        }
        if (next.fault == Fault::nearby && found)
            return ask(askingFor(ready, allowed, kept.fromValues, found), next.ip, found);
        if (next.fault == Fault::nearby) next.fault = Fault::noConnection;
        wasSent = wasSent || next.wasSent;
        if (next.fault != Fault::none) {
            Problem problem = problemOf(next, ready, going.address);
            problem.wasSent = wasSent;
            if (!redirects.empty())
                problem.server = target.scheme + "://" + going.address.authority;
            return textOf(problem);
        }
        last = {std::move(sent), std::move(next), sentAt + askedAt / 1000, 0, false, {}};
        const HopReply& reply = last.reply;
        size += reply.body.size();
        if (proxy.wasAsked) last.reply.times.proxy = calledAt - askedAt;
        // Nothing of what is done with it from here on is in it, nor a redirect that isn't followed
        tookUs = calledAt + reply.times.all;
        last.tookUs = tookUs - askedAt;
        cookies.take(reply, target.host);
        for (const auto& header : reply.headers) {
            if (!isCookie(header)) continue;
            setCookies.emplace_back(header.value, going.address.text);
            const auto cookie = readCookie(header.value, target.host);
            if (target.scheme != "http" || !cookie || cookie->isSecure) continue;
            const std::lock_guard lock(mutex);
            openCookies.insert(openCookie(target.host, cookie->name + "=" + cookie->value));
        }

        if (!ready.isFollowing) break;
        Redirected redirected = redirectOf(
            going, reply, search, [&](const Target& to) { return approvals.of(owner).at(to); });
        if (!redirected.is) break;
        stop = !redirected.stop && redirects.size() == kMostRedirects ? "tooMany" : redirected.stop;
        if (stop) break;
        if (redirected.isElsewhere) nearby = redirected.nearby;
        redirects.push_back(std::move(last));
        going = std::move(redirected.to);
    }

    const auto isOver = [&cancel] { return cancel.isCancelled(); };
    // Not before: a server may give its own session to another one in a redirect's address
    for (const Exchange& redirect : redirects) addCookies(redirect.reply, search);
    addCookies(last.reply, search);
    for (Exchange& redirect : redirects) cover(redirect, search, isOver);
    cover(last, search, isOver);
    last.sentAt = sentAt;
    last.tookUs = tookUs;
    const std::string out = textOf(Replied{last, redirects, ready, stop, setCookies});
    const std::lock_guard lock(mutex);
    // Also when it came during the search, which then hasn't looked at all of it
    if (itsPage != page || hasEnded || isOver()) return textOf(Problem{"cancelled", wasSent});
    std::vector<Kept> all;
    const auto keep = [&all](Exchange& one) {
        HopReply& its = one.reply;
        const bool isRawCovered = one.isCovered || !coveredInRaw(its).empty();
        const auto share = [](std::string& bytes) {
            return std::make_shared<const std::string>(std::move(bytes));
        };
        all.push_back({share(its.body), share(its.head),
                       its.chunks.empty() ? nullptr : share(its.chunks), one.isCovered,
                       isRawCovered});
    };
    for (Exchange& redirect : redirects) keep(redirect);
    keep(last);
    bodies[id] = std::move(all);
    return out;
}

std::string RequestService::Work::send(const std::vector<json::Member>& call) {
    const std::string id = json::getText(call, "id");
    const auto cancel = std::make_shared<Cancel>();
    uint64_t itsPage = 0;
    {
        const std::lock_guard lock(mutex);
        if (id.empty() || hasEnded || !running.emplace(id, cancel).second)
            return textOf(Problem{hasEnded ? "cancelled" : "badRequest"});
        bodies.erase(id);
        itsPage = page;
        ++count;
    }
    std::string out;
    try {
        out = sendNow(call, id, itsPage, *cancel);
    } catch (const std::exception&) { // no memory for it
        out = textOf(Problem{"failed", true});
    }
    const std::lock_guard lock(mutex);
    const auto its = running.find(id);
    if (its != running.end() && its->second == cancel) running.erase(its);
    --count;
    isIdle.notify_all();
    return out;
}

std::string RequestService::Work::body(const std::vector<json::Member>& call) {
    const auto offset = json::number(json::get(call, "offset"));
    const auto length = json::number(json::get(call, "length"));
    if (!offset || !length || *length > kBodyPiece) return refused("badRequest");
    const auto part = partOf(call);
    if (!part) return refused("badRequest");
    const auto kept = keptOf(json::getText(call, "id"), *part);
    if (!kept) return refused("notThere");
    std::string piece;
    uint64_t skipped = *offset;
    const auto take = [&](const std::string& bytes) {
        const auto from = static_cast<size_t>(std::min<uint64_t>(skipped, bytes.size()));
        skipped -= from;
        piece.append(bytes, from, static_cast<size_t>(*length) - piece.size());
    };
    if (part->isRaw) take(*kept->head);
    take(part->isRaw && kept->chunks ? *kept->chunks : *kept->body);
    return "{\"base64\":\"" + secrets::toBase64(piece) + "\"}";
}

std::string RequestService::Work::other(const std::string& op,
                                        const std::vector<json::Member>& call) {
    static const std::string kDone = "{\"ok\":true}";
    const std::string id = json::getText(call, "id");
    if (op == "cancel") {
        const std::lock_guard lock(mutex);
        if (const auto found = running.find(id); found != running.end()) found->second->now();
        return kDone;
    }
    if (op == "body") return body(call);
    if (op == "drop") {
        const std::lock_guard lock(mutex);
        bodies.erase(id);
        return kDone;
    }
    if (op == "file") {
        const auto part = partOf(call);
        if (!part) return refused("badRequest");
        const auto kept = keptOf(id, *part);
        if (!kept) return refused("notThere");
        if (part->isRaw ? kept->isRawCovered : kept->isCovered) return refused("isCovered");
        const std::string given =
            part->isRaw ? around.giveFile(*kept->head, kept->chunks ? *kept->chunks : *kept->body)
                        : around.giveFile(*kept->body, {});
        return given.empty() ? refused("failed") : given;
    }
    if (op != "approvals" && op != "forget" && op != "allow") return refused("badRequest");
    const std::string owner =
        around.owner(json::getText(call, "doc"), json::getText(call, "docPath"));
    if (owner.empty()) return refused("notApproved");
    if (op == "allow") {
        const auto own = ownOf(call, around.pathOf);
        if (!own) return refused("badRequest");
        return approvals.add(owner, *own) ? kDone : refused("failed");
    }
    if (op == "forget" && json::getText(call, "target") == "fromValues")
        return approvals.forgetFromValues(owner) ? kDone : refused("failed");
    if (op == "forget") {
        const auto target = targetOf(json::get(call, "target"));
        if (!target) return refused("badRequest");
        return approvals.forget(owner, *target) ? kDone : refused("failed");
    }
    return approvalsText(approvals.of(owner));
}

RequestService::RequestService(const std::filesystem::path& approvals, Surroundings surroundings)
    : work_(std::make_unique<Work>(approvals, std::move(surroundings))) {}
RequestService::~RequestService() {
    end();
}

std::string RequestService::answer(std::string_view call) {
    const auto object = json::members(call);
    if (!object) return refused("badRequest");
    const std::string op = json::getText(*object, "op");
    if (op == "send") return work_->send(*object);
    try {
        return work_->other(op, *object);
    } catch (const std::exception&) { // no memory for it, a full disk
        return refused("failed");
    }
}

void RequestService::startPage() {
    const std::lock_guard lock(work_->mutex);
    work_->cancelAll();
    work_->running.clear();
    work_->bodies.clear();
    work_->openCookies.clear();
    work_->questions.clear();
    work_->order.clear();
    ++work_->page;
}

void RequestService::end() {
    std::unique_lock lock(work_->mutex);
    work_->hasEnded = true;
    work_->cancelAll();
    work_->isIdle.wait_for(lock, std::chrono::seconds(2), [&] { return work_->count == 0; });
}

void RequestService::copyApprovals(const std::string& from, const std::string& to) {
    work_->approvals.copy(from, to);
}

} // namespace bineye::requests
