// httplib.h (through HostStorage.h) before webview.h: on Linux GTK brings X11's `Success` macro,
// which breaks httplib's Error::Success
#include "HostStorage.h"
#include "WindowGeometry.h"
#include "AtomicFile.h"
#include "Console.h"
#include "SessionEnd.h"
#include "SidebarRules.h"
#include "WindowPlacement.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <fstream>
#include <optional>
#include <sstream>
#include <string>
#include <system_error>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#elif defined(__APPLE__)
// Objective-C++ on macOS (CMakeLists.txt)
#import <AppKit/AppKit.h>
#include <dispatch/dispatch.h>
#elif defined(__linux__)
#include <cstring>
#include <gtk/gtk.h>
#endif

namespace WindowGeometry {

namespace fs = std::filesystem;
using SidebarRules::Tool;
using WindowPlacement::Monitor;
using WindowPlacement::Rect;
using WindowPlacement::Saved;

// The file's size beyond which it isn't this host's
constexpr std::uintmax_t kMaxFileSize = 64 * 1024;

static fs::path filePath() {
    return HostStorage::directory() / FILE_NAME;
}

// The file's text; empty when it's missing, too large or can't be read
static std::string readFileText() {
    std::error_code error;
    const fs::path path = filePath();
    const auto size = fs::file_size(path, error);
    if (error || size > kMaxFileSize) {
        return {};
    }
    std::ifstream file(path, std::ios::in | std::ios::binary);
    if (!file) {
        return {};
    }
    std::ostringstream text;
    text << file.rdbuf();
    return file.bad() ? std::string() : text.str();
}

static void write(const char* role, const Saved& saved) {
    // Read again for each write: the other windows' records are kept as they are now
    const std::string current = readFileText();
    const std::string text = WindowPlacement::withRecord(current, role, saved);
    // An unchanged place isn't written again
    if (text == current) {
        return;
    }
    std::error_code error;
    fs::create_directories(HostStorage::directory(), error);
    std::string reason;
    if (!AtomicFile::write(filePath(), text, &reason)) {
        fmtprintln("[Window] The {} window's place couldn't be saved: {}", role, reason);
    }
}

static std::optional<Saved> readSaved(const char* role) {
    return WindowPlacement::parseRecord(readFileText(), role);
}

// Whether a sidebar's window is open, for the page (sidebarWasOpen) and for the file, which says
// it only of the last quit
struct SidebarState {
    // Open, or to be opened by the page: at a start it waits for its tool to be shown, and a quit
    // before that leaves it waiting for the next start
    bool reopen = false;
    // The user's request to close it, kept after it has gone
    std::optional<SidebarRules::Time> closeAsked;
    bool recorded = false; // what the record's `open` says: false while the app runs
    bool there = false;
};
static SidebarState sidebars[SidebarRules::TOOL_COUNT];
static std::optional<SidebarRules::Time> mainAskedAt;
static bool isQuitting = false;

static SidebarState& stateOf(Tool tool) {
    return sidebars[static_cast<std::size_t>(tool)];
}

// At the start, once. Cleared in the file then: a second process finds nothing to open
static void takeOpenAtLastQuit() {
    for (const Tool tool : SidebarRules::TOOLS) {
        auto saved = readSaved(sidebarRole(tool));
        stateOf(tool).reopen = saved && saved->open.value_or(false);
        if (stateOf(tool).reopen) {
            saved->open = false;
            write(sidebarRole(tool), *saved);
        }
    }
}

bool sidebarWasOpen(Tool tool) {
    return stateOf(tool).reopen;
}

void mainCloseAsked() {
    mainAskedAt = std::chrono::steady_clock::now();
}

void mainStays() {
    mainAskedAt.reset();
}

void sidebarCloseAsked(Tool tool) {
    stateOf(tool).closeAsked = std::chrono::steady_clock::now();
}

static void sidebarInstalled(Tool tool) {
    stateOf(tool).reopen = true;
    stateOf(tool).there = true;
    stateOf(tool).closeAsked.reset();
}

static void sidebarLeft(Tool tool, bool closedByUser) {
    stateOf(tool).there = false;
    if (closedByUser) {
        stateOf(tool).reopen = false;
    }
}

void quitting() {
    if (isQuitting) {
        return;
    }
    isQuitting = true;
    const auto mainAsked = mainAskedAt.value_or(std::chrono::steady_clock::now());
    for (const Tool tool : SidebarRules::TOOLS) {
        SidebarState& sidebar = stateOf(tool);
        sidebar.recorded = SidebarRules::openAtQuit(sidebar.reopen, sidebar.closeAsked, mainAsked);
        if (sidebar.closeAsked) {
            const std::chrono::duration<double, std::milli> apart = mainAsked - *sidebar.closeAsked;
            fmtprintln("[Window] The {} window was asked to close {:.1f} ms before the app: {}",
                       sidebarRole(tool), apart.count(),
                       sidebar.recorded ? "with it" : "on its own");
        }
        // The place in the file is the last one kept; an open window's is written again as it goes
        if (auto saved = readSaved(sidebarRole(tool))) {
            saved->open = sidebar.recorded;
            write(sidebarRole(tool), *saved);
        }
    }
}

// The record with its `open`, a sidebar's only
static Saved withOpen(const std::string& role, Saved saved) {
    for (const Tool tool : SidebarRules::TOOLS) {
        if (role == sidebarRole(tool)) {
            saved.open = stateOf(tool).recorded;
        }
    }
    return saved;
}

static void logPlacement(const char* role, const std::optional<Saved>& saved,
                         const WindowPlacement::Placement& placement) {
    fmtprintln("[Window] {}: {} at {:.2f},{:.2f} {:.2f}x{:.2f}{} (monitor {})", role,
               !saved               ? "Default place"
               : placement.restored ? "Restored"
                                    : "Moved into reach",
               placement.bounds.x, placement.bounds.y, placement.bounds.width,
               placement.bounds.height, placement.maximized ? ", maximized" : "", placement.monitor);
}

// Where a sidebar's window opens: its record checked against the monitors, or beside the main
// window (`mainFrame`), `size` large with its frame. Another tool's window that is open began at
// the same place beside it
static WindowPlacement::Placement placeSidebar(Tool tool, const std::vector<Monitor>& monitors,
                                               int primary, const Rect& mainFrame,
                                               const Rect& size) {
    constexpr Rect minimum{0, 0, WindowPlacement::kSidebarMinWidth,
                           WindowPlacement::kSidebarMinHeight};
    const auto saved = readSaved(sidebarRole(tool));
    auto placement =
        saved ? WindowPlacement::placeWindow(saved, monitors, primary, size, minimum)
              : WindowPlacement::placeBeside(mainFrame, monitors, primary, size, minimum);
    if (!saved && std::any_of(std::begin(sidebars), std::end(sidebars),
                              [](const SidebarState& sidebar) { return sidebar.there; })) {
        placement = WindowPlacement::stepAside(placement, monitors);
    }
    logPlacement(sidebarRole(tool), saved, placement);
    return placement;
}

// The frame as the webview fork takes it, the same fields for every window
template <typename Frame>
static void fillFrame(Frame& frame, const Rect& bounds, bool maximized) {
    frame.has_frame = true;
    frame.frame_x = static_cast<int>(std::lround(bounds.x));
    frame.frame_y = static_cast<int>(std::lround(bounds.y));
    frame.frame_width = static_cast<int>(std::lround(bounds.width));
    frame.frame_height = static_cast<int>(std::lround(bounds.height));
    frame.maximized = maximized;
}

#ifdef _WIN32

// A monitor in logical units: its top-left stays its place on the desktop in pixels, its size is
// in DIPs (WindowPlacement.h)
struct WinMonitor {
    POINT origin; // rcMonitor's top-left, in pixels
    Monitor logical;
    bool primary = false;
};

static double toLogical(LONG pixels, LONG origin, double scale) {
    return origin + (pixels - origin) / scale;
}

static LONG toPixels(double logical, LONG origin, double scale) {
    return static_cast<LONG>(std::lround(origin + (logical - origin) * scale));
}

static UINT monitorDpi(HMONITOR monitor) {
    using GetDpiForMonitorFn = HRESULT(WINAPI*)(HMONITOR, int, UINT*, UINT*);
    static auto getDpiForMonitor = reinterpret_cast<GetDpiForMonitorFn>(
        reinterpret_cast<void*>(GetProcAddress(LoadLibraryW(L"shcore.dll"), "GetDpiForMonitor")));
    UINT x = 96, y = 96;
    if (!getDpiForMonitor || FAILED(getDpiForMonitor(monitor, 0 /* MDT_EFFECTIVE_DPI */, &x, &y))) {
        return 96;
    }
    return x;
}

static WinMonitor describe(HMONITOR handle) {
    WinMonitor result{};
    MONITORINFO info{};
    info.cbSize = sizeof(info);
    GetMonitorInfoW(handle, &info);
    const double scale = monitorDpi(handle) / 96.0;
    result.origin = {info.rcMonitor.left, info.rcMonitor.top};
    result.primary = (info.dwFlags & MONITORINFOF_PRIMARY) != 0;
    result.logical.scale = scale;
    result.logical.work = {toLogical(info.rcWork.left, info.rcMonitor.left, scale),
                           toLogical(info.rcWork.top, info.rcMonitor.top, scale),
                           (info.rcWork.right - info.rcWork.left) / scale,
                           (info.rcWork.bottom - info.rcWork.top) / scale};
    return result;
}

static std::vector<WinMonitor> monitors() {
    std::vector<WinMonitor> result;
    EnumDisplayMonitors(
        nullptr, nullptr,
        [](HMONITOR handle, HDC, LPRECT, LPARAM data) -> BOOL {
            reinterpret_cast<std::vector<WinMonitor>*>(data)->push_back(describe(handle));
            return TRUE;
        },
        reinterpret_cast<LPARAM>(&result));
    return result;
}

// The monitors, for placing a window: in logical units, the primary's index beside them
struct Desk {
    std::vector<WinMonitor> found;
    std::vector<Monitor> logical;
    int primary = -1;
};

static Desk desk() {
    Desk result;
    result.found = monitors();
    for (size_t i = 0; i < result.found.size(); ++i) {
        result.logical.push_back(result.found[i].logical);
        if (result.found[i].primary) result.primary = static_cast<int>(i);
    }
    return result;
}

// The frame's size for a content size, in DIPs
static Rect frameOf(int width, int height) {
    RECT frame{0, 0, width, height};
    AdjustWindowRectExForDpi(&frame, WS_OVERLAPPEDWINDOW, FALSE, 0, 96);
    return {0, 0, static_cast<double>(frame.right - frame.left),
            static_cast<double>(frame.bottom - frame.top)};
}

// A placement in its monitor's pixels
static Rect pixelsOf(const WindowPlacement::Placement& placement, const Desk& on) {
    const WinMonitor& target = on.found[placement.monitor];
    const double scale = target.logical.scale;
    return {static_cast<double>(toPixels(placement.bounds.x, target.origin.x, scale)),
            static_cast<double>(toPixels(placement.bounds.y, target.origin.y, scale)),
            placement.bounds.width * scale, placement.bounds.height * scale};
}

void prepare(int defaultWidth, int defaultHeight) {
    takeOpenAtLastQuit();
    // Monitors in pixels and their own DPIs: the process is per-monitor aware before it asks (the
    // webview asks the same again; a second call is refused harmlessly)
    webview::detail::enable_dpi_awareness();

    const Desk now = desk();
    for (size_t i = 0; i < now.found.size(); ++i) {
        const auto& m = now.logical[i];
        fmtprintln("[Window] Monitor {}: work area {:.2f},{:.2f} {:.2f}x{:.2f}, scale {:.2f}{}", i,
                   m.work.x, m.work.y, m.work.width, m.work.height, m.scale,
                   now.found[i].primary ? " (primary)" : "");
    }

    const auto saved = readSaved(MAIN_ROLE);
    const auto placement = WindowPlacement::placeWindow(saved, now.logical, now.primary,
                                                        frameOf(defaultWidth, defaultHeight));
    logPlacement(MAIN_ROLE, saved, placement);
    if (placement.monitor >= 0) {
        fillFrame(webview::early_window(), pixelsOf(placement, now), placement.maximized);
    }
}

// A window whose place is kept
struct Kept {
    const char* role;
    HWND window = nullptr;
    WNDPROC originalProc = nullptr;
    // Where it's docked, as last seen: a minimized window doesn't say
    std::optional<RECT> docked;
};
static Kept mainWindow{MAIN_ROLE};
// By tool
static Kept sidebarWindows[] = {Kept{sidebarRole(Tool::BitsMixer)}, Kept{sidebarRole(Tool::Words)}};

static Kept& keptOf(Tool tool) {
    return sidebarWindows[static_cast<std::size_t>(tool)];
}
static constexpr UINT_PTR SAVE_TIMER_ID = 0xB1F;

// A window's normal bounds in the screen's pixels (GetWindowPlacement's, so a maximized or
// minimized window gives the size it returns to), and whether it's maximized, or returns to that
static bool normalBounds(HWND window, RECT& normal, bool& maximized) {
    WINDOWPLACEMENT placement{};
    placement.length = sizeof(placement);
    if (!window || !GetWindowPlacement(window, &placement)) {
        return false;
    }
    // rcNormalPosition is in workspace coordinates: relative to the work area of the monitor it's
    // on, where the screen's are relative to the monitor
    normal = placement.rcNormalPosition;
    MONITORINFO info{};
    info.cbSize = sizeof(info);
    GetMonitorInfoW(MonitorFromRect(&normal, MONITOR_DEFAULTTONEAREST), &info);
    OffsetRect(&normal, info.rcWork.left - info.rcMonitor.left,
               info.rcWork.top - info.rcMonitor.top);
    maximized =
        placement.showCmd == SW_SHOWMAXIMIZED ||
        (placement.showCmd == SW_SHOWMINIMIZED && (placement.flags & WPF_RESTORETOMAXIMIZED) != 0);
    return true;
}

// A rectangle of the screen in logical units, and the monitor it's on
static Rect logicalRect(const RECT& rect, Monitor& on) {
    const WinMonitor monitor = describe(MonitorFromRect(&rect, MONITOR_DEFAULTTONEAREST));
    const double scale = monitor.logical.scale;
    on = monitor.logical;
    return {toLogical(rect.left, monitor.origin.x, scale),
            toLogical(rect.top, monitor.origin.y, scale), (rect.right - rect.left) / scale,
            (rect.bottom - rect.top) / scale};
}

// Docked to a part of the screen by Windows (Win+arrow, a drag to an edge, the snap layouts)
static bool isDocked(HWND window) {
    using IsWindowArrangedFn = BOOL(WINAPI*)(HWND);
    static const auto isWindowArranged = reinterpret_cast<IsWindowArrangedFn>(reinterpret_cast<void*>(
        GetProcAddress(GetModuleHandleW(L"user32.dll"), "IsWindowArranged")));
    return isWindowArranged && isWindowArranged(window);
}

static void save(Kept& kept) {
    RECT normal{};
    Saved saved;
    if (!normalBounds(kept.window, normal, saved.maximized)) {
        return;
    }
    // A docked window's normal bounds are the ones it had before: where it's docked is its place
    if (!IsIconic(kept.window)) {
        RECT rect{};
        kept.docked.reset();
        if (!saved.maximized && isDocked(kept.window) && GetWindowRect(kept.window, &rect)) {
            kept.docked = rect;
        }
    }
    if (kept.docked && !saved.maximized) {
        normal = *kept.docked;
    }
    Monitor monitor;
    saved.bounds = logicalRect(normal, monitor);
    saved.monitor = monitor;
    write(kept.role, withOpen(kept.role, saved));
}

static Kept& keptOf(HWND window) {
    for (Kept& kept : sidebarWindows) {
        if (kept.window == window) {
            return kept;
        }
    }
    return mainWindow;
}

static LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    Kept& kept = keptOf(hwnd);
    switch (msg) {
    case WM_WINDOWPOSCHANGED:
        // Moved, resized, maximized or restored: saved once it settles; never while minimized
        if (!IsIconic(hwnd)) {
            SetTimer(hwnd, SAVE_TIMER_ID, SAVE_DELAY_MS, nullptr);
        }
        break;
    case WM_TIMER:
        if (wp == SAVE_TIMER_ID) {
            KillTimer(hwnd, SAVE_TIMER_ID);
            if (!IsIconic(hwnd)) {
                save(kept);
            }
            return 0;
        }
        break;
    case WM_CLOSE:
        // The main window's close that goes through (WindowClose asks the page first): the place
        // as it's left. A sidebar's is written when it goes (sidebarGone)
        if (&kept == &mainWindow) {
            KillTimer(hwnd, SAVE_TIMER_ID);
            save(kept);
        }
        break;
    case WM_ENDSESSION:
        // A logoff or shutdown ends the process without a close: the place as it's left, before
        // returning
        if (wp) {
            quitting();
            KillTimer(hwnd, SAVE_TIMER_ID);
            save(kept);
        }
        break;
    default:
        break;
    }
    return CallWindowProcW(kept.originalProc, hwnd, msg, wp, lp);
}

