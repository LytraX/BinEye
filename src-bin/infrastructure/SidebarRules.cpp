#include "SidebarRules.h"

#include <algorithm>
#include <cctype>

namespace SidebarRules {

// The address's parts that decide: what's before its path (in lower case), the path, the fragment
struct Address {
    std::string origin;
    std::string path;
    std::string fragment;
};

static Address parseAddress(const std::string& url) {
    Address result;
    std::string rest = url;
    if (const auto hash = rest.find('#'); hash != std::string::npos) {
        result.fragment = rest.substr(hash + 1);
        rest.resize(hash);
    }
    if (const auto query = rest.find('?'); query != std::string::npos) {
        rest.resize(query);
    }
    const auto scheme = rest.find("://");
    const auto slash = scheme == std::string::npos ? scheme : rest.find('/', scheme + 3);
    result.origin = rest.substr(0, slash);
    result.path = slash == std::string::npos ? "/" : rest.substr(slash);
    std::transform(result.origin.begin(), result.origin.end(), result.origin.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return result;
}

std::optional<Tool> toolNamed(const std::string& name) {
    if (name == "bitsmixer") return Tool::BitsMixer;
    if (name == "words") return Tool::Words;
    return std::nullopt;
}

static std::optional<Request> requestOf(const std::string& fragment) {
    if (fragment.empty()) return Request{Answer::Open, Tool::BitsMixer};
    if (fragment == "quiet") return Request{Answer::OpenQuietly, Tool::BitsMixer};
    if (fragment == "words") return Request{Answer::Open, Tool::Words};
    if (fragment == "words&quiet") return Request{Answer::OpenQuietly, Tool::Words};
    return std::nullopt;
}

Request answerTo(const std::string& url, const std::string& appUrl,
                 const std::function<bool(Tool)>& isOpen) {
    const Address asked = parseAddress(url);
    if (asked.origin != parseAddress(appUrl).origin || asked.path != PAGE_PATH) {
        return {Answer::Platform};
    }
    const auto request = requestOf(asked.fragment);
    return request && !isOpen(request->tool) ? *request : Request{Answer::Refuse};
}

bool openAtQuit(bool isOpen, std::optional<Time> sidebarAsked, Time mainAsked) {
    if (!sidebarAsked) {
        return isOpen;
    }
    const auto apart = mainAsked > *sidebarAsked ? mainAsked - *sidebarAsked
                                                 : *sidebarAsked - mainAsked;
    return apart <= TOGETHER;
}

} // namespace SidebarRules
