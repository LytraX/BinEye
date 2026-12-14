#include "UpdateRequest.h"

#include <cstdlib>
#include <utility>

#include <json-c/json.h>

namespace UpdateRequest {

std::string Address::url() const {
    const bool usual = port == (secure ? 443 : 80);
    return (secure ? "https://" : "http://") + host +
           (usual ? std::string() : ":" + std::to_string(port)) + path;
}

Address address() {
#ifdef BINEYE_DEBUG
    // For trying the check against a server of one's own
    if (const char* other = std::getenv("BINEYE_UPDATE_URL")) {
        Address parsed;
        if (parseAddress(other, parsed)) return parsed;
    }
#endif
    return {true, "bineye.lytrax.io", 443, "/downloads/latest.json"};
}

bool parseAddress(const std::string& url, Address& address) {
    Address result;
    std::size_t at = 0;
    if (url.rfind("https://", 0) == 0) {
        at = 8;
    } else if (url.rfind("http://", 0) == 0) {
        at = 7;
        result.secure = false;
        result.port = 80;
    } else {
        return false;
    }
    const std::size_t slash = url.find('/', at);
    std::string host = url.substr(at, slash == std::string::npos ? slash : slash - at);
    result.path = slash == std::string::npos ? "/" : url.substr(slash);
    const std::size_t colon = host.rfind(':');
    if (colon != std::string::npos) {
        result.port = std::atoi(host.c_str() + colon + 1);
        host.resize(colon);
    }
    if (host.empty() || result.port < 1 || result.port > 65535) return false;
    result.host = host;
    address = result;
    return true;
}

void Cancellation::cancel() {
    std::lock_guard<std::mutex> lock(mutex_);
    cancelled_ = true;
    if (wake_) wake_();
}

bool Cancellation::cancelled() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return cancelled_;
}

void Cancellation::onCancel(std::function<void()> wake) {
    std::lock_guard<std::mutex> lock(mutex_);
    wake_ = std::move(wake);
    if (cancelled_ && wake_) wake_();
}

namespace {

/// `x.y.z`: three whole numbers without leading zeros, each at most 65535 (a part of a Windows
/// file's version)
bool isVersion(const std::string& text) {
    std::size_t at = 0;
    for (int part = 1;; ++part) {
        const std::size_t start = at;
        int value = 0;
        while (at < text.size() && text[at] >= '0' && text[at] <= '9' && at - start < 6) {
            value = value * 10 + (text[at++] - '0');
        }
        const std::size_t digits = at - start;
        if (digits == 0 || value > 65535 || (digits > 1 && text[start] == '0')) return false;
        if (part == 3) return at == text.size();
        if (at == text.size() || text[at++] != '.') return false;
    }
}

} // namespace

std::string versionIn(const std::string& body) {
    const std::size_t last = body.find_last_not_of(" \t\r\n");
    if (last == std::string::npos) return {};
    json_tokener* tokener = json_tokener_new();
    if (!tokener) return {};
    json_tokener_set_flags(tokener, JSON_TOKENER_STRICT);
    const int length = static_cast<int>(last + 1);
    json_object* root = json_tokener_parse_ex(tokener, body.c_str(), length);
    const bool whole = json_tokener_get_error(tokener) == json_tokener_success &&
                       json_tokener_get_parse_end(tokener) == static_cast<std::size_t>(length);
    std::string version;
    json_object* value = nullptr;
    if (whole && json_object_is_type(root, json_type_object) &&
        json_object_object_get_ex(root, "version", &value) &&
        json_object_is_type(value, json_type_string)) {
        version.assign(json_object_get_string(value),
                       static_cast<std::size_t>(json_object_get_string_len(value)));
    }
    json_object_put(root);
    json_tokener_free(tokener);
    return isVersion(version) ? version : std::string();
}

std::string resultJson(const Answer& answer) {
    std::string version;
    const char* error = nullptr;
    int status = 0;
    switch (answer.end) {
    case Answer::End::Answered:
        if (answer.status != 200) {
            error = UPDATE_ERROR_HTTP;
            status = answer.status;
            break;
        }
        version = versionIn(answer.body);
        if (version.empty()) error = UPDATE_ERROR_INVALID;
        break;
    case Answer::End::TooLong:
        error = UPDATE_ERROR_INVALID;
        break;
    case Answer::End::Failed:
        // The server may have a request that went out: that isn't "nothing was reached"
        error = answer.sent ? UPDATE_ERROR_INVALID : UPDATE_ERROR_OFFLINE;
        break;
    case Answer::End::TimedOut:
    case Answer::End::Cancelled:
        error = answer.sent ? UPDATE_ERROR_TIMEOUT : UPDATE_ERROR_OFFLINE;
        break;
    }
    json_object* result = json_object_new_object();
    json_object_object_add(result, "success", json_object_new_boolean(error == nullptr));
    if (error) {
        json_object_object_add(result, "error", json_object_new_string(error));
        if (status) json_object_object_add(result, "status", json_object_new_int(status));
    } else {
        json_object_object_add(result, "version", json_object_new_string(version.c_str()));
    }
    std::string text = json_object_to_json_string_ext(result, JSON_C_TO_STRING_PLAIN);
    json_object_put(result);
    return text;
}

} // namespace UpdateRequest
