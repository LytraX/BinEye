#pragma once
// BitsMixer: what the custom scheme's handlers share (WKWebView, WebKitGTK): the request's URL,
// the origin check, and the reply's body. HOST.md, "The custom scheme".
//
//   bineye-bm://engine/w?rid=7&node=aes&port=out&offset=0&length=65536&priority=10&pin=1
//
// The reply's body is framed, so no custom header (and no CORS exposure) is needed:
//   [JSON's length: u32, little-endian][the reply's JSON][the window's bytes]
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

#include <json-c/json.h>

namespace BitsMixerScheme {

inline int hexDigit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

inline std::string percentDecode(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size(); ++i) {
        if (s[i] == '%' && i + 2 < s.size() && hexDigit(s[i + 1]) >= 0 && hexDigit(s[i + 2]) >= 0) {
            out.push_back(static_cast<char>(hexDigit(s[i + 1]) << 4 | hexDigit(s[i + 2])));
            i += 2;
        } else if (s[i] == '+') {
            out.push_back(' ');
        } else {
            out.push_back(s[i]);
        }
    }
    return out;
}

// The request's JSON for EngineHost::requestScheme, from the URL's query; "" if it isn't one
inline std::string requestFromQuery(const std::string& query) {
    json_object* o = json_object_new_object();
    size_t start = 0;
    while (start <= query.size()) {
        size_t amp = query.find('&', start);
        if (amp == std::string::npos) amp = query.size();
        std::string pair = query.substr(start, amp - start);
        size_t eq = pair.find('=');
        if (eq != std::string::npos) {
            std::string k = pair.substr(0, eq), v = percentDecode(pair.substr(eq + 1));
            if (k == "node" || k == "port") {
                json_object_object_add(o, k.c_str(), json_object_new_string(v.c_str()));
            } else if (k == "rid" || k == "offset" || k == "length" || k == "priority" ||
                       k == "item" || k == "pass") {
                char* end = nullptr;
                long long n = std::strtoll(v.c_str(), &end, 10);
                if (end && *end == '\0' && !v.empty()) {
                    json_object_object_add(o, k.c_str(), json_object_new_int64(n));
                }
            } else if (k == "pin" || k == "format") {
                json_object_object_add(o, k == "pin" ? "pin" : "format",
                                       json_object_new_boolean(v == "1"));
            } else if (k == "shown") {
                // A JSON list of node ids; the engine refuses a request with anything else in it
                if (json_object* ids = json_tokener_parse(v.c_str()))
                    json_object_object_add(o, "shown", ids);
            }
        }
        start = amp + 1;
    }
    std::string s = json_object_to_json_string_ext(o, JSON_C_TO_STRING_PLAIN);
    json_object_put(o);
    return s;
}

inline std::vector<uint8_t> frameBody(const std::string& json, const uint8_t* bytes, size_t n) {
    std::vector<uint8_t> body(4 + json.size() + (bytes ? n : 0));
    uint32_t len = static_cast<uint32_t>(json.size());
    body[0] = static_cast<uint8_t>(len);
    body[1] = static_cast<uint8_t>(len >> 8);
    body[2] = static_cast<uint8_t>(len >> 16);
    body[3] = static_cast<uint8_t>(len >> 24);
    std::memcpy(body.data() + 4, json.data(), json.size());
    if (bytes && n) std::memcpy(body.data() + 4 + json.size(), bytes, n);
    return body;
}

// scheme://host[:port] of a URL, lower-case; "" if it has none
inline std::string originOf(const std::string& url) {
    size_t s = url.find("://");
    if (s == std::string::npos) return {};
    size_t end = url.find_first_of("/?#", s + 3);
    std::string o = url.substr(0, end == std::string::npos ? url.size() : end);
    for (auto& c : o) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return o;
}

// The query of bineye-bm://engine/w?..., or false if the URL isn't a window request
inline bool windowQuery(const std::string& url, std::string& query) {
    const std::string prefix = "bineye-bm://engine/w?";
    if (url.compare(0, prefix.size(), prefix) != 0) return false;
    query = url.substr(prefix.size());
    return true;
}

} // namespace BitsMixerScheme
