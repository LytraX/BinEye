#include "ExternalUrlBindings.h"
#include "../utils/BindingGuard.h"
#include <json-c/json.h>
#include <string>
#include <stdexcept>

#ifdef _WIN32
#include <windows.h>
#include <shellapi.h>
#elif __APPLE__
#include <CoreFoundation/CoreFoundation.h>
#include <ApplicationServices/ApplicationServices.h>
#elif __linux__
#include <cstdlib>
#endif

namespace ExternalUrlBindings {

bool openUrlInBrowser(const std::string& url) {
#ifdef _WIN32
    // Windows: Use ShellExecuteA
    INT_PTR result = (INT_PTR)ShellExecuteA(nullptr, "open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    return result > 32; // ShellExecute returns > 32 on success
#elif __APPLE__
    // macOS: Use LSOpenCFURLRef
    CFURLRef cfUrl = CFURLCreateWithBytes(
        nullptr,
        (const UInt8*)url.c_str(),
        url.length(),
        kCFStringEncodingUTF8,
        nullptr
    );

    if (!cfUrl) {
        return false;
    }

    OSStatus status = LSOpenCFURLRef(cfUrl, nullptr);
    CFRelease(cfUrl);
    return status == noErr;
#elif __linux__
    // Linux: Try xdg-open
    std::string command = "xdg-open \"" + url + "\" &";
    return system(command.c_str()) == 0;
#else
    return false;
#endif
}

void registerBindings(webview::webview& w) {
    // Bind: openExternalUrl(url: string) => Promise<null>
    // A throw becomes a rejected promise { error } through the guard (never a crash):
    // HOST.md#bindings. The app catches it in src-app/ui/markdown-links.tsx.
    BindingGuard::bindGuarded(w, "openExternalUrl", [](const std::string& raw) -> std::string {
        // Parse JSON array: ["url"]
        json_object* jarr = json_tokener_parse(raw.c_str());
        if (!jarr || json_object_get_type(jarr) != json_type_array || json_object_array_length(jarr) < 1) {
            if (jarr) json_object_put(jarr);
            throw std::runtime_error("Invalid arguments for openExternalUrl");
        }

        json_object* jurl = json_object_array_get_idx(jarr, 0);
        if (json_object_get_type(jurl) != json_type_string) {
            json_object_put(jarr);
            throw std::runtime_error("URL must be a string");
        }

        std::string url = json_object_get_string(jurl);
        json_object_put(jarr);

        // Basic URL validation
        if (url.empty() ||
            (url.find("http://") != 0 && url.find("https://") != 0 && url.find("mailto:") != 0)) {
            throw std::runtime_error("Invalid URL protocol. Only http://, https://, and mailto: are allowed");
        }

        bool success = openUrlInBrowser(url);

        if (!success) {
            throw std::runtime_error("Failed to open URL in browser");
        }

        // Return empty success response (void promise)
        return "null";
    });
}

} // namespace ExternalUrlBindings
