#include "Ready.h"

#include "Cookies.h"
#include "Transfer.h"

#include <algorithm>
#include <cstring>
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
                                 const PathOf& pathOf, const CameOpen& cameOpen, Ready& out,
                                 SecretSearch& search) {
    const auto request = json::members(json::get(call, "request"));
    const auto names = json::members(json::get(call, "secrets"));
    const auto files = json::items(json::get(call, "files"));
    const auto cookies = json::get(call, "cookies");
    const auto cookieNodes = json::items(cookies.empty() ? "[]" : cookies);
    if (!request || !names || !files || !cookieNodes ||
        json::number(json::get(*request, "version")) != 1)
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

    std::set<std::string> ofCookies, sought, ofSecrets;
    for (const auto text : *cookieNodes)
        if (const auto node = json::text(text)) ofCookies.emplace(view(*node));
    for (const auto& one : *names)
        if (!ofCookies.count(one.name)) ofSecrets.insert(json::getText(*names, one.name));
    const auto areCookies = [&](const std::vector<std::string>& nodes) {
        return std::all_of(nodes.begin(), nodes.end(),
                           [&](const std::string& node) { return ofCookies.count(node) > 0; });
    };
    // Each of them by itself: the whole text would be found wherever one that is no secret is
    const auto seekCookies = [&](const std::string& name, std::string_view text) {
        for (const CookiePart& part : cookieParts(text)) {
            std::string_view its = part.text.substr(part.text.find('=') + 1);
            while (!its.empty() && std::strchr(" \t\"", its.front())) its.remove_prefix(1);
            while (!its.empty() && its.back() == '"') its.remove_suffix(1);
            search.add(name, its, kShortestCookie);
        }
    };
    std::vector<SecretBytes> cookieTexts;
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
            const auto bytes = view(made.bytes).substr(one.from, one.size);
            const bool isOfCookies = areCookies(one.madeWith);
            for (std::string& node : one.madeWith) {
                const std::string name = json::getText(*names, node);
                if (name.empty()) return Problem{"badRequest"};
                if (std::find(secrets.begin(), secrets.end(), name) == secrets.end())
                    secrets.push_back(name);
                if (sought.insert(node).second) {
                    const Value own = value(node, {}, kMostHeaders);
                    if (own.is == Value::Is::cancelled) return Problem{"cancelled"};
                    if (own.is == Value::Is::there && ofCookies.count(node)) {
                        seekCookies(name, view(own.bytes));
                        cookieTexts.push_back(own.bytes);
                    } else if (own.is == Value::Is::there) {
                        search.add(name, view(own.bytes));
                    }
                }
                node = name;
            }
            const bool isCookies =
                std::any_of(cookieTexts.begin(), cookieTexts.end(),
                            [&](const SecretBytes& text) { return view(text) == bytes; });
            for (const auto& name : one.madeWith)
                if (!isCookies)
                    search.add(name, bytes, isOfCookies ? kShortestCookie : kShortestSought);
        }
        return std::nullopt;
    };

    out.method = json::getText(*request, "method");
    const auto body = json::get(*request, "body");
    if (!isMethod(out.method) || (out.method == "HEAD" && !body.empty()))
        return Problem{"badMethod"};

    Made address;
    std::vector<std::string> inAddress;
    std::vector<Piece> written;
    if (!readPieces(json::get(*request, "address"), written)) return Problem{"badRequest"};
    out.written = writtenOf(written);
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

    // Each cookie that isn't plain text, by what the host itself saw come. One that was made a
    // Secret is a secret like any other
    const auto isOpen = [&](const Header& header) {
        const auto parts = cookieParts(view(header.value.bytes));
        return std::all_of(parts.begin(), parts.end(), [&](const CookiePart& part) {
            const bool isIt = cameOpen(out.address.target.host, std::string(part.text));
            const auto& all = header.value.stretches;
            return std::all_of(all.begin(), all.end(), [&](const Stretch& one) {
                const bool isIn =
                    one.from < part.at + part.text.size() && part.at < one.from + one.size;
                return !isIn || std::all_of(one.madeWith.begin(), one.madeWith.end(),
                                            [&](const std::string& name) {
                                                return isIt && !ofSecrets.count(name);
                                            });
            });
        });
    };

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
        header.isPlainAlready = inSmall(header.name) == "cookie" && isOpen(header);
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
    if (out.address.target.scheme == "http" && out.place != NetworkPlace::computer) {
        Problem problem{"secretOverHttp"};
        const auto refuse = [&](const std::vector<std::string>& names) {
            for (const auto& name : names)
                if (std::find(problem.secrets.begin(), problem.secrets.end(), name) ==
                    problem.secrets.end())
                    problem.secrets.push_back(name);
        };
        for (const auto& header : out.headers)
            if (!header.isPlainAlready) refuse(header.secrets);
        refuse(out.bodySecrets);
        if (!problem.secrets.empty()) return problem;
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

SecretUse keyOf(const SecretUse& use, const std::string& method, const std::string& path) {
    if (use.place == kInBody) return {use.secret, std::string(kInBody) + " " + method + " " + path};
    return {use.secret, inSmall(use.place)};
}

Written writtenOf(const std::vector<Piece>& address) {
    std::string before, whole;
    bool hasValue = false;
    for (const Piece& piece : address) {
        const bool isText = piece.is == Piece::Is::bytes;
        hasValue = hasValue || !isText;
        whole += isText ? view(piece.bytes) : std::string_view("{{}}");
        if (!hasValue) before += view(piece.bytes);
    }
    Written out;
    Address one, two;
    // One more letter makes it another server as long as its name isn't over
    if (readAddress(before + (hasValue ? "x" : ""), one) == AddressFault::none &&
        readAddress(before + (hasValue ? "xx" : ""), two) == AddressFault::none &&
        one.target == two.target)
        out.target = one.target;
    whole.erase(std::min(whole.find_first_of("?#"), whole.size()));
    const size_t host = whole.find("://");
    const size_t path = host == std::string::npos ? 0 : whole.find('/', host + 3);
    out.path = path == std::string::npos ? "" : whole.substr(path);
    if (out.path.empty()) out.path = "/";
    return out;
}

std::optional<IpBytes> ipOf(const Target& target) {
    return bytesOf(isLocalhost(target.host) ? std::string_view("127.0.0.1")
                                            : std::string_view(target.host));
}

NetworkPlace whereIs(const IpBytes& ip) {
    return testWorld().placeOf ? testWorld().placeOf(ip) : placeOf(ip);
}

bool Asking::isSome() const {
    return isNewHost || !secrets.empty() || !files.empty() || isNear;
}

Asking askingFor(const Ready& ready, const std::optional<Approval>& allowed, bool fromValues,
                 std::optional<NetworkPlace> place) {
    Asking out;
    const Approval has = allowed.value_or(Approval{});
    for (const auto& use : ready.uses)
        if (!has.has(keyOf(use, ready.method, ready.written.path))) out.secrets.push_back(use);
    for (const auto& file : ready.files)
        if (!has.hasFile(file)) out.files.push_back(file);
    out.isNear = place && !has.has(*place);
    out.isNewHost = !allowed && (ready.written.target || !fromValues || out.isSome());
    return out;
}

} // namespace bineye::requests
