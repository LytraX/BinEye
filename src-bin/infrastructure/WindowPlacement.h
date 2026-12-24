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
    // Whether it was open at the app's last quit; only a window that can be closed on its own has it
    std::optional<bool> open;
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
// The sidebar's window: its content's first size, and the smallest a stored one is given (the
// page's own rules, src-app/ui/window-portal/window-place.ts)
constexpr double kSidebarWidth = 520;
constexpr double kSidebarHeight = 760;
constexpr double kSidebarMinWidth = 296;
constexpr double kSidebarMinHeight = 313;
// The title bar that must be reachable: its top strip, the middle half of its width, with at
// least this much inside one work area
constexpr double kTitleBarHeight = 32;
constexpr double kReachWidth = 120;
constexpr double kReachHeight = 24;
// A window that fills its screen's height or is docked to an edge is this much past the work area at
// most: Windows counts the invisible border it's resized by in its bounds (7 px at 100 %)
constexpr double kBorder = 8;

// `saved` checked against `monitors` (`primary` indexes the primary one):
// - no stored window: `defaultSize`, centred on the primary monitor;
// - the monitor it lands on: the one whose work area overlaps the stored bounds most, or the
//   primary when none does;
// - the size is at least `minimum`'s and at most that monitor's work area; a size that changed
//   keeps its top-left inside the work area and is moved in so the window fits; one that's past
//   that area by its invisible border only (kBorder) fits as it is;
// - the place is kept while the title bar, at that size, is reachable (see above), otherwise the
//   window is centred on that monitor;
// - a stored window without a place (Wayland) is centred on that monitor (the compositor places
//   it there);
// - a maximized window opens maximized on the monitor it was maximized on (its stored `monitor`,
//   matched by its work area) when that monitor is still there: normal bounds that lie on another
//   monitor are brought onto it, at the same offset from its work area's top-left, then fitted;
// - maximized is kept.
Placement placeWindow(const std::optional<Saved>& saved, const std::vector<Monitor>& monitors,
                      int primary, Rect defaultSize = {0, 0, kDefaultWidth, kDefaultHeight},
                      Rect minimum = {0, 0, kMinWidth, kMinHeight});

// The first place of a window opened beside another one (`beside`, its frame included), on the
// monitor that one is on (or the primary): after it, else before it, else over it at the work area's
// right edge; its top level with the other's, moved in so it fits. The page's `placeBeside`
Placement placeBeside(const Rect& beside, const std::vector<Monitor>& monitors, int primary,
                      Rect size, Rect minimum);

// How far a window opens from another that has its place: the other's title stays in sight
constexpr double kStepAside = 32;

// Aside from a window at the same place, on its monitor: down and right, or back where there's no
// room. The page's `stepAside`
Placement stepAside(Placement placement, const std::vector<Monitor>& monitors);

// The window's state as a platform reads it once a move or resize has settled
enum class WindowState { Normal, Maximized, Tiled, Minimized, FullScreen };

// The record kept from every move and resize notification, so the save timer only writes it and
// a maximize that follows a move at once keeps the moved bounds:
// - a normal window: its frame is its normal bounds, on the monitor it's on;
// - a maximized window: the normal bounds it had, on the monitor it's maximized on;
// - a tiled window (snapped to an edge): the normal bounds it had, not maximized;
// - minimized or full screen: nothing changes.
class Tracker {
public:
    // The bounds the window was created with, its normal bounds until it's seen normal
    void start(const Rect& normal, bool hasPosition);
    // `frame`: the window's bounds now; `monitor`: the monitor it's on now. True when the record
    // changed.
    bool observe(WindowState state, const Rect& frame, const std::optional<Monitor>& monitor);
    const std::optional<Saved>& record() const { return record_; }

private:
    Rect normal_;
    bool hasPosition_ = true;
    std::optional<Saved> record_;
};

// The file (window.json): an object of window records by role ("main", "sidebar"); each record has
// `x`, `y` (absent without a place), `width`, `height`, `maximized`, `open` (the sidebar's window
// only) and `monitor` ({x, y, width, height, scale}: its work area and scale). A missing role, a file
// that isn't such an object, or a record with values out of range give nothing: the defaults.
std::optional<Saved> parseRecord(std::string_view fileText, const std::string& role);

// `fileText` (the file as it is, possibly empty or unreadable) with `role`'s record set to
// `saved`: the other roles are kept when the file is readable.
std::string withRecord(std::string_view fileText, const std::string& role, const Saved& saved);

} // namespace WindowPlacement
