#pragma once

// The page's Paste command (docs/en/architecture/HOST.md, "Paste"): what the clipboard has, and a
// paste as its key makes one. A page can't tell the first without reading what is there, and no
// script of a page can do the second.
//
// - `clipboardKind()` tells the kind, and `window.bineye.clipboard(kind)` is called when it changes
// - `pasteClipboard()` has the web view paste, so the page gets a `paste` event of the user's own
//
// Only the clipboard's formats are asked for, never its content: a password copied for another
// program is nothing to read, and macOS would ask the user about it.

#include <functional>
#include <webview.h>

namespace PasteBindings {

/// `unknown`: the system doesn't tell
enum class Kind { unknown, none, files, picture, text, both };

void registerBindings(webview::webview& w);

/// Before the window goes: nothing is told to its page any more
void shutdown();

// Each system's own part, in a file of its own. All on the UI thread, `told` too
namespace System {

void ask(std::function<void(Kind)> told);

/// `changed` is called when the clipboard may have something else
void follow(std::function<void()> changed);
void unfollow();

/// `view`: the webview's `browser_controller()`. False when it can't
bool paste(void* view);

} // namespace System

} // namespace PasteBindings
