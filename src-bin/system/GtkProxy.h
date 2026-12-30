#pragma once

// WebKitGTK asks the system for a proxy before each request, those to BinEye's own server too, and
// in a sandbox that may not use the network the portal it asks refuses to answer: the page stays
// empty. The page talks to that server only, so there it's told to use none. The update check has a
// connection of its own (UpdateRequest.h). The other platforms get an empty inline version.

#include <webview.h>

#ifdef __linux__

#include <gtk/gtk.h>
#include <lent.h>
#include <webkit2/webkit2.h>

namespace GtkProxy {

/// Before the page is loaded
inline void turnOffInSandbox(webview::webview& w) {
    if (!bineye::lent::inSandbox()) return;
    const auto view = w.browser_controller();
    if (!view.ok() || !view.value()) return;
    webkit_website_data_manager_set_network_proxy_settings(
        webkit_web_view_get_website_data_manager(WEBKIT_WEB_VIEW(view.value())),
        WEBKIT_NETWORK_PROXY_MODE_NO_PROXY, nullptr);
}

} // namespace GtkProxy

#else

namespace GtkProxy {
inline void turnOffInSandbox(webview::webview&) {}
} // namespace GtkProxy

#endif
