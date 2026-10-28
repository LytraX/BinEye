#pragma once

// Closing the window without losing a pending storage write (docs/en/architecture/HOST.md).
// On Windows, the first WM_CLOSE doesn't destroy the window: the page's `window.bineye.beforeClose()`
// is called, and the window closes when the promise it returns settles (the page calls the
// `readyToClose` binding) or after CLOSE_TIMEOUT_MS, whichever comes first. Other platforms close
// at once, as before.

#include <webview.h>

namespace WindowClose {

constexpr unsigned int CLOSE_TIMEOUT_MS = 2000;

/// Call after the window exists (after the webview is created).
void install(webview::webview& w);

} // namespace WindowClose
