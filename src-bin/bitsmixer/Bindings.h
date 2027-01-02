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
//   __bmInfo()            the route, the scheme, the slot size, the engine's state, and the
//                         bindings' version (kBindingsVersion)
//   __bmCommand(cmd)      load, edit, status, stats, closeFile, valueWrite
//   __bmRead(req)         E only: { rid, node, port, offset, length, priority, pin, dst, cap }
//   __bmCancel(rid)       the page's request id
//   __bmOpenFile(path)    a file the user picked (the open dialog), opened for the engine
//   __bmDocFile(req)      documents' files: an approved path read and written by the
//                         engine's container, the working copies in the app data folder
//   __bmReveal(req)       Show in folder: { path, doc?, docPath? }; the file
//                         manager opens with the file selected, for a path the host knows (a
//                         file picked, handed over or saved to this session, an approved link)
//   __bmGivenFiles(from)  dropped or pasted files by their paths: { files: [{ path, name,
//                         folder, size, temporary }] }. Linux: those of the "drag" over a window
//                         (path and name alone), of the "drop" just made or on the "clipboard",
//                         which WebKitGTK keeps from the page. macOS: those of the "drop" or on the
//                         "clipboard", which the page has the bytes of. Windows: those the page
//                         posted with chrome.webview.postMessageWithAdditionalObjects just before
//   bmDeviceSecrets(req)  the secrets on this device (src-bin/secrets/DeviceSecrets.h)
//   bmRequests(call)      the HTTP requests a user sends (src-bin/requests/RequestService.h); how
//                         far one is comes as window.onBmRequestProgress({ ... })
//   __bmSharedInit()      E only: posts the SharedBuffer to the page
//   __bmTest(op)          the self-test only (BinEye --bm-selftest)
// Events come as window.__bineyeBm.onEvent({ event: "engine" | "status", ... }).
#include <functional>
#include <string>
#include <webview.h>

namespace BitsMixerBindings {

constexpr const char* kScheme = "bineye-bm";

// The bindings' version, which __bmInfo gives the page (`bindings`; HOST.md, "The page and the
// host"). The page checks it before it uses them: a host without it, or of another version, is
// one it doesn't match, and BitsMixer says so in words (a debug build loading a newer or older
// dev server's page). Raised whenever a binding, its arguments or its replies change, with the
// page's BM_HOST_BINDINGS (src-shared/typescript/tools/bitsmixer/client/desktop.ts). Each version:
// - 1: the bindings above, __bmDocFile's first set of ops. A host without the field is older.
// - 2: __bmReveal, and __bmDocFile's `known`.
// - 3: no binding changed, but the engine the host runs takes a patched input
//   ({ entry | file, patch }) and docSave's `add` from it; a page that sends one needs it, and an
//   older app refuses it, so the page's check tells that app to rebuild.
// - 4: __bmDocFile's working-copy ops take the document's file (`docPath`) and name a
//   working copy by it, and `workMove` is new. A host before it keys them by the id alone: its
//   `work` would hand a copy of a file its original's working copy, which the page now opens.
// - 5: __bmDocFile's `library`, the chain library (Library.h).
// - 6: __bmHistoryMenu, the macOS Edit menu state.
// - 7: __bmCommand takes `valueWrite`, which __bmCancel cancels by its `rid`.
// - 8: `docCompact` takes a `step`, and `docCompactMore` goes on.
// - 9: __bmDocFile's `take`: the bytes of a dropped or a pasted file, which has no path for the
//   page; and __bmGivenFiles.
// - 10: __bmDocFile's `resolve` with `read`, and `head` with `whole`: the bytes of a linked or a
//   picked file, for the page.
// - 11: `docCheck`.
// - 12: a document's `.env` file: bmChooseSecretsFile, and __bmDocFile's `secretsFile`,
//   `secretsRead` and `secretsForget`.
// - 13: bmDeviceSecrets, and `savePrune`'s `secrets`.
// - 14: __bmCommand takes `secretsOpen`, `secretsSeal` (with a `rid`, as `valueWrite`) and
//   `secretsLock`.
// - 15: bmRequests.
constexpr int kBindingsVersion = 15;

struct Options {
    // The page origins allowed to use the scheme: the app's (the embedded server, or Vite's in a
    // debug build)
    std::string appOrigin;
    std::string serverOrigin;
    std::string version; // the app's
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
bool rememberSaveDestination(const std::string& doc, const std::string& docPath,
                             const std::string& node, const std::string& dialogResultJson,
                             bool folder = false);
// The `.env` file a document's secrets are read from, of the open dialog's JSON result
bool rememberSecretsFile(const std::string& doc, const std::string& docPath,
                         const std::string& dialogResultJson);
std::string secretsFolder(const std::string& doc, const std::string& docPath);
// A file the user handed over another way (the command line, a double-click, the Finder)
void approveHandedFile(const std::string& path);

} // namespace BitsMixerBindings
