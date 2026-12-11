#pragma once

// The window opens where and as large as it was left (docs/en/architecture/HOST.md, "The
// window"). Its normal bounds, whether it was maximized and the monitor it was on are kept in
// `window.json` beside the storage file, written only here, whole (AtomicFile), by window role.
// - Before the webview is created, prepare() reads the file, checks the place against the
//   monitors there are now (WindowPlacement::placeWindow) and hands the frame to the webview
//   fork's early_window, so the window is created there: its first frame has that place and size.
// - After the window exists, install() writes the file 1 s after the last move or resize (never
//   while minimized) and when the window closes.
// A missing or unreadable file means the defaults, quietly.

#include <webview.h>

namespace WindowGeometry {

constexpr const char* FILE_NAME = "window.json";
// The app's one window; another window adds its own role
constexpr const char* MAIN_ROLE = "main";
constexpr unsigned int SAVE_DELAY_MS = 1000;

/// Before the webview is created. `defaultWidth` x `defaultHeight` is a first start's content size.
void prepare(int defaultWidth, int defaultHeight);

/// After the window exists, before WindowClose::install (so the window's close reaches this
/// first on Linux, and its final close passes through on Windows).
void install(webview::webview& w);

} // namespace WindowGeometry
