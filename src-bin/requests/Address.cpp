#include "Address.h"

#include <curl/curl.h>

#include <algorithm>
#include <charconv>
#include <memory>

namespace bineye::requests {

namespace {

constexpr size_t kMostAddress = 64 * 1024;
constexpr unsigned kFlags =
    CURLU_PATH_AS_IS | CURLU_DISALLOW_USER | CURLU_NON_SUPPORT_SCHEME | CURLU_NO_GUESS_SCHEME;

using Parts = std::unique_ptr<CURLU, decltype(&curl_url_cleanup)>;

std::string part(CURLU* of, CURLUPart which, unsigned flags = 0) {
    char* text = nullptr;
    if (curl_url_get(of, which, &text, flags) != CURLUE_OK || !text) return {};
    std::string out = text;
    curl_free(text);
    return out;
}

// What no address has unencoded. libcurl would send some of it as it is
bool isPlain(std::string_view text) {
    return !text.empty() && text.size() <= kMostAddress &&
           std::all_of(text.begin(), text.end(), [](char c) {
               return c > ' ' && c < 127 && c != '"' && c != '<' && c != '>';
           });
}

bool isHostName(std::string_view host) {
    return !host.empty() && host.size() <= 255 && std::all_of(host.begin(), host.end(), [](char c) {
        return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '.' || c == '-' || c == '_';
    });
}

AddressFault take(CURLU* parts, std::string_view text, Address& out) {
    if (!isPlain(text)) return AddressFault::address;
    const std::string whole(text);
    if (curl_url_set(parts, CURLUPART_URL, whole.c_str(), kFlags) != CURLUE_OK)
        return AddressFault::address;
    out = {};
    out.target.scheme = part(parts, CURLUPART_SCHEME);
    if (out.target.scheme != "http" && out.target.scheme != "https") return AddressFault::scheme;
    curl_url_set(parts, CURLUPART_FRAGMENT, nullptr, 0);

    std::string host = part(parts, CURLUPART_HOST);
    std::transform(host.begin(), host.end(), host.begin(),
                   [](char c) { return c >= 'A' && c <= 'Z' ? static_cast<char>(c + 32) : c; });
    const bool isV6 = host.size() > 2 && host.front() == '[' && host.back() == ']';
    // A zone names a network card of one computer
    if (!part(parts, CURLUPART_ZONEID).empty() || (!isV6 && !isHostName(host)) ||
        curl_url_set(parts, CURLUPART_HOST, host.c_str(), 0) != CURLUE_OK)
        return AddressFault::address;
    out.target.host = isV6 ? host.substr(1, host.size() - 2) : host;
    const std::string port = part(parts, CURLUPART_PORT, CURLU_DEFAULT_PORT);
    const char* const end = port.data() + port.size();
    std::from_chars(port.data(), end, out.target.port); // an integer (floats.h)
    if (out.target.port <= 0) return AddressFault::address;
    out.text = part(parts, CURLUPART_URL);
    const std::string written = part(parts, CURLUPART_PORT);
    const bool isUsual = out.target.port == (out.target.scheme == "https" ? 443 : 80);
    out.authority = written.empty() || isUsual ? host : host + ":" + written;
    return out.text.empty() ? AddressFault::address : AddressFault::none;
}

bool isLetter(char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}

// Where the path begins in a `Location`, which may have a server before it
size_t pathIn(std::string_view location) {
    size_t at = 0;
    while (at < location.size() &&
           (isLetter(location[at]) ||
            (at > 0 && ((location[at] >= '0' && location[at] <= '9') || location[at] == '+' ||
                        location[at] == '-' || location[at] == '.'))))
        ++at;
    const size_t server = at > 0 && location.substr(at, 3) == "://" ? at + 3
                          : location.substr(0, 2) == "//"           ? 2
                                                                    : 0;
    return server ? std::min(location.find_first_of("/?#", server), location.size()) : 0;
}

// Servers write it as it is meant, and browsers encode what they left out. A `%` stays: most of it
// is encoded already
std::string encoded(std::string_view location) {
    const size_t path = pathIn(location);
    std::string out(location.substr(0, path));
    for (const char c : location.substr(path)) {
        const auto byte = static_cast<unsigned char>(c);
        if (byte < 128 && c != ' ' && c != '"' && c != '<' && c != '>') {
            out += c;
            continue;
        }
        out += '%';
        out += "0123456789ABCDEF"[byte >> 4];
        out += "0123456789ABCDEF"[byte & 15];
    }
    return out;
}

} // namespace

AddressFault readAddress(std::string_view text, Address& out) {
    const Parts parts(curl_url(), curl_url_cleanup);
    return parts ? take(parts.get(), text, out) : AddressFault::address;
}

AddressFault readLocation(const Address& from, std::string_view location, Address& out) {
    const Parts parts(curl_url(), curl_url_cleanup);
    if (!parts || curl_url_set(parts.get(), CURLUPART_URL, from.text.c_str(), kFlags) != CURLUE_OK)
        return AddressFault::address;
    return take(parts.get(), encoded(location), out);
}

std::string inSmall(std::string_view text) {
    std::string out(text);
    for (char& c : out)
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + 32);
    return out;
}

} // namespace bineye::requests