static void keep(Kept& kept, void* nativeWindow) {
    kept.window = static_cast<HWND>(nativeWindow);
    kept.originalProc = reinterpret_cast<WNDPROC>(
        SetWindowLongPtrW(kept.window, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(windowProc)));
}

void install(webview::webview& w) {
    auto handle = w.window();
    if (handle.ok() && handle.value()) {
        keep(mainWindow, handle.value());
    }
}

void prepareSidebar(Tool tool, webview::new_window_t& frame) {
    const Desk now = desk();
    RECT main{};
    bool maximized = false;
    // A minimized window's own rectangle is far off every screen: the one it returns to
    if (IsIconic(mainWindow.window)) {
        normalBounds(mainWindow.window, main, maximized);
    } else {
        GetWindowRect(mainWindow.window, &main);
    }
    Monitor on;
    const auto placement =
        placeSidebar(tool, now.logical, now.primary, logicalRect(main, on),
                     frameOf(static_cast<int>(WindowPlacement::kSidebarWidth),
                             static_cast<int>(WindowPlacement::kSidebarHeight)));
    if (placement.monitor >= 0) {
        fillFrame(frame, pixelsOf(placement, now), placement.maximized);
    }
}

void installSidebar(Tool tool, void* nativeWindow) {
    sidebarInstalled(tool);
    keep(keptOf(tool), nativeWindow);
}

