#pragma once

// This window's side of the agents that use BinEye (docs/en/architecture/HOST.md, "Agents"): the
// entry this BinEye keeps while it runs, the pipe the agents' servers connect to while *Let agents
// use BinEye* is on, and the page's bindings. The page knows the documents and asks the user; the
// host knows the window. C++17, with no exception past a binding.
//
// The page's bindings:
// - `agentsReady()`: the page answers from now on; the agents connected and the questions that wait
// - `agentsFiles(paths)`: the files open in this window, after each open, save and close
// - `agentsUsed()`: the user works in this window
// - `agentsAnswer(id, json, files?)`, `agentsStop(session)`. `files`: the engine's ids of the files
//   the answer names, which the server may then read
// - `agentsSetup()`: how an agent starts this copy's server
// The host calls `window.bineye.agents(event)`.

#include <string>
#include <webview.h>

#include "../infrastructure/InstallKind.h"

namespace AgentHost {

/// After the window exists; `version` is the app's
void start(webview::webview& w, InstallKind::Kind kind, const std::string& version);

/// This window's id among the BinEyes that run; empty when it has no entry
std::string windowId();

/// Ends the connections and takes the entry away: before the window goes
void shutdown();

} // namespace AgentHost
