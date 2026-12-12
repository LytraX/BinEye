#pragma once

// Each window opens where and as large as it was left (docs/en/architecture/HOST.md, "The
// window"). Its normal bounds, whether it was maximized and the monitor it was on are kept in
// `window.json` beside the storage file, written only here, whole (AtomicFile), by window role:
// the app's window ("main") and the sidebar's own ("sidebar", SidebarWindow.h), whose record also
// says whether it was open.
// - Before a window is created, its record is checked against the monitors there are now
//   (WindowPlacement::placeWindow) and the frame handed to the webview fork (early_window, or the
//   new window's), so the window is created there: its first frame has that place and size.
// - While it's there, the file is written 1 s after its last move or resize (never while
//   minimized) and when it closes.
// A missing or unreadable file means the defaults, quietly.

#include <webview.h>

namespace WindowGeometry {

constexpr const char* FILE_NAME = "window.json";
constexpr const char* MAIN_ROLE = "main";
constexpr const char* SIDEBAR_ROLE = "sidebar";
constexpr unsigned int SAVE_DELAY_MS = 1000;

/// Before the webview is created. `defaultWidth` x `defaultHeight` is a first start's content size.
void prepare(int defaultWidth, int defaultHeight);

/// After the window exists, before WindowClose::install (so the window's close reaches this
/// first on Linux, and its final close passes through on Windows).
void install(webview::webview& w);

/// The frame the sidebar's window is created with: its record's, or beside the main window.
void prepareSidebar(webview::new_window_t& frame);

/// The sidebar's native window exists (not shown yet): kept from here on, and recorded open.
void installSidebar(void* nativeWindow);

/// The sidebar's window goes: its place written as it's left, and that it's closed when the
/// user closed it on its own. Going with the main window or with the page, it stays recorded open.
void sidebarGone(bool closedByUser);

/// Whether the sidebar's window was open when it was last there.
bool sidebarWasOpen();

} // namespace WindowGeometry
