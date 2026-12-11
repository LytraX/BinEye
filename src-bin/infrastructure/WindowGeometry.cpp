// httplib.h (through HostStorage.h) before webview.h: on Linux GTK brings X11's `Success` macro,
// which breaks httplib's Error::Success
#include "HostStorage.h"
#include "WindowGeometry.h"
#include "AtomicFile.h"
#include "Console.h"
#include "WindowPlacement.h"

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

static void write(const Saved& saved) {
    const std::string current = readFileText();
    const std::string text = WindowPlacement::withRecord(current, MAIN_ROLE, saved);
    // An unchanged place isn't written again
    if (text == current) {
        return;
    }
    std::error_code error;
    fs::create_directories(HostStorage::directory(), error);
    std::string reason;
    if (!AtomicFile::write(filePath(), text, &reason)) {
        fmtprint("[Window] The window's place couldn't be saved: {}\n", reason);
    }
}

static std::optional<Saved> readSaved() {
    return WindowPlacement::parseRecord(readFileText(), MAIN_ROLE);
}

static void logPlacement(const std::optional<Saved>& saved,
                         const WindowPlacement::Placement& placement) {
    fmtprint("[Window] {} at {:.2f},{:.2f} {:.2f}x{:.2f}{} (monitor {})\n",
             !saved               ? "Default place"
             : placement.restored ? "Restored"
                                  : "Moved into reach",
             placement.bounds.x, placement.bounds.y, placement.bounds.width,
             placement.bounds.height, placement.maximized ? ", maximized" : "", placement.monitor);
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

void prepare(int defaultWidth, int defaultHeight) {
    // Monitors in pixels and their own DPIs: the process is per-monitor aware before it asks (the
    // webview asks the same again; a second call is refused harmlessly)
    webview::detail::enable_dpi_awareness();

    const auto found = monitors();
    std::vector<Monitor> logical;
    int primary = -1;
    for (size_t i = 0; i < found.size(); ++i) {
        logical.push_back(found[i].logical);
        if (found[i].primary) primary = static_cast<int>(i);
        fmtprint("[Window] Monitor {}: work area {:.2f},{:.2f} {:.2f}x{:.2f}, scale {:.2f}{}\n", i,
                 found[i].logical.work.x, found[i].logical.work.y, found[i].logical.work.width,
                 found[i].logical.work.height, found[i].logical.scale,
                 found[i].primary ? " (primary)" : "");
    }

    // A first start's frame for its content size, in DIPs
    RECT frame{0, 0, defaultWidth, defaultHeight};
    AdjustWindowRectExForDpi(&frame, WS_OVERLAPPEDWINDOW, FALSE, 0, 96);
    const Rect defaultFrame{0, 0, static_cast<double>(frame.right - frame.left),
                            static_cast<double>(frame.bottom - frame.top)};

    const auto saved = readSaved();
    const auto placement = WindowPlacement::placeWindow(saved, logical, primary, defaultFrame);
    logPlacement(saved, placement);
    if (placement.monitor < 0) {
        return;
    }
    const WinMonitor& target = found[placement.monitor];
    const double scale = target.logical.scale;
    const LONG left = toPixels(placement.bounds.x, target.origin.x, scale);
    const LONG top = toPixels(placement.bounds.y, target.origin.y, scale);

    auto& early = webview::early_window();
    early.has_frame = true;
    early.frame_x = left;
    early.frame_y = top;
    early.frame_width = static_cast<int>(std::lround(placement.bounds.width * scale));
    early.frame_height = static_cast<int>(std::lround(placement.bounds.height * scale));
    early.maximized = placement.maximized;
}

static HWND window = nullptr;
static WNDPROC originalProc = nullptr;
static constexpr UINT_PTR SAVE_TIMER_ID = 0xB1F;

// The normal bounds (GetWindowPlacement's, so a maximized or minimized window gives the size it
// returns to) and the monitor they're on, in logical units
static void save() {
    WINDOWPLACEMENT placement{};
    placement.length = sizeof(placement);
    if (!window || !GetWindowPlacement(window, &placement)) {
        return;
    }
    // rcNormalPosition is in workspace coordinates: relative to the work area of the monitor it's
    // on, where the screen's are relative to the monitor
    RECT normal = placement.rcNormalPosition;
    HMONITOR handle = MonitorFromRect(&normal, MONITOR_DEFAULTTONEAREST);
    MONITORINFO info{};
    info.cbSize = sizeof(info);
    GetMonitorInfoW(handle, &info);
    OffsetRect(&normal, info.rcWork.left - info.rcMonitor.left,
               info.rcWork.top - info.rcMonitor.top);
    handle = MonitorFromRect(&normal, MONITOR_DEFAULTTONEAREST);
    const WinMonitor monitor = describe(handle);
    const double scale = monitor.logical.scale;

    Saved saved;
    saved.bounds = {toLogical(normal.left, monitor.origin.x, scale),
                    toLogical(normal.top, monitor.origin.y, scale),
                    (normal.right - normal.left) / scale, (normal.bottom - normal.top) / scale};
    saved.maximized =
        placement.showCmd == SW_SHOWMAXIMIZED ||
        (placement.showCmd == SW_SHOWMINIMIZED && (placement.flags & WPF_RESTORETOMAXIMIZED) != 0);
    saved.monitor = monitor.logical;
    write(saved);
}

static LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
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
                save();
            }
            return 0;
        }
        break;
    case WM_CLOSE:
        // The close that goes through (WindowClose asks the page first): the place as it's left
        KillTimer(hwnd, SAVE_TIMER_ID);
        save();
        break;
    case WM_ENDSESSION:
        // A logoff or shutdown ends the process without a close: the place as it's left, before
        // returning
        if (wp) {
            KillTimer(hwnd, SAVE_TIMER_ID);
            save();
        }
        break;
    default:
        break;
    }
    return CallWindowProcW(originalProc, hwnd, msg, wp, lp);
}

