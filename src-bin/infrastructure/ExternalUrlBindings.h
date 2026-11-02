#pragma once

#include <webview.h>

#include <string>

namespace ExternalUrlBindings {
    /**
     * The protocol allowlist of `openExternalUrl`: only these three prefixes are ever handed to
     * the OS launcher; everything else (ms-settings:, file:, javascript:, a bare command) is
     * rejected by the binding, never launched (task 68, H1). In the header because a hostless
     * test checks these decisions without opening a browser window.
     */
    inline bool isAllowedProtocol(const std::string& url) {
        return !url.empty() && (url.find("http://") == 0 || url.find("https://") == 0 ||
                                url.find("mailto:") == 0);
    }

    void registerBindings(webview::webview& w);
}
