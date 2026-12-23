#pragma once

// Each window opens where and as large as it was left (docs/en/architecture/HOST.md, "The
// window"). Its normal bounds, whether it was maximized and the monitor it was on are kept in
// `window.json` beside the storage file, written only here, whole (AtomicFile), by window role:
// the app's window ("main") and each tool's sidebar's own (`sidebarRole`, SidebarWindow.h), whose
// record also says whether it was open at the last quit: read once and cleared at the start, so
// another process started meanwhile opens none, and written as the app quits.
// - Before a window is created, its record is checked against the monitors there are now
//   (WindowPlacement::placeWindow) and the frame handed to the webview fork (early_window, or the
//   new window's), so the window is created there: its first frame has that place and size.
// - While it's there, the file is written 1 s after its last move or resize (never while
//   minimized) and when it closes.
// A missing or unreadable file means the defaults, quietly.

#include "SidebarRules.h"
#include <webview.h>

namespace WindowGeometry {

constexpr const char* FILE_NAME = "window.json";
constexpr const char* MAIN_ROLE = "main";
constexpr unsigned int SAVE_DELAY_MS = 1000;

/// The role of a tool's sidebar's window. BitsMixer's is the name written when it was the only one.
constexpr const char* sidebarRole(SidebarRules::Tool tool) {
    return tool == SidebarRules::Tool::Words ? "words-sidebar" : "sidebar";
}

/// Before the webview is created. `defaultWidth` x `defaultHeight` is a first start's content size.
void prepare(int defaultWidth, int defaultHeight);

/// After the window exists, before WindowClose::install (so the window's close reaches this
/// first on Linux, and its final close passes through on Windows).
void install(webview::webview& w);

/// The frame a sidebar's window is created with: its record's, or beside the main window.
void prepareSidebar(SidebarRules::Tool tool, webview::new_window_t& frame);

/// The sidebar's native window exists (not shown yet): kept from here on.
void installSidebar(SidebarRules::Tool tool, void* nativeWindow);

/// The user asked to close a sidebar's window: before it goes, or with the main window's request.
void sidebarCloseAsked(SidebarRules::Tool tool);

/// A sidebar's window goes: its place written as it's left. Closed by the user, the page isn't to
/// open it again; gone with the page, it is.
void sidebarGone(SidebarRules::Tool tool, bool closedByUser);

/// Whether the page is to open a sidebar's window: it was open at the last quit, or in this process
/// before the page was loaded again.
bool sidebarWasOpen(SidebarRules::Tool tool);

/// The main window's first close request, its page not asked yet (WindowClose).
void mainCloseAsked();
/// It stays open after all.
void mainStays();

/// The app quits: the main window is about to go, or the session ends. Which sidebars' windows are
/// open is written now, once, before any window goes.
void quitting();

} // namespace WindowGeometry