void sidebarGone(Tool tool, bool closedByUser) {
    Kept& kept = keptOf(tool);
    if (!kept.window) {
        return;
    }
    sidebarLeft(tool, closedByUser);
    KillTimer(kept.window, SAVE_TIMER_ID);
    save(kept);
    // The window goes on to its end with its own procedure
    SetWindowLongPtrW(kept.window, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(kept.originalProc));
    kept.window = nullptr;
    kept.docked.reset();
}

#elif defined(__APPLE__)

// AppKit's screen coordinates have their origin at the primary screen's bottom-left, y upwards;
// the logical ones put it at its top-left, y downwards
static CGFloat primaryHeight() {
    NSArray<NSScreen*>* screens = [NSScreen screens];
    return screens.count ? screens[0].frame.size.height : 0;
}

static Rect toLogical(NSRect frame, CGFloat height) {
    return {frame.origin.x, height - (frame.origin.y + frame.size.height), frame.size.width,
            frame.size.height};
}

static NSRect toFrame(const Rect& rect, CGFloat height) {
    return NSMakeRect(rect.x, height - (rect.y + rect.height), rect.width, rect.height);
}

static Monitor describe(NSScreen* screen, CGFloat height) {
    Monitor monitor;
    monitor.work = toLogical(screen.visibleFrame, height);
    monitor.scale = screen.backingScaleFactor;
    return monitor;
}

