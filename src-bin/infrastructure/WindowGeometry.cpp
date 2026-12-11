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

// The normal frame the window was given, kept while it's zoomed (AppKit has no restored frame)
static NSRect normalFrame = NSZeroRect;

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
    normalFrame = toFrame(placement.bounds, height);
    auto& early = webview::early_window();
    early.has_frame = true;
    early.frame_x = static_cast<int>(std::lround(normalFrame.origin.x));
    early.frame_y = static_cast<int>(std::lround(normalFrame.origin.y));
    early.frame_width = static_cast<int>(std::lround(normalFrame.size.width));
    early.frame_height = static_cast<int>(std::lround(normalFrame.size.height));
    early.maximized = placement.maximized;
}

static NSWindow* window = nil;
static unsigned long long pending = 0;
// The record last taken from the window, written again at a close while it can't be read
static std::optional<Saved> last;

static void take() {
    if (!window || window.miniaturized || (window.styleMask & NSWindowStyleMaskFullScreen) != 0) {
        return;
    }
    const bool zoomed = window.zoomed;
    if (!zoomed) {
        normalFrame = window.frame;
    }
    const CGFloat height = primaryHeight();
    NSScreen* screen = window.screen ?: [NSScreen mainScreen];
    // The screen the normal frame is on most
    CGFloat best = 0;
    for (NSScreen* candidate in [NSScreen screens]) {
        const NSRect overlap = NSIntersectionRect(candidate.visibleFrame, normalFrame);
        const CGFloat area = overlap.size.width * overlap.size.height;
        if (area > best) {
            best = area;
            screen = candidate;
        }
    }
    Saved saved;
    saved.bounds = toLogical(normalFrame, height);
    saved.maximized = zoomed;
    if (screen) {
        saved.monitor = describe(screen, height);
    }
    last = saved;
}

static void saveNow() {
    take();
    if (last) {
        write(*last);
    }
}

// Saved once moves and resizes settle; never while minimized
static void scheduleSave() {
    const unsigned long long ticket = ++pending;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)SAVE_DELAY_MS * NSEC_PER_MSEC),
                   dispatch_get_main_queue(), ^{
                     if (ticket == pending && window && !window.miniaturized) {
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
    take();
    NSNotificationCenter* center = [NSNotificationCenter defaultCenter];
    for (NSNotificationName name in
         @[ NSWindowDidMoveNotification, NSWindowDidResizeNotification ]) {
        [center addObserverForName:name
                            object:window
                             queue:nil
                        usingBlock:^(NSNotification*) {
                          scheduleSave();
                        }];
    }
    // The window's close, and ⌘Q (the app quits without closing it)
    [center addObserverForName:NSWindowWillCloseNotification
                        object:window
                         queue:nil
                    usingBlock:^(NSNotification*) {
                      ++pending;
                      saveNow();
                      window = nil;
                    }];
    [center addObserverForName:NSApplicationWillTerminateNotification
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification*) {
                      ++pending;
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

// The normal bounds the window was given, kept while it's maximized (GTK has no restored size)
static Rect normalBounds;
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
    normalBounds = placement.bounds;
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
static std::optional<Saved> last;

static GdkWindowState windowState() {
    GdkWindow* gdkWindow = window ? gtk_widget_get_window(window) : nullptr;
    return gdkWindow ? gdk_window_get_state(gdkWindow) : static_cast<GdkWindowState>(0);
}

// Read when it has settled, so a maximize's configure isn't taken for the normal size
static void take() {
    if (!window) {
        return;
    }
    const GdkWindowState state = windowState();
    if (state & (GDK_WINDOW_STATE_ICONIFIED | GDK_WINDOW_STATE_FULLSCREEN)) {
        return;
    }
    const bool maximized = (state & GDK_WINDOW_STATE_MAXIMIZED) != 0;
    if (!maximized) {
        int x = 0, y = 0, width = 0, height = 0;
        gtk_window_get_size(GTK_WINDOW(window), &width, &height);
        if (!wayland) {
            gtk_window_get_position(GTK_WINDOW(window), &x, &y);
        }
        normalBounds = {static_cast<double>(x), static_cast<double>(y), static_cast<double>(width),
                        static_cast<double>(height)};
    }
    Saved saved;
    saved.bounds = normalBounds;
    saved.hasPosition = !wayland;
    saved.maximized = maximized;
    GdkWindow* gdkWindow = gtk_widget_get_window(window);
    GdkDisplay* display = gtk_widget_get_display(window);
    if (gdkWindow && display) {
        if (GdkMonitor* monitor = gdk_display_get_monitor_at_window(display, gdkWindow)) {
            saved.monitor = describe(monitor);
        }
    }
    last = saved;
}

static void saveNow() {
    take();
    if (last) {
        write(*last);
    }
}

static gboolean onSaveTimer(gpointer) {
    pending = 0;
    if (!(windowState() & GDK_WINDOW_STATE_ICONIFIED)) {
        saveNow();
    }
    return G_SOURCE_REMOVE;
}

// Saved once moves and resizes settle; never while minimized
static void scheduleSave() {
    if (pending) {
        g_source_remove(pending);
    }
    pending = g_timeout_add(SAVE_DELAY_MS, onSaveTimer, nullptr);
}

void install(webview::webview& w) {
    auto handle = w.window();
    if (!handle.ok() || !handle.value()) {
        return;
    }
    window = static_cast<GtkWidget*>(handle.value());
    g_signal_connect(window, "configure-event",
                     G_CALLBACK(+[](GtkWidget*, GdkEvent*, gpointer) -> gboolean {
                         scheduleSave();
                         return FALSE;
                     }),
                     nullptr);
    g_signal_connect(window, "window-state-event",
                     G_CALLBACK(+[](GtkWidget*, GdkEvent*, gpointer) -> gboolean {
                         scheduleSave();
                         return FALSE;
                     }),
                     nullptr);
    // Every close asks here first (connected before WindowClose's, which may stop the emission)
    g_signal_connect(window, "delete-event",
                     G_CALLBACK(+[](GtkWidget*, GdkEvent*, gpointer) -> gboolean {
                         if (pending) {
                             g_source_remove(pending);
                             pending = 0;
                         }
                         saveNow();
                         return FALSE;
                     }),
                     nullptr);
    g_signal_connect(window, "destroy", G_CALLBACK(+[](GtkWidget*, gpointer) {
                         if (pending) {
                             g_source_remove(pending);
                             pending = 0;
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