void install(webview::webview& w) {
    auto handle = w.window();
    if (!handle.ok() || !handle.value()) {
        return;
    }
    window = static_cast<HWND>(handle.value());
    originalProc = reinterpret_cast<WNDPROC>(
        SetWindowLongPtrW(window, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(windowProc)));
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

// The window's record, its normal frame kept while it's zoomed (AppKit has no restored frame)
static WindowPlacement::Tracker tracker;

void prepare(int defaultWidth, int defaultHeight) {
    [NSApplication sharedApplication];
    const CGFloat height = primaryHeight();
    std::vector<Monitor> logical;
    for (NSScreen* screen in [NSScreen screens]) {
        logical.push_back(describe(screen, height));
        const auto& m = logical.back();
        fmtprint("[Window] Monitor {}: work area {:.2f},{:.2f} {:.2f}x{:.2f}, scale {:.2f}\n",
                 logical.size() - 1, m.work.x, m.work.y, m.work.width, m.work.height, m.scale);
    }
    const auto saved = readSaved();
    // The default is the frame's size (as the webview's set_size gives it)
    const auto placement = WindowPlacement::placeWindow(
        saved, logical, 0,
        Rect{0, 0, static_cast<double>(defaultWidth), static_cast<double>(defaultHeight)});
    logPlacement(saved, placement);
    if (placement.monitor < 0) {
        return;
    }
    tracker.start(placement.bounds, true);
    const NSRect frame = toFrame(placement.bounds, height);
    auto& early = webview::early_window();
    early.has_frame = true;
    early.frame_x = static_cast<int>(std::lround(frame.origin.x));
    early.frame_y = static_cast<int>(std::lround(frame.origin.y));
    early.frame_width = static_cast<int>(std::lround(frame.size.width));
    early.frame_height = static_cast<int>(std::lround(frame.size.height));
    early.maximized = placement.maximized;
}

static NSWindow* window = nil;
static unsigned long long pending = 0;

// The window as it is now, into the record
static void observe() {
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
    tracker.observe(state, toLogical(window.frame, height), monitor);
}

static void saveNow() {
    if (tracker.record()) {
        write(*tracker.record());
    }
}

// Written once moves and resizes settle
static void scheduleSave() {
    const unsigned long long ticket = ++pending;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)SAVE_DELAY_MS * NSEC_PER_MSEC),
                   dispatch_get_main_queue(), ^{
                     if (ticket == pending) {
                         saveNow();
                     }
                   });
}

void install(webview::webview& w) {
    auto handle = w.window();
    if (!handle.ok() || !handle.value()) {
        return;
    }
    window = static_cast<NSWindow*>(handle.value());
    observe();
    NSNotificationCenter* center = [NSNotificationCenter defaultCenter];
    for (NSNotificationName name in
         @[ NSWindowDidMoveNotification, NSWindowDidResizeNotification ]) {
        [center addObserverForName:name
                            object:window
                             queue:nil
                        usingBlock:^(NSNotification*) {
                          // Read on the main queue, which runs only in the common run loop modes:
                          // a zoom's animation posts its frames in a mode of its own, each one
                          // neither the normal frame nor zoomed, and the read then sees the end
                          dispatch_async(dispatch_get_main_queue(), ^{
                            observe();
                            scheduleSave();
                          });
                        }];
    }
    // The window's close, ⌘Q and a logout (the app quits without closing the window)
    [center addObserverForName:NSWindowWillCloseNotification
                        object:window
                         queue:nil
                    usingBlock:^(NSNotification*) {
                      ++pending;
                      observe();
                      saveNow();
                      window = nil;
                    }];
    [center addObserverForName:NSApplicationWillTerminateNotification
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification*) {
                      ++pending;
                      observe();
                      saveNow();
                    }];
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

// The window's record, its normal bounds kept while it's maximized (GTK has no restored size)
static WindowPlacement::Tracker tracker;
static bool wayland = false;