static std::vector<Monitor> monitors(CGFloat height) {
    std::vector<Monitor> result;
    for (NSScreen* screen in [NSScreen screens]) {
        result.push_back(describe(screen, height));
    }
    return result;
}

// A window whose place is kept
struct Kept {
    const char* role;
    NSWindow* window = nil;
    // Its record, its normal frame kept while it's zoomed (AppKit has no restored frame)
    WindowPlacement::Tracker tracker;
    unsigned long long pending = 0;
    NSMutableArray* observers = nil;

    explicit Kept(const char* name) : role(name) {}
};
static Kept mainWindow{MAIN_ROLE};
// By tool
static Kept sidebarWindows[] = {Kept{sidebarRole(Tool::BitsMixer)}, Kept{sidebarRole(Tool::Words)}};

static Kept& keptOf(Tool tool) {
    return sidebarWindows[static_cast<std::size_t>(tool)];
}

static std::vector<Kept*> allKept() {
    std::vector<Kept*> all{&mainWindow};
    for (Kept& kept : sidebarWindows) all.push_back(&kept);
    return all;
}

template <typename Frame>
static void apply(Kept& kept, Frame& frame, const WindowPlacement::Placement& placement,
                  CGFloat height) {
    kept.tracker.start(placement.bounds, true);
    const NSRect at = toFrame(placement.bounds, height);
    fillFrame(frame, {at.origin.x, at.origin.y, at.size.width, at.size.height},
              placement.maximized);
}

