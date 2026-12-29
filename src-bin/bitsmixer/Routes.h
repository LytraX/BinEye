#pragma once
// BitsMixer: the route of each webview (docs/en/architecture/bitsmixer/HOST.md, "The routes"):
// - Windows, WebView2: the SharedBuffer (E), RouteWebView2.cpp;
// - macOS, WKWebView: the custom scheme (D) on the WKWebViewConfiguration, RouteSchemeMac.mm;
// - Linux, WebKitGTK: the custom scheme (D) on the default web context, RouteSchemeGtk.cpp.
#include "Bindings.h"

#include <cstdint>
#include <functional>
#include <string>
#include <vector>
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

// Show in folder: the system's file manager opens the file's folder with the file
// selected. In each platform's route file, as they're the files built one per platform:
// - Windows: SHOpenFolderAndSelectItems;
// - macOS: NSWorkspace activateFileViewerSelectingURLs:;
// - Linux: org.freedesktop.FileManager1 ShowItems on the session bus, else xdg-open of the folder.
// With `folder` the path is a folder, opened itself. On Windows never by its path: ShellExecute
// given C:\a\out runs C:\a\out.exe when there is one. On the UI thread. The caller has checked the
// host knows the path (EngineHost, `known`).
bool revealInFileManager(const std::string& utf8Path, bool folder, std::string& error);

#if defined(_WIN32)
// WebView2 tells the paths of the page's `File`s that come with a message
// (`postMessageWithAdditionalObjects`): `posted` gets them on the UI thread, "" for one of no file.
void listenForFiles(webview::webview& w,
                    std::function<void(std::vector<std::string> utf8Paths)> posted);
#endif

#if defined(__linux__) || defined(__APPLE__)
// WebKitGTK gives a page neither the files dragged over it nor the clipboard's
// (webkit.org/b/271957), WKWebView only their bytes: the paths of those of the drag over a window
// of the app (Linux), of the drop just made (once), or of those copied in a file manager. On the UI
// thread, `done` too, for the clipboard after the call.
enum class Given { drag, drop, clipboard };
void givenFiles(Given from, std::function<void(const std::vector<std::string>& utf8Paths)> done);
#endif

} // namespace BitsMixerRoutes
