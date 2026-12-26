#pragma once

// The page's Paste command (docs/en/architecture/HOST.md, "Paste"): what the clipboard has, and a
// paste as its key makes one. A page can't tell the first without reading what is there, nor do the
// second by itself.
//
// - `clipboardKind()` tells the kind, and `window.bineye.clipboard(kind)` is called when it changes
// - `pasteClipboard()` has the web view paste: the page gets a `paste` event as by Ctrl+V
//
// With `pasteClipboard()` any script of the page can read the clipboard, and with no press of the
// user: nothing but BinEye's own code may run there.
//
// Only the clipboard's formats are asked for, never its content: a password copied for another
// program is nothing to read, and macOS would ask the user about it.

#include "PasteKind.h"

#include <functional>
#include <webview.h>

namespace PasteBindings {

void registerBindings(webview::webview& w);

/// Before the window goes: nothing is told to its page any more
void shutdown();

// Each system's own part, in a file of its own. All on the UI thread, `told` too
namespace System {

/// `told` can be called twice: `unknown` when the answer takes long, then with the answer
void ask(std::function<void(Kind)> told);

/// `changed` is called when the clipboard may have something else
void follow(std::function<void()> changed);
void unfollow();

/// `view`: the webview's `browser_controller()`. False when it can't
bool paste(void* view);

} // namespace System

} // namespace PasteBindings