void prepare(int defaultWidth, int defaultHeight) {
    takeOpenAtLastQuit();
    [NSApplication sharedApplication];
    const CGFloat height = primaryHeight();
    const auto logical = monitors(height);
    for (size_t i = 0; i < logical.size(); ++i) {
        const auto& m = logical[i];
        fmtprintln("[Window] Monitor {}: work area {:.2f},{:.2f} {:.2f}x{:.2f}, scale {:.2f}", i,
                   m.work.x, m.work.y, m.work.width, m.work.height, m.scale);
    }
    const auto saved = readSaved(MAIN_ROLE);
    // The default is the frame's size (as the webview's set_size gives it)
    const auto placement = WindowPlacement::placeWindow(
        saved, logical, 0,
        Rect{0, 0, static_cast<double>(defaultWidth), static_cast<double>(defaultHeight)});
    logPlacement(MAIN_ROLE, saved, placement);
    if (placement.monitor >= 0) {
        apply(mainWindow, webview::early_window(), placement, height);
    }
}

// The window as it is now, into the record
static void observe(Kept& kept) {
    NSWindow* window = kept.window;
    if (!window) {
        return;
    }
    using WindowPlacement::WindowState;
    const WindowState state = window.miniaturized ? WindowState::Minimized
                              : (window.styleMask & NSWindowStyleMaskFullScreen) != 0
                                  ? WindowState::FullScreen
                              : window.zoomed ? WindowState::Maximized
                                              : WindowState::Normal;
    const CGFloat height = primaryHeight();
    NSScreen* screen = window.screen ?: [NSScreen mainScreen];
    std::optional<Monitor> monitor;
    if (screen) {
        monitor = describe(screen, height);
    }
    kept.tracker.observe(state, toLogical(window.frame, height), monitor);
}

static void saveNow(const Kept& kept) {
    if (kept.tracker.record()) {
        write(kept.role, withOpen(kept.role, *kept.tracker.record()));
    }
}

// Written once moves and resizes settle
static void scheduleSave(Kept& kept) {
    Kept* const k = &kept;
    const unsigned long long ticket = ++kept.pending;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)SAVE_DELAY_MS * NSEC_PER_MSEC),
                   dispatch_get_main_queue(), ^{
                     if (ticket == k->pending) {
                         saveNow(*k);
                     }
                   });
}

// The place as it's left, written now; the window isn't read again
static void letGo(Kept& kept) {
    ++kept.pending;
    observe(kept);
    saveNow(kept);
    kept.window = nil;
    for (id observer in kept.observers) {
        [[NSNotificationCenter defaultCenter] removeObserver:observer];
    }
    [kept.observers release];
    kept.observers = nil;
}

static void keep(Kept& kept, void* nativeWindow) {
    Kept* const k = &kept;
    kept.window = static_cast<NSWindow*>(nativeWindow);
    kept.observers = [[NSMutableArray alloc] init];
    observe(kept);
    for (NSNotificationName name in
         @[ NSWindowDidMoveNotification, NSWindowDidResizeNotification ]) {
        id observer = [[NSNotificationCenter defaultCenter]
            addObserverForName:name
                        object:kept.window
                         queue:nil
                    usingBlock:^(NSNotification*) {
                      // Read on the main queue, which runs only in the common run loop modes: a
                      // zoom's animation posts its frames in a mode of its own, each one neither
                      // the normal frame nor zoomed, and the read then sees the end
                      dispatch_async(dispatch_get_main_queue(), ^{
                        if (k->window) {
                            observe(*k);
                            scheduleSave(*k);
                        }
                      });
                    }];
        [kept.observers addObject:observer];
    }
}

