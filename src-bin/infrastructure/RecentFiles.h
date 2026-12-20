#pragma once

// The files of the recent documents (docs/en/architecture/HOST.md, "Recent documents"). The list
// itself is the page's, in the storage file.

#include <webview.h>

namespace RecentFiles {

/// `lookForFile(path)` and `approveRecent(path)`.
void registerBindings(webview::webview& w);

/// Nothing reaches the window after it. A look that still waits for a sleeping network is left to
/// end with the process.
void shutdown();

} // namespace RecentFiles