void prepare(int defaultWidth, int defaultHeight) {
    if (!gtk_init_check(nullptr, nullptr)) {
        return;
    }
    GdkDisplay* display = gdk_display_get_default();
    if (!display) {
        return;
    }
    wayland = isWayland(display);
    std::vector<Monitor> logical;
    int primary = -1;
    GdkMonitor* primaryMonitor = gdk_display_get_primary_monitor(display);
    const int count = gdk_display_get_n_monitors(display);
    for (int i = 0; i < count; ++i) {
        GdkMonitor* monitor = gdk_display_get_monitor(display, i);
        logical.push_back(describe(monitor));
        if (monitor == primaryMonitor) primary = i;
        const auto& m = logical.back();
        fmtprint("[Window] Monitor {}: work area {:.2f},{:.2f} {:.2f}x{:.2f}, scale {:.2f}{}\n", i,
                 m.work.x, m.work.y, m.work.width, m.work.height, m.scale,
                 monitor == primaryMonitor ? " (primary)" : "");
    }
    fmtprint("[Window] Session: {}\n", wayland ? "Wayland (size only)" : "X11");

    auto saved = readSaved();
    const auto placement = WindowPlacement::placeWindow(
        saved, logical, primary,
        Rect{0, 0, static_cast<double>(defaultWidth), static_cast<double>(defaultHeight)});
    logPlacement(saved, placement);
    tracker.start(placement.bounds, !wayland);
    auto& early = webview::early_window();
    early.has_frame = true;
    early.has_position = !wayland && placement.monitor >= 0;
    early.frame_x = static_cast<int>(std::lround(placement.bounds.x));
    early.frame_y = static_cast<int>(std::lround(placement.bounds.y));
    early.frame_width = static_cast<int>(std::lround(placement.bounds.width));
    early.frame_height = static_cast<int>(std::lround(placement.bounds.height));
    early.maximized = placement.maximized;
}

static GtkWidget* window = nullptr;
static guint pending = 0;
static guint reading = 0;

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

// The window as it is now, into the record. Only while it's mapped: GTK gives an unmapped
// window's requested place and size, not the window's (a window being destroyed is unmapped
// first)
static void observe() {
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
        gtk_window_get_position(GTK_WINDOW(window), &x, &y);
    }
    std::optional<Monitor> monitor;
    if (GdkDisplay* display = gtk_widget_get_display(window)) {
        if (GdkMonitor* on = gdk_display_get_monitor_at_window(display, gdkWindow)) {
            monitor = describe(on);
        }
    }
    tracker.observe(state,
                    {static_cast<double>(x), static_cast<double>(y), static_cast<double>(width),
                     static_cast<double>(height)},
                    monitor);
}

static void saveNow() {
    if (tracker.record()) {
        write(*tracker.record());
    }
}

static gboolean onSaveTimer(gpointer) {
    pending = 0;
    saveNow();
    return G_SOURCE_REMOVE;
}

// Read once the events at hand are handled: a maximize's configure and its state change come
// apart, and the read between them would take the maximized size for the normal one
static gboolean onRead(gpointer) {
    reading = 0;
    observe();
    if (pending) {
        g_source_remove(pending);
    }
    pending = g_timeout_add(SAVE_DELAY_MS, onSaveTimer, nullptr);
    return G_SOURCE_REMOVE;
}

// Read at once, then written once moves and resizes settle
static void scheduleRead() {
    if (!reading) {
        reading = g_idle_add(onRead, nullptr);
    }
}

// A save that's due, written now
static void flush() {
    if (reading) {
        g_source_remove(reading);
        reading = 0;
    }
    if (pending) {
        g_source_remove(pending);
        pending = 0;
    }
    observe();
    saveNow();
}

void install(webview::webview& w) {
    auto handle = w.window();
    if (!handle.ok() || !handle.value()) {
        return;
    }
    window = static_cast<GtkWidget*>(handle.value());
    g_signal_connect(window, "configure-event",
                     G_CALLBACK(+[](GtkWidget*, GdkEvent*, gpointer) -> gboolean {
                         scheduleRead();
                         return FALSE;
                     }),
                     nullptr);
    g_signal_connect(window, "window-state-event",
                     G_CALLBACK(+[](GtkWidget*, GdkEvent*, gpointer) -> gboolean {
                         scheduleRead();
                         return FALSE;
                     }),
                     nullptr);
    // Every close asks here first (connected before WindowClose's, which may stop the emission)
    g_signal_connect(window, "delete-event",
                     G_CALLBACK(+[](GtkWidget*, GdkEvent*, gpointer) -> gboolean {
                         flush();
                         return FALSE;
                     }),
                     nullptr);
    // A window destroyed without a close: a save that's due is written. The window can't be read
    // any more (it's unmapped first), so the record is the one the last read gave
    g_signal_connect(window, "destroy", G_CALLBACK(+[](GtkWidget*, gpointer) {
                         if (reading || pending) {
                             flush();
                         }
                         window = nullptr;
                     }),
                     nullptr);
}

#else

void prepare(int, int) {}
void install(webview::webview&) {}

#endif

} // namespace WindowGeometry