void install(webview::webview& w) {
    auto handle = w.window();
    if (!handle.ok() || !handle.value()) {
        return;
    }
    keep(mainWindow, handle.value());
    NSNotificationCenter* center = [NSNotificationCenter defaultCenter];
    // The window's close, ⌘Q and a logout (the app quits without closing its windows)
    [center addObserverForName:NSWindowWillCloseNotification
                        object:mainWindow.window
                         queue:nil
                    usingBlock:^(NSNotification*) {
                      if (mainWindow.window) {
                          letGo(mainWindow);
                      }
                    }];
    [center addObserverForName:NSApplicationWillTerminateNotification
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification*) {
                      quitting();
                      for (Kept* kept : allKept()) {
                          if (kept->window) {
                              letGo(*kept);
                          }
                      }
                    }];
}

void prepareSidebar(Tool tool, webview::new_window_t& frame) {
    const CGFloat height = primaryHeight();
    const NSRect size = [NSWindow
        frameRectForContentRect:NSMakeRect(0, 0, WindowPlacement::kSidebarWidth,
                                           WindowPlacement::kSidebarHeight)
                      styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                                NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable];
    const auto placement = placeSidebar(
        tool, monitors(height), 0,
        mainWindow.window ? toLogical(mainWindow.window.frame, height) : Rect{},
        {0, 0, size.size.width, size.size.height});
    if (placement.monitor >= 0) {
        apply(keptOf(tool), frame, placement, height);
    }
}

void installSidebar(Tool tool, void* nativeWindow) {
    sidebarInstalled(tool);
    keep(keptOf(tool), nativeWindow);
    scheduleSave(keptOf(tool));
}

void sidebarGone(Tool tool, bool closedByUser) {
    Kept& kept = keptOf(tool);
    if (!kept.window) {
        return;
    }
    sidebarLeft(tool, closedByUser);
    letGo(kept);
}

#elif defined(__linux__)

static bool isWayland(GdkDisplay* display) {
    return display && std::strcmp(G_OBJECT_TYPE_NAME(display), "GdkWaylandDisplay") == 0;
}

static Monitor describe(GdkMonitor* monitor) {
    GdkRectangle area{};
    gdk_monitor_get_workarea(monitor, &area);
    Monitor result;
    result.work = {static_cast<double>(area.x), static_cast<double>(area.y),
                   static_cast<double>(area.width), static_cast<double>(area.height)};
    result.scale = gdk_monitor_get_scale_factor(monitor);
    return result;
}

static bool wayland = false;

static std::vector<Monitor> monitors(GdkDisplay* display, int& primary) {
    std::vector<Monitor> result;
    primary = -1;
    GdkMonitor* primaryMonitor = gdk_display_get_primary_monitor(display);
    const int count = gdk_display_get_n_monitors(display);
    for (int i = 0; i < count; ++i) {
        GdkMonitor* monitor = gdk_display_get_monitor(display, i);
        result.push_back(describe(monitor));
        if (monitor == primaryMonitor) primary = i;
    }
    return result;
}

// A window whose place is kept
struct Kept {
    const char* role;
    GtkWidget* window = nullptr;
    // Its record, its normal bounds kept while it's maximized (GTK has no restored size)
    WindowPlacement::Tracker tracker;
    guint pending = 0;
    guint reading = 0;
    // When it was first read on the screen, 0 before
    gint64 seenAt = 0;

    explicit Kept(const char* name) : role(name) {}
};
static Kept mainWindow{MAIN_ROLE};
// By tool
static Kept sidebarWindows[] = {Kept{sidebarRole(Tool::BitsMixer)}, Kept{sidebarRole(Tool::Words)}};

static Kept& keptOf(Tool tool) {
    return sidebarWindows[static_cast<std::size_t>(tool)];
}

static std::vector<Kept*> allKept() {
    std::vector<Kept*> all{&mainWindow};
    for (Kept& kept : sidebarWindows) all.push_back(&kept);
    return all;
}

template <typename Frame>
static void apply(Kept& kept, Frame& frame, const WindowPlacement::Placement& placement) {
    kept.tracker.start(placement.bounds, !wayland);
    fillFrame(frame, placement.bounds, placement.maximized);
    frame.has_position = !wayland && placement.monitor >= 0;
}

