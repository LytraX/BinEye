#pragma once

// Light or dark (docs/en/architecture/HOST.md, "Light and dark"). The page decides what is shown;
// the host needs it for what the user sees before a page has painted: the main window, whose colour
// comes from the storage file, and the sidebars' windows, whose colour the page has told by then.

#include <webview.h>

namespace Appearance {

/// Before the window is created: reads the choice from the storage file
void prepare();

/// The page's background in the mode that is shown, 0xRRGGBB
unsigned int background();

/// After the webview is created: the page's `showAppearance`, and the web view's own colours
void registerBindings(webview::webview& w);

} // namespace Appearance
