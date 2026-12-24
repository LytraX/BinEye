#pragma once

// The sidebars' own windows (docs/en/architecture/HOST.md, "The sidebar's window"), one for each
// tool: the only other windows the page may open. The page calls
// `window.open('/sidebar-window.html')`, the address saying whose it is, and draws into
// the document it gets; the webview fork turns the call into a native window that keeps the link
// between the two documents (its new_window_hook, set here).
// - Only the app's own origin with that path, and one window of each tool at a time. Any other
//   address is left to the platform, as without the hook (SidebarRules.h).
// - It's a window of its own: no owner, its place in `window.json` (WindowGeometry), its title the
//   document's. It goes with the main window and never ends the app.
// The page's bindings, each with the tool's name: `raiseSidebarWindow(tool)` brings it to the front,
// restored and with the focus; `sidebarWindowWasOpen(tool)` says whether it was open at the last
// quit, or as the page was loaded again.

#include <string>
#include <vector>
#include <webview.h>

namespace SidebarWindow {

/// Before the webview is created. `appUrl` is the page's address, its origin the only one allowed.
void prepare(const std::string& appUrl, const std::string& title, unsigned int background);

/// After the webview is created.
void registerBindings(webview::webview& w);

/// The window the user works in, of the app's (HWND, NSWindow*, GtkWidget*): a dialog's owner. The
/// main one while no sidebar's is open.
void* activeWindow();

/// The app's open windows but this one.
std::vector<void*> otherWindows(void* window);

} // namespace SidebarWindow