void prepare(int defaultWidth, int defaultHeight) {
    takeOpenAtLastQuit();
    if (!gtk_init_check(nullptr, nullptr)) {
        return;
    }
    GdkDisplay* display = gdk_display_get_default();
    if (!display) {
        return;
    }
    wayland = isWayland(display);
    int primary = -1;
    const auto logical = monitors(display, primary);
    for (size_t i = 0; i < logical.size(); ++i) {
        const auto& m = logical[i];
        fmtprintln("[Window] Monitor {}: work area {:.2f},{:.2f} {:.2f}x{:.2f}, scale {:.2f}{}", i,
                   m.work.x, m.work.y, m.work.width, m.work.height, m.scale,
                   static_cast<int>(i) == primary ? " (primary)" : "");
    }
    fmtprintln("[Window] Session: {}", wayland ? "Wayland (size only)" : "X11");

    const auto saved = readSaved(MAIN_ROLE);
    const auto placement = WindowPlacement::placeWindow(
        saved, logical, primary,
        Rect{0, 0, static_cast<double>(defaultWidth), static_cast<double>(defaultHeight)});
    logPlacement(MAIN_ROLE, saved, placement);
    apply(mainWindow, webview::early_window(), placement);
}

// Tiled to an edge or a corner: GTK 3.22.23 added a flag per edge, and some compositors send only
// those
static bool isTiled(GdkWindowState state) {
    GdkWindowState tiled = GDK_WINDOW_STATE_TILED;
#if GTK_CHECK_VERSION(3, 22, 23)
    tiled = static_cast<GdkWindowState>(tiled | GDK_WINDOW_STATE_TOP_TILED |
                                        GDK_WINDOW_STATE_RIGHT_TILED |
                                        GDK_WINDOW_STATE_BOTTOM_TILED |
                                        GDK_WINDOW_STATE_LEFT_TILED);
#endif
    return (state & tiled) != 0;
}

// The window manager tells a new window's frame a moment after it's on the screen, and a window that
// opens maximized can be read before that. After this long it's one that never tells it
constexpr gint64 kFrameWaitUs = 2 * G_USEC_PER_SEC;

// The place of the frame's corner that the window manager gives `gtk_window_move`: the client's less
// the frame's extents. False while they may still come (`settled` is false then). GTK's own
// `gtk_window_get_position` reads them only where it finds the window manager's list of hints, else
// it takes the parent window, which can hold a shadow too
static bool framePosition(GtkWidget* window, GdkWindow* gdkWindow, bool settled, int& x, int& y) {
    guchar* data = nullptr;
    gint format = 0, length = 0;
    const bool read =
        gdk_property_get(gdkWindow, gdk_atom_intern_static_string("_NET_FRAME_EXTENTS"),
                         gdk_atom_intern_static_string("CARDINAL"), 0, 4 * 4, FALSE, nullptr,
                         &format, &length, &data);
    // Left, right, top, bottom: each 32 bits, given as a long
    const bool told = read && format == 32 && length == static_cast<gint>(4 * sizeof(long));
    if (told) {
        const auto* extents = reinterpret_cast<const long*>(data);
        const int scale = gdk_window_get_scale_factor(gdkWindow);
        gdk_window_get_origin(gdkWindow, &x, &y);
        x -= static_cast<int>(extents[0]) / scale;
        y -= static_cast<int>(extents[2]) / scale;
    } else if (settled) {
        gtk_window_get_position(GTK_WINDOW(window), &x, &y);
    }
    g_free(data);
    return told || settled;
}

// The window as it is now, into the record. Only while it's mapped: GTK gives an unmapped
// window's requested place and size, not the window's (a window being destroyed is unmapped
// first)
static void observe(Kept& kept) {
    GtkWidget* window = kept.window;
    GdkWindow* gdkWindow = window ? gtk_widget_get_window(window) : nullptr;
    if (!gdkWindow || !gtk_widget_get_mapped(window)) {
        return;
    }
    using WindowPlacement::WindowState;
    const GdkWindowState gdkState = gdk_window_get_state(gdkWindow);
    const WindowState state = (gdkState & GDK_WINDOW_STATE_ICONIFIED)    ? WindowState::Minimized
                              : (gdkState & GDK_WINDOW_STATE_FULLSCREEN) ? WindowState::FullScreen
                              : (gdkState & GDK_WINDOW_STATE_MAXIMIZED) ? WindowState::Maximized
                              : isTiled(gdkState)                       ? WindowState::Tiled
                                                                         : WindowState::Normal;
    int x = 0, y = 0, width = 0, height = 0;
    gtk_window_get_size(GTK_WINDOW(window), &width, &height);
    if (!wayland) {
        const gint64 now = g_get_monotonic_time();
        if (!kept.seenAt) {
            kept.seenAt = now;
        }
        if (!framePosition(window, gdkWindow, now - kept.seenAt >= kFrameWaitUs, x, y)) {
            return;
        }
    }
    std::optional<Monitor> monitor;
    if (GdkDisplay* display = gtk_widget_get_display(window)) {
        if (GdkMonitor* on = gdk_display_get_monitor_at_window(display, gdkWindow)) {
            monitor = describe(on);
        }
    }
    kept.tracker.observe(state,
                         {static_cast<double>(x), static_cast<double>(y),
                          static_cast<double>(width), static_cast<double>(height)},
                         monitor);
}

static void saveNow(const Kept& kept) {
    if (kept.tracker.record()) {
        write(kept.role, withOpen(kept.role, *kept.tracker.record()));
    }
}

