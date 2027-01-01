#include "Ready.h"

#include "Transfer.h"

#include <algorithm>
#include <set>

namespace bineye::requests {

namespace json = secrets::json;
using secrets::SecretBytes;
using secrets::view;

namespace {

constexpr uint64_t kMostBody = 256ull << 20;
constexpr uint64_t kMostHeaders = 256ull << 10;
constexpr uint64_t kReplyMost = 256ull << 20;
constexpr uint64_t kLeastTimeoutMs = 1000, kMostTimeoutMs = 3'600'000;

bool isToken(std::string_view text) { // RFC 9110, 5.6.2
    return !text.empty() && std::all_of(text.begin(), text.end(), [](char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
               std::string_view("!#$%&'*+-.^_`|~").find(c) != std::string_view::npos;
    });
}

bool isMethod(std::string_view text) {
    return isToken(text) && text.size() <= 32 && inSmall(text) != "connect";
}

bool isValue(std::string_view text) {
    return std::all_of(text.begin(), text.end(), [](char c) {
        const auto byte = static_cast<unsigned char>(c);
        return byte == '\t' || (byte >= 0x20 && byte != 0x7f);
    });
}

// Nothing of a header's value but what is between the spaces at its ends
void trim(Made& made) {
    const auto isSpace = [](char c) { return c == ' ' || c == '\t'; };
    const auto first = std::find_if_not(made.bytes.begin(), made.bytes.end(), isSpace);
    const auto last =
        std::find_if_not(made.bytes.rbegin(), std::make_reverse_iterator(first), isSpace).base();
    const auto from = static_cast<size_t>(first - made.bytes.begin());
    const auto to = static_cast<size_t>(last - made.bytes.begin());
    if (!from && to == made.bytes.size()) return;
    made.bytes = SecretBytes(first, last);
    for (Stretch& one : made.stretches) {
        const size_t begin = std::clamp(one.from, from, to);
        const size_t end = std::clamp(one.from + one.size, from, to);
        one.from = begin - from;
        one.size = end - begin;
    }
}

} // namespace

std::optional<Problem> readReady(const std::vector<json::Member>& call, const ReadValue& value,
                                 const PathOf& pathOf, Ready& out, SecretSearch& search) {
    const auto request = json::members(json::get(call, "request"));
    const auto names = json::members(json::get(call, "secrets"));
    const auto files = json::items(json::get(call, "files"));
    if (!request || !names || !files || json::number(json::get(*request, "version")) != 1)
        return Problem{"badRequest"};

    if (const auto text = json::get(*request, "options"); !text.empty()) {
        const auto options = json::members(text);
        if (!options) return Problem{"badRequest"};
        out.isFollowing = json::get(*options, "isFollowing") == "true";
        const auto timeout = json::get(*options, "timeoutMs");
        const auto limit = json::get(*options, "replyLimit");
        const auto ms = timeout.empty() ? static_cast<uint64_t>(out.timeoutMs)
                                        : json::number(timeout).value_or(0);
        const auto most =
            limit.empty() ? out.replyLimit : json::number(limit).value_or(kReplyMost + 1);
        if (ms < kLeastTimeoutMs || ms > kMostTimeoutMs || most > kReplyMost)
            return Problem{"badRequest"};
        out.timeoutMs = static_cast<int64_t>(ms);
        out.replyLimit = most;
    }

    std::set<std::string> sought;
    // What is made of some pieces, and the names of the secrets in it
    const auto makeOf = [&](std::string_view text, uint64_t most, const std::string& place,
                            Made& made,
                            std::vector<std::string>& secrets) -> std::optional<Problem> {
        std::vector<Piece> pieces;
        if (!readPieces(text, pieces)) return Problem{"badRequest"};
        made = make(pieces, most, value);
        const auto failed = [&](const char* code) {
            Problem problem{code};
            problem.place = place;
            problem.node = made.node;
            return problem;
        };
        switch (made.fault) {
        case Value::Is::there:
            break;
        case Value::Is::none:
            return failed("noValue");
        case Value::Is::tooLarge:
            return failed("tooLargeToSend");
        case Value::Is::cancelled:
            return Problem{"cancelled"};
        }
        for (Stretch& one : made.stretches) {
            for (std::string& node : one.madeWith) {
                const std::string name = json::getText(*names, node);
                if (name.empty()) return Problem{"badRequest"};
                if (std::find(secrets.begin(), secrets.end(), name) == secrets.end())
                    secrets.push_back(name);
                if (sought.insert(node).second) {
                    const Value own = value(node, {}, kMostHeaders);
                    if (own.is == Value::Is::cancelled) return Problem{"cancelled"};
                    if (own.is == Value::Is::there) search.add(name, view(own.bytes));
                }
                node = name;
            }
            for (const auto& name : one.madeWith)
                search.add(name, view(made.bytes).substr(one.from, one.size));
        }
        return std::nullopt;
    };

    out.method = json::getText(*request, "method");
    const auto body = json::get(*request, "body");
    if (!isMethod(out.method) || (out.method == "HEAD" && !body.empty()))
        return Problem{"badMethod"};

    Made address;
    std::vector<std::string> inAddress;
    if (auto problem =
            makeOf(json::get(*request, "address"), kMostHeaders, "address", address, inAddress))
        return problem;
    if (!inAddress.empty()) {
        Problem problem{"secretInAddress"};
        problem.secrets = inAddress;
        return problem;
    }
    switch (readAddress(view(address.bytes), out.address)) {
    case AddressFault::none:
        break;
    case AddressFault::scheme:
        return Problem{"badScheme", false, "address"};
    case AddressFault::address:
        return Problem{"badAddress", false, "address"};
    }

    const auto headers = json::items(json::get(*request, "headers"));
    if (!headers) return Problem{"badRequest"};
    size_t size = 0;
    bool hasHost = false;
    for (const auto text : *headers) {
        const auto object = json::members(text);
        if (!object) return Problem{"badRequest"};
        Header& header = out.headers.emplace_back();
        header.name = json::getText(*object, "name");
        const std::string place = std::string(kHeader) + header.name;
        if (!isToken(header.name)) return Problem{"badHeader", false, place};
        if (isListed("|content-length|transfer-encoding|connection|", header.name))
            return Problem{"ownHeader", false, place};
        if (auto problem = makeOf(json::get(*object, "value"), kMostHeaders, place, header.value,
                                  header.secrets))
            return problem;
        trim(header.value);
        const bool isHost = inSmall(header.name) == "host";
        if (!isValue(view(header.value.bytes)) ||
            (isHost && (hasHost || header.value.bytes.empty())))
            return Problem{"badHeader", false, place};
        hasHost = hasHost || isHost;
        size += header.name.size() + header.value.bytes.size() + 4;
        if (size > kMostHeaders) return Problem{"tooLargeToSend", false, place};
        for (const auto& name : header.secrets) out.uses.push_back({name, place});
    }
    if (!body.empty()) {
        if (auto problem = makeOf(body, kMostBody, kInBody, out.body.emplace(), out.bodySecrets))
            return problem;
        for (const auto& name : out.bodySecrets) out.uses.push_back({name, kInBody});
    }

    out.ip = ipOf(out.address.target);
    if (out.ip) {
        const NetworkPlace place = whereIs(*out.ip);
        if (place != NetworkPlace::internet) out.place = place;
    }
    if (out.address.target.scheme == "http" && !out.uses.empty() &&
        out.place != NetworkPlace::computer) {
        Problem problem{"secretOverHttp"};
        for (const auto& use : out.uses)
            if (std::find(problem.secrets.begin(), problem.secrets.end(), use.secret) ==
                problem.secrets.end())
                problem.secrets.push_back(use.secret);
        return problem;
    }

    for (const auto text : *files) {
        const auto id = json::text(text);
        const auto path = id ? pathOf(std::string(view(*id))) : std::nullopt;
        if (!path) return Problem{"badRequest"};
        // One that was dropped is the document's own
        if (path->empty()) continue;
        if (std::find(out.files.begin(), out.files.end(), *path) == out.files.end())
            out.files.push_back(*path);
    }
    return std::nullopt;
}

bool isListed(std::string_view list, const std::string& name) {
    const std::string one = "|" + inSmall(name) + "|";
    return list.find(one) != std::string_view::npos;
}

SecretUse keyOf(const SecretUse& use) {
    return {use.secret, inSmall(use.place)};
}

std::optional<IpBytes> ipOf(const Target& target) {
    return bytesOf(isLocalhost(target.host) ? std::string_view("127.0.0.1")
                                            : std::string_view(target.host));
}

NetworkPlace whereIs(const IpBytes& ip) {
    return testWorld().placeOf ? testWorld().placeOf(ip) : placeOf(ip);
}

bool Asking::isSome() const {
    return isNewHost || !secrets.empty() || !files.empty() || isNear || isPlain;
}

// What is asked each time leaves nothing to keep
bool Asking::canAlways() const {
    return isNewHost || !files.empty() || isNear ||
           std::any_of(secrets.begin(), secrets.end(),
                       [](const SecretUse& use) { return use.place != kInBody; });
}

Asking askingFor(const Ready& ready, const std::optional<Approval>& kept,
                 const std::optional<Given>& given, std::optional<NetworkPlace> place) {
    Asking out;
    out.isNewHost = !kept && !given;
    for (const auto& use : ready.uses) {
        const SecretUse key = keyOf(use);
        // One in a body is asked about each time, whatever the file says
        const bool isKept = kept && key.place != kInBody && kept->has(key);
        if (!isKept && !(given && given->allows.has(key))) out.secrets.push_back(use);
    }
    for (const auto& file : ready.files)
        if (!(kept && kept->hasFile(file)) && !(given && given->allows.hasFile(file)))
            out.files.push_back(file);
    out.isNear = place && !(kept && kept->has(*place)) && !(given && given->allows.has(*place));
    out.isPlain = ready.address.target.scheme == "http" && ready.place != NetworkPlace::computer &&
                  !(given && given->isPlain);
    return out;
}

} // namespace bineye::requests
