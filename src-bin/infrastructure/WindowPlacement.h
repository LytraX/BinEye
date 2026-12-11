#pragma once

// Where the window opens (docs/en/architecture/HOST.md, "The window"): the stored place checked
// against the monitors there are now, and the file it's kept in. No platform calls: each platform
// gives its monitors and the stored record in logical units and applies the result
// (WindowGeometry.cpp). C++17.
//
// Logical units are the platform's own: points on macOS, GTK's logical pixels on Linux, and on
// Windows DIPs measured from the monitor's own top-left corner (a monitor's top-left is its place
// on the desktop in pixels, its size is in DIPs), so a window keeps its logical size and its
// offset on its monitor whatever the monitor's scale. Y grows downwards on every platform.

#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace WindowPlacement {

struct Rect {
    double x = 0;
    double y = 0;
    double width = 0;
    double height = 0;

    double right() const { return x + width; }
    double bottom() const { return y + height; }
};

struct Monitor {
    Rect work; // the work area: the monitor less the taskbar, the menu bar, the dock, panels
    double scale = 1;
};

// The window as it was left
struct Saved {
    Rect bounds;             // the normal (restored) bounds, never the maximized ones
    bool hasPosition = true; // false where the app can't know its place (GTK on Wayland)
    bool maximized = false;
    std::optional<Monitor> monitor; // the monitor it was on, as it was then
};

struct Placement {
    Rect bounds;            // the normal bounds to create the window with
    bool maximized = false; // shown maximized, on the monitor the bounds land on
    int monitor = -1;       // the index of the monitor the bounds land on; -1 without monitors
    bool restored = false;  // false: the defaults, or the stored place was out of reach
};

// A first start's size, and the smallest size a stored one is given (the app sets no minimum of
// its own)
constexpr double kDefaultWidth = 800;
constexpr double kDefaultHeight = 600;
constexpr double kMinWidth = 640;
constexpr double kMinHeight = 480;
// The title bar that must be reachable: its top strip, the middle half of its width, with at
// least this much inside one work area
constexpr double kTitleBarHeight = 32;
constexpr double kReachWidth = 120;
constexpr double kReachHeight = 24;

// `saved` checked against `monitors` (`primary` indexes the primary one):
// - no stored window: `defaultSize`, centred on the primary monitor;
// - the monitor it lands on: the one whose work area overlaps the stored bounds most, or the
//   primary when none does;
// - the size is at least kMinWidth x kMinHeight and at most that monitor's work area; a size that
//   changed keeps its top-left inside the work area and is moved in so the window fits;
// - the place is kept while the title bar, at that size, is reachable (see above), otherwise the
//   window is centred on that monitor;
// - a stored window without a place (Wayland) is centred on that monitor (the compositor places
//   it there);
// - maximized is kept.
Placement placeWindow(const std::optional<Saved>& saved, const std::vector<Monitor>& monitors,
                      int primary, Rect defaultSize = {0, 0, kDefaultWidth, kDefaultHeight});

// The file (window.json): an object of window records by role ("main"); each record has `x`, `y`
// (absent without a place), `width`, `height`, `maximized` and `monitor` ({x, y, width, height,
// scale}: its work area and scale). A missing role, a file that isn't such an object, or a record
// with values out of range give nothing: the defaults.
std::optional<Saved> parseRecord(std::string_view fileText, const std::string& role);

// `fileText` (the file as it is, possibly empty or unreadable) with `role`'s record set to
// `saved`: the other roles are kept when the file is readable.
std::string withRecord(std::string_view fileText, const std::string& role, const Saved& saved);

} // namespace WindowPlacement
