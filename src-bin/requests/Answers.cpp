#include "Answers.h"

#include "../../src-shared/cpp/bineye/record/json_check.h"
#include "../../src-shared/cpp/bineye/secrets/json_text.h"
#include "Going.h"
#include "Ready.h"

#include <openssl/evp.h>

#include <algorithm>
#include <charconv>
#include <filesystem>

namespace bineye::requests {

namespace json = secrets::json;
using secrets::view;

namespace {

// What a document keeps of a body that was sent
constexpr size_t kSentBodyMax = 64 << 10;
// And of what was between the chunks of a reply: some thirty thousand of them
constexpr size_t kAroundChunksMax = 256 << 10;

void putName(std::string& to, const char* name) {
    if (to.back() != '{' && to.back() != '[') to += ",";
    json::putText(to, name);
    to += ":";
}

void put(std::string& to, const char* name, std::string_view text) {
    putName(to, name);
    json::putText(to, text);
}
void put(std::string& to, const char* name, int64_t number) {
    putName(to, name);
    to += std::to_string(number);
}
// Microseconds as milliseconds: 1234 is 1.234
void putMs(std::string& to, const char* name, int64_t us) {
    putName(to, name);
    const std::string behind = std::to_string(us % 1000);
    to += std::to_string(us / 1000) + "." + std::string(3 - behind.size(), '0') + behind;
}
void putTrue(std::string& to, const char* name) {
    putName(to, name);
    to += "true";
}

template <typename All, typename Put>
void putAll(std::string& to, const char* name, const All& all, const Put& putOne) {
    putName(to, name);
    to += "[";
    for (const auto& one : all) {
        if (to.back() != '[') to += ",";
        putOne(one);
    }
    to += "]";
}

void putPlace(std::string& to, const char* name, const std::string& place) {
    putName(to, name);
    if (place.rfind(kHeader, 0) == 0) {
        to += "{\"in\":\"header\"";
        put(to, "name", std::string_view(place).substr(kHeader.size()));
        to += "}";
        return;
    }
    // The body's as an approval has it: "body POST /items"
    const size_t method = place.find(' ');
    to += "{";
    put(to, "in", std::string_view(place).substr(0, method));
    if (method != std::string::npos) {
        const size_t path = place.find(' ', method + 1);
        putName(to, "for");
        to += "{";
        put(to, "method", std::string_view(place).substr(method + 1, path - method - 1));
        put(to, "path",
            path == std::string::npos ? std::string_view()
                                      : std::string_view(place).substr(path + 1));
        to += "}";
    }
    to += "}";
}

void putTarget(std::string& to, const Target& target) {
    putName(to, "target");
    to += "{";
    put(to, "scheme", target.scheme);
    put(to, "host", target.host);
    put(to, "port", target.port);
    to += "}";
}

const char* nameOf(NetworkPlace place) {
    return place == NetworkPlace::computer ? "computer" : "network";
}

const char* nameOf(CertificateFault fault) {
    switch (fault) {
    case CertificateFault::expired:
        return "expired";
    case CertificateFault::notYetValid:
        return "notYetValid";
    case CertificateFault::otherName:
        return "otherName";
    case CertificateFault::untrusted:
        return "untrusted";
    case CertificateFault::revoked:
        return "revoked";
    default:
        return "other";
    }
}

std::string sha256(std::string_view bytes) {
    unsigned char digest[EVP_MAX_MD_SIZE];
    unsigned size = 0;
    EVP_Digest(bytes.data(), bytes.size(), digest, &size, EVP_sha256(), nullptr);
    std::string out;
    for (unsigned k = 0; k < size; ++k)
        for (const int digit : {digest[k] >> 4, digest[k] & 15}) out += "0123456789abcdef"[digit];
    return out;
}

/**
 * What came between the data of the chunks, in its order: the lines with their sizes, the line ends
 * after them, and the trailers. Nothing when it's more than a document keeps
 */
std::optional<std::string> aroundChunks(std::string_view chunks) {
    std::string out;
    while (!chunks.empty()) {
        const size_t line = chunks.find('\n');
        if (line == std::string_view::npos) return std::nullopt;
        uint64_t size = 0; // an integer (floats.h)
        const auto read =
            std::from_chars(chunks.data(), chunks.data() + line, size, 16); // an integer (floats.h)
        if (read.ec != std::errc()) return std::nullopt;
        if (size == 0) {
            out += chunks;
            return out.size() <= kAroundChunksMax ? std::optional(out) : std::nullopt;
        }
        out += chunks.substr(0, line + 1);
        if (out.size() > kAroundChunksMax || size > chunks.size() - line - 1) return std::nullopt;
        chunks.remove_prefix(line + 1 + static_cast<size_t>(size));
        const size_t end = chunks.find('\n');
        if (end == std::string_view::npos) return std::nullopt;
        out += chunks.substr(0, end + 1);
        chunks.remove_prefix(end + 1);
    }
    return std::nullopt;
}

// As UTF-8: `bytes` read byte for byte when they aren't that. Whether they weren't
bool readText(std::string_view bytes, std::string& out) {
    if (record::isUtf8(bytes)) {
        out = bytes;
        return false;
    }
    for (const char c : bytes) {
        const auto byte = static_cast<unsigned char>(c);
        if (byte < 0x80) {
            out += c;
        } else {
            out += static_cast<char>(0xc0 | (byte >> 6));
            out += static_cast<char>(0x80 | (byte & 0x3f));
        }
    }
    return true;
}

// Linked files by their names: where they are is nobody's business in a question
void putNames(std::string& to, const char* name, const std::vector<std::string>& paths) {
    putAll(to, name, paths, [&](const std::string& path) {
        json::putText(to, std::filesystem::u8path(path).filename().u8string());
    });
}

void putUses(std::string& to, const std::vector<SecretUse>& uses) {
    putAll(to, "secrets", uses, [&](const SecretUse& use) {
        to += "{";
        put(to, "secret", use.secret);
        putPlace(to, "place", use.place);
        to += "}";
    });
}

void putParts(std::string& to, const char* name, const Made& made) {
    putAll(to, name, made.stretches, [&](const Stretch& one) {
        if (one.isCookies) {
            to += "{\"cookies\":true}";
            return;
        }
        if (!one.madeWith.empty()) {
            to += "{";
            putAll(to, "secrets", one.madeWith,
                   [&](const std::string& secret) { json::putText(to, secret); });
            to += "}";
            return;
        }
        const auto bytes = view(made.bytes).substr(one.from, one.size);
        to += "{";
        if (record::isUtf8(bytes))
            put(to, "text", bytes);
        else
            put(to, "bytes", secrets::toBase64(bytes));
        to += "}";
    });
}

// The same for each request that has it
std::string sentBody(const Ready& ready) {
    std::string out = "{";
    if (ready.bodySecrets.empty()) {
        put(out, "size", static_cast<int64_t>(ready.body->bytes.size()));
        put(out, "sha256", sha256(view(ready.body->bytes)));
    }
    size_t open = 0;
    for (const auto& one : ready.body->stretches)
        if (one.madeWith.empty()) open += one.size;
    if (open <= kSentBodyMax) putParts(out, "parts", *ready.body);
    return out + "}";
}

void putSent(std::string& to, const Going& going, const Ready& ready, const std::string& body) {
    putName(to, "request");
    to += "{\"version\":1";
    put(to, "method", going.method);
    put(to, "address", going.address.text);
    std::vector<Header> headers = going.headers;
    const bool hasSecret = going.hasBody && !ready.bodySecrets.empty();
    if (needsLength(going)) {
        const size_t size = going.hasBody ? ready.body->bytes.size() : 0;
        Header length{"Content-Length", madeOf(std::to_string(size)), {}};
        // A length tells something of a secret
        if (hasSecret) length.value.stretches.front().madeWith = ready.bodySecrets;
        headers.push_back(std::move(length));
    }
    putAll(to, "headers", headers, [&](const Header& header) {
        to += "{";
        put(to, "name", header.name);
        putParts(to, "value", header.value);
        to += "}";
    });
    if (going.hasBody) {
        putName(to, "body");
        to += body;
    }
    to += "}";
}

void putHeaders(std::string& to, const char* name, const std::vector<RawHeader>& headers) {
    putAll(to, name, headers, [&](const RawHeader& header) {
        std::string itsName, value;
        readText(header.name, itsName);
        const bool isLatin1 = readText(header.value, value);
        to += "{";
        put(to, "name", itsName);
        put(to, "value", value);
        if (isLatin1) putTrue(to, "isLatin1");
        if (isCookie(header)) putTrue(to, "isCovered");
        to += "}";
    });
}

void putRaw(std::string& to, const HopReply& reply) {
    const size_t rest = reply.chunks.empty() ? reply.body.size() : reply.chunks.size();
    const Stretches covered = coveredInRaw(reply);
    putName(to, "raw");
    to += "{";
    put(to, "size", static_cast<int64_t>(reply.head.size() + rest));
    put(to, "head", static_cast<int64_t>(reply.head.size()));
    if (!covered.empty())
        putAll(to, "covered", covered, [&](const auto& one) {
            to += "[" + std::to_string(one.first) + "," + std::to_string(one.second) + "]";
        });
    if (covered.empty() && !reply.chunks.empty())
        if (const auto around = aroundChunks(reply.chunks))
            put(to, "aroundChunks", secrets::toBase64(*around));
    if (reply.isJoined) putTrue(to, "isJoined");
    to += "}";
}

void putTimes(std::string& to, const Times& times) {
    putName(to, "times");
    to += "{";
    if (times.proxy) putMs(to, "proxy", *times.proxy);
    if (times.name) putMs(to, "name", *times.name);
    putMs(to, "connect", times.connect);
    if (times.tls) putMs(to, "tls", *times.tls);
    putMs(to, "send", times.send);
    putMs(to, "wait", times.wait);
    putMs(to, "receive", times.receive);
    to += "}";
}

void putExchange(std::string& to, const Exchange& one, const Ready& ready,
                 const std::string& body) {
    const HopReply& reply = one.reply;
    put(to, "http", reply.http);
    put(to, "status", reply.status);
    std::string reason;
    readText(reply.reason, reason);
    put(to, "reason", reason);
    putHeaders(to, "headers", reply.headers);
    if (!reply.trailers.empty()) putHeaders(to, "trailers", reply.trailers);
    put(to, "size", static_cast<int64_t>(reply.body.size()));
    putRaw(to, reply);
    put(to, "sentAt", one.sentAt);
    put(to, "tookMs", (one.tookUs + 500) / 1000);
    putTimes(to, reply.times);
    put(to, "address", one.sent.address.text);
    if (!reply.ip.empty()) put(to, "ip", reply.ip);
    if (reply.isProxied) putTrue(to, "isProxied");
    if (!reply.certificates.empty())
        putAll(to, "certificates", reply.certificates,
               [&](const std::string& its) { json::putText(to, secrets::toBase64(its)); });
    putSent(to, one.sent, ready, body);
    if (one.isCovered)
        putAll(to, "covered", one.covered,
               [&](const std::string& name) { json::putText(to, name); });
}

} // namespace

std::string refused(const char* why) {
    return std::string("{\"refused\":\"") + why + "\"}";
}

std::optional<Target> targetOf(std::string_view text) {
    const auto object = json::members(text);
    const auto port = object ? json::number(json::get(*object, "port")) : std::nullopt;
    if (!port || *port > 65535) return std::nullopt;
    return Target{json::getText(*object, "scheme"), json::getText(*object, "host"),
                  static_cast<int>(*port)};
}

Stretches coveredInRaw(const HopReply& reply) {
    Stretches covered = cookiesIn(reply.headers);
    // Without the chunks the trailers aren't in it
    if (!reply.chunks.empty())
        for (const auto& [from, size] : cookiesIn(reply.trailers))
            covered.emplace_back(reply.head.size() + from, std::min(size, reply.chunks.size()));
    return covered;
}

std::string textOf(const Problem& problem) {
    std::string out = "{\"error\":{";
    put(out, "code", problem.code);
    putName(out, "wasSent");
    out += problem.wasSent ? "true" : "false";
    if (!problem.place.empty()) putPlace(out, "place", problem.place);
    if (!problem.node.empty()) put(out, "node", problem.node);
    if (!problem.server.empty()) put(out, "server", problem.server);
    if (!problem.secrets.empty())
        putAll(out, "secrets", problem.secrets,
               [&](const std::string& name) { json::putText(out, name); });
    if (problem.certificate) {
        put(out, "fault", nameOf(problem.certificate->fault));
        if (problem.certificate->at) put(out, "faultAt", *problem.certificate->at);
    }
    if (problem.ms) put(out, "ms", *problem.ms);
    if (problem.isConnecting) putTrue(out, "isConnecting");
    if (problem.limit) put(out, "limit", static_cast<int64_t>(*problem.limit));
    return out + "}}";
}

std::string questionText(const std::string& id, const Ready& ready, const Asking& asking,
                         const std::string& ip, std::optional<NetworkPlace> place) {
    std::string out = "{\"ask\":{";
    put(out, "id", id);
    putTarget(out, ready.address.target);
    put(out, "method", ready.method);
    put(out, "address", ready.address.text);
    if (ready.body) put(out, "size", static_cast<int64_t>(ready.body->bytes.size()));
    putUses(out, ready.uses);
    putNames(out, "files", ready.files);
    putName(out, "asks");
    out += "{";
    if (asking.isNewHost) putTrue(out, "isNewHost");
    if (!asking.secrets.empty()) putUses(out, asking.secrets);
    if (!asking.files.empty()) putNames(out, "files", asking.files);
    if (asking.isNear) {
        putName(out, "near");
        out += "{";
        put(out, "ip", ip);
        put(out, "place", nameOf(*place));
        out += "}";
    }
    return out + "}}}";
}

std::string progressText(const std::string& id, Step step, int64_t done, int64_t total) {
    std::string out = "{";
    put(out, "id", id);
    put(out, "state",
        step == Step::connecting ? "connecting"
        : step == Step::sending  ? "sending"
        : step == Step::waiting  ? "waiting"
                                 : "receiving");
    put(out, "done", done);
    if (total >= 0) put(out, "total", total);
    return out + "}";
}

std::string textOf(const Replied& replied) {
    const std::string body = replied.ready.body ? sentBody(replied.ready) : "";
    std::string out = "{\"reply\":{\"version\":1";
    putExchange(out, replied.last, replied.ready, body);
    if (!replied.redirects.empty())
        putAll(out, "redirects", replied.redirects, [&](const Exchange& one) {
            out += "{";
            putExchange(out, one, replied.ready, body);
            out += "}";
        });
    if (!replied.cookies.empty())
        putAll(out, "cookies", replied.cookies, [&](const auto& one) {
            std::string value;
            const bool isLatin1 = readText(one.first, value);
            out += "{";
            put(out, "value", value);
            if (isLatin1) putTrue(out, "isLatin1");
            put(out, "address", one.second);
            out += "}";
        });
    if (replied.stop) put(out, "stoppedAt", replied.stop);
    return out + "}}";
}

std::string approvalsText(const Allowed& allowed) {
    std::string out = "{";
    putAll(out, "approvals", allowed.servers, [&](const Approval& one) {
        out += "{";
        putTarget(out, one.target);
        putUses(out, one.secrets);
        putAll(out, "files", one.files, [&](const std::string& path) { json::putText(out, path); });
        putAll(out, "near", one.nearby,
               [&](NetworkPlace place) { json::putText(out, nameOf(place)); });
        out += "}";
    });
    if (allowed.fromValues) putTrue(out, "fromValues");
    return out + "}";
}

} // namespace bineye::requests
