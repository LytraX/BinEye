#pragma once

// The sidebar's own window (docs/en/architecture/HOST.md, "The sidebar's window"): the one second
// window the page may open. The page calls `window.open('/sidebar-window.html')` and draws into
// the document it gets; the webview fork turns the call into a native window that keeps the link
// between the two documents (its new_window_hook, set here).
// - Only the app's own origin with that path, and one window at a time. Any other address is left
//   to the platform, as without the hook.
// - It's a window of its own: no owner, its place in `window.json` (WindowGeometry), its title the
//   document's. It goes with the main window and never ends the app.
// The page's bindings: `raiseSidebarWindow()` brings it to the front, restored and with the focus;
// `sidebarWindowWasOpen()` says whether it was open when it was last there.

#include <string>
#include <webview.h>

namespace SidebarWindow {

constexpr const char* PAGE_PATH = "/sidebar-window.html";
/// The address's fragment for a window the page opens by itself, at a start or after a reload: it
/// comes without taking the focus.
constexpr const char* QUIET_FRAGMENT = "quiet";

/// Before the webview is created. `appUrl` is the page's address, its origin the only one allowed.
void prepare(const std::string& appUrl, const std::string& title, unsigned int background);

/// After the webview is created.
void registerBindings(webview::webview& w);

/// The window the user works in, of the app's two (HWND, NSWindow*, GtkWidget*): a dialog's owner.
/// The main one while the sidebar's isn't open.
void* activeWindow();

/// The app's other window, null while the sidebar's isn't open.
void* otherWindow(void* window);

} // namespace SidebarWindow