static gboolean onSaveTimer(gpointer data) {
    Kept& kept = *static_cast<Kept*>(data);
    kept.pending = 0;
    saveNow(kept);
    return G_SOURCE_REMOVE;
}

// Read once the events at hand are handled: a maximize's configure and its state change come
// apart, and the read between them would take the maximized size for the normal one
static gboolean onRead(gpointer data) {
    Kept& kept = *static_cast<Kept*>(data);
    kept.reading = 0;
    observe(kept);
    if (kept.pending) {
        g_source_remove(kept.pending);
    }
    kept.pending = g_timeout_add(SAVE_DELAY_MS, onSaveTimer, data);
    return G_SOURCE_REMOVE;
}

// Read at once, then written once moves and resizes settle
static gboolean onWindowEvent(GtkWidget*, GdkEvent*, gpointer data) {
    Kept& kept = *static_cast<Kept*>(data);
    if (!kept.reading) {
        kept.reading = g_idle_add(onRead, data);
    }
    return FALSE;
}

// A save that's due, written now
static void flush(Kept& kept) {
    if (kept.reading) {
        g_source_remove(kept.reading);
        kept.reading = 0;
    }
    if (kept.pending) {
        g_source_remove(kept.pending);
        kept.pending = 0;
    }
    observe(kept);
    saveNow(kept);
}

static void keep(Kept& kept, void* nativeWindow) {
    kept.seenAt = 0;
    kept.window = static_cast<GtkWidget*>(nativeWindow);
    g_signal_connect(kept.window, "configure-event", G_CALLBACK(onWindowEvent), &kept);
    g_signal_connect(kept.window, "window-state-event", G_CALLBACK(onWindowEvent), &kept);
}

void install(webview::webview& w) {
    auto handle = w.window();
    if (!handle.ok() || !handle.value()) {
        return;
    }
    keep(mainWindow, handle.value());
    // Every close asks here first (connected before WindowClose's, which may stop the emission). The
    // sidebars' windows never get here: the fork's own handler stops its emission, and sidebarGone
    // writes its place
    g_signal_connect(mainWindow.window, "delete-event",
                     G_CALLBACK(+[](GtkWidget*, GdkEvent*, gpointer) -> gboolean {
                         flush(mainWindow);
                         return FALSE;
                     }),
                     nullptr);
    // A window destroyed without a close: a save that's due is written. The window can't be read
    // any more (it's unmapped first), so the record is the one the last read gave
    g_signal_connect(mainWindow.window, "destroy", G_CALLBACK(+[](GtkWidget*, gpointer) {
                         if (mainWindow.reading || mainWindow.pending) {
                             flush(mainWindow);
                         }
                         mainWindow.window = nullptr;
                     }),
                     nullptr);
    // A logoff ends the process without a close: the places as they're left
    SessionEnd::install([] {
        quitting();
        for (Kept* kept : allKept()) {
            if (kept->window) {
                flush(*kept);
            }
        }
    });
}

void prepareSidebar(Tool tool, webview::new_window_t& frame) {
    GdkDisplay* display = gdk_display_get_default();
    if (!display) {
        return;
    }
    int primary = -1;
    const auto logical = monitors(display, primary);
    // GTK's sizes are the content's: beside the main window, both count with the main one's frame,
    // which is then taken off
    Rect main;
    double extraWidth = 0, extraHeight = 0;
    GdkWindow* gdkWindow = mainWindow.window ? gtk_widget_get_window(mainWindow.window) : nullptr;
    if (gdkWindow && !wayland) {
        GdkRectangle outer{};
        int width = 0, height = 0;
        gdk_window_get_frame_extents(gdkWindow, &outer);
        gtk_window_get_size(GTK_WINDOW(mainWindow.window), &width, &height);
        main = {static_cast<double>(outer.x), static_cast<double>(outer.y),
                static_cast<double>(outer.width), static_cast<double>(outer.height)};
        extraWidth = std::max(0, outer.width - width);
        extraHeight = std::max(0, outer.height - height);
    }
    const bool first = !readSaved(sidebarRole(tool));
    auto placement = placeSidebar(tool, logical, primary, main,
                                  {0, 0, WindowPlacement::kSidebarWidth + extraWidth,
                                   WindowPlacement::kSidebarHeight + extraHeight});
    if (first) {
        placement.bounds.width -= extraWidth;
        placement.bounds.height -= extraHeight;
    }
    apply(keptOf(tool), frame, placement);
}

void installSidebar(Tool tool, void* nativeWindow) {
    sidebarInstalled(tool);
    keep(keptOf(tool), nativeWindow);
}

void sidebarGone(Tool tool, bool closedByUser) {
    Kept& kept = keptOf(tool);
    if (!kept.window) {
        return;
    }
    sidebarLeft(tool, closedByUser);
    flush(kept);
    kept.window = nullptr;
}

#else

void prepare(int, int) {}
void install(webview::webview&) {}
void prepareSidebar(Tool, webview::new_window_t&) {}
void installSidebar(Tool, void*) {}
void sidebarGone(Tool, bool) {}

#endif

} // namespace WindowGeometry
