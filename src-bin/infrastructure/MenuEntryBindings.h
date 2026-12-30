#pragma once

// The page's functions for the AppImage's entry in the applications menu (MenuEntry.h). Only an
// AppImage has them, so a page of the snap, a Flatpak, a build of one's own or another system has
// nothing to call

#include <webview.h>

#include "InstallKind.h"

namespace MenuEntryBindings {

/// A file that BinEye didn't write would be replaced
constexpr const char* MENU_ERROR_WOULD_REPLACE = "would-replace";
/// There's nothing to add or remove
constexpr const char* MENU_ERROR_REFUSED = "refused";

#ifdef __linux__
/// Also writes our entry anew when the file it starts is gone, as after an update
void registerBindings(webview::webview& w, InstallKind::Kind kind);

/// Waits for what is being written. No answer reaches the page after it
void shutdown();
#else
inline void registerBindings(webview::webview&, InstallKind::Kind) {}
inline void shutdown() {}
#endif

} // namespace MenuEntryBindings
