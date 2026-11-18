#pragma once
// BitsMixer: the route of each webview (docs/en/architecture/bitsmixer/HOST.md, "The routes"):
// - Windows, WebView2: the SharedBuffer (E), RouteWebView2.cpp;
// - macOS, WKWebView: the custom scheme (D) on the WKWebViewConfiguration, RouteSchemeMac.mm;
// - Linux, WebKitGTK: the custom scheme (D) on the default web context, RouteSchemeGtk.cpp.
#include "Bindings.h"

#include <cstdint>
#include <string>
#include <webview.h>

namespace BitsMixerRoutes {

// "shared-buffer" or "scheme"
const char* routeName();

// Before the webview exists: registers the custom scheme (macOS, Linux); nothing on Windows
void prepareScheme(const BitsMixerBindings::Options& options);

// WebView2: creates the SharedBuffer once, gives its mapping to the engine host, and posts it to
// the page (the page's "sharedbufferreceived" event). false with a reason elsewhere, or when the
// runtime has no SharedBuffer API (before 1.0.1661).
bool initSharedBuffer(webview::webview& w, uint64_t& size, std::string& error);

} // namespace BitsMixerRoutes
