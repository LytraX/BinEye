#pragma once

// Closing the window without losing a pending storage write (docs/en/architecture/HOST.md).
// The first close request doesn't close: the page's `window.bineye.beforeClose()` is called, and
// the window closes when the promise it returns settles (the page calls the `readyToClose`
// binding) or after CLOSE_TIMEOUT_MS, whichever comes first. Every entry point for closing asks
// first: Windows the first WM_CLOSE; macOS the window's close button and ⌘Q (the app quits then,
// not before); Linux the window's delete-event. A second request while waiting doesn't close
// sooner.
// A page that asks the user first says so (`closeAsks`): the window comes to the front and has no
// timeout until it's asked to close again. The promise gives false for a window that stays open.

#include <webview.h>

namespace WindowClose {

constexpr unsigned int CLOSE_TIMEOUT_MS = 2000;

/// Call after the window exists (after the webview is created).
void install(webview::webview& w);

} // namespace WindowClose
