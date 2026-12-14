#pragma once

#include <string>

#include <webview.h>

#include "InstallKind.h"

// The update check's binding (docs/en/architecture/UPDATES.md). The page decides when to ask; the
// host knows how, and that there is one address to ask.
namespace UpdateCheck {

/// `checkForUpdate()`, only for a copy that checks for its updates: elsewhere the page has no such
/// function. `version` is this BinEye's, for the request's User-Agent.
void registerBindings(webview::webview& w, InstallKind::Kind kind, const std::string& version);

/// Ends a request that runs, and waits for it; none starts after it. Before the window goes.
void shutdown();

} // namespace UpdateCheck
