#pragma once
// BitsMixer: the page's side of the desktop host (docs/en/architecture/bitsmixer/HOST.md,
// "The routes"). The bindings carry the commands and the small replies; the bytes go by the route
// of the webview:
// - WebView2: the SharedBuffer (E). The page reads each window from the buffer the host posted,
//   at the slot it named; the bind's reply says how many bytes are there.
// - WKWebView and WebKitGTK: the custom scheme bineye-bm: (D), one window per request, at most the
//   slot size (1 MiB).
//
// Bindings (all async, JSON in and out):
//   __bmInfo()            the route, the scheme, the slot size, the engine's state
//   __bmCommand(cmd)      load, edit, status, stats, closeFile
//   __bmRead(req)         E only: { rid, node, port, offset, length, priority, pin, dst, cap }
//   __bmCancel(rid)       the page's request id
//   __bmOpenFile(path)    a file the user picked (the open dialog), opened for the engine
//   __bmDocFile(req)      documents' files (task 112): an approved path read and written by the
//                         engine's container, the working copies in the app data folder
//   __bmSharedInit()      E only: posts the SharedBuffer to the page
//   __bmTest(op)          the self-test only (BinEye --bm-selftest)
// Events come as window.__bineyeBm.onEvent({ event: "engine" | "status", ... }).
#include <functional>
#include <string>
#include <webview.h>

namespace BitsMixerBindings {

constexpr const char* kScheme = "bineye-bm";

struct Options {
    // The page origins allowed to use the scheme: the app's (the embedded server, or Vite's in a
    // debug build)
    std::string appOrigin;
    std::string serverOrigin;
    bool selfTest = false;
};

// Before the webview exists: the custom scheme (WebKitGTK, WKWebView through the webview fork's
// configure hook). Does nothing on Windows.
void prepareScheme(const Options& options);

// After the webview exists: the bindings and the events
void registerBindings(webview::webview& w, const Options& options);

// Before the webview goes: no event reaches it any more (its destructor runs what is still queued,
// after its browser is gone), and the engine host stops telling it anything
void detach();

// The self-test's own bindings land here: set by the self-test driver
using TestHandler =
    std::function<void(const std::string& op, const std::string& args,
                       std::function<void(int status, const std::string& json)> resolve)>;
void setTestHandler(TestHandler handler);

// A path the open dialog returned, from the dialog's JSON result ({ success, path })
void approvePickedFile(const std::string& dialogResultJson);
// A path the save dialog returned (a document may be written there)
void approveSaveTarget(const std::string& dialogResultJson);
// A file the user handed over another way (the command line, a double-click, the Finder)
void approveHandedFile(const std::string& path);

} // namespace BitsMixerBindings
