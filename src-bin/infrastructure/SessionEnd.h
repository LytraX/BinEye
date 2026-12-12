#pragma once

// The end of the user's session on Linux (docs/en/architecture/HOST.md, "The window"): Windows sends
// the window WM_ENDSESSION and macOS quits the app, but here a logoff ends the process with no word
// to its window. Two ways to hear of it:
// - the desktop's session manager (org.gnome.SessionManager, GNOME's and the ones that speak its
//   interface): the app registers as a client, and answers at once that the session may end;
// - SIGTERM, what a service manager sends. The process still ends by it.
// Without either the app ends as it would have.

#include <functional>

namespace SessionEnd {

/// `onEnd` is called on the UI thread, with little time left. Once the window exists.
void install(std::function<void()> onEnd);

} // namespace SessionEnd
