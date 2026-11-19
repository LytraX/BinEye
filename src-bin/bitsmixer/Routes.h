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

// Show in folder (task 114 fix 1): the system's file manager opens the file's folder with the file
// selected. In each platform's route file, as they're the files built one per platform:
// - Windows: SHOpenFolderAndSelectItems;
// - macOS: NSWorkspace activateFileViewerSelectingURLs:;
// - Linux: org.freedesktop.FileManager1 ShowItems on the session bus, else xdg-open of the folder.
// On the UI thread. The caller has checked the host knows the path (EngineHost, `known`).
bool revealInFileManager(const std::string& utf8Path, std::string& error);

} // namespace BitsMixerRoutes
