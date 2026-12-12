// httplib.h (through HostStorage.h) before webview.h: on Linux GTK brings X11's `Success` macro,
// which breaks httplib's Error::Success
#include "HostStorage.h"
#include "SidebarWindow.h"
#include "Console.h"
#include "IconManager.h"
#include "WindowGeometry.h"
#include "../utils/BindingGuard.h"

#include <algorithm>
#include <cctype>

#ifdef _WIN32
#include <windows.h>
#elif defined(__APPLE__)
// Objective-C++ on macOS (CMakeLists.txt)
#import <AppKit/AppKit.h>
#elif defined(__linux__)
#include <gtk/gtk.h>
#endif

namespace SidebarWindow {

static void* mainWindow = nullptr;
static void* sidebarWindow = nullptr;

// The address's parts that decide: what's before its path (in lower case), the path, the fragment
struct Address {
    std::string origin;
    std::string path;
    std::string fragment;
};

static Address parseAddress(const std::string& url) {
    Address result;
    std::string rest = url;
    if (const auto hash = rest.find('#'); hash != std::string::npos) {
        result.fragment = rest.substr(hash + 1);
        rest.resize(hash);
    }
    if (const auto query = rest.find('?'); query != std::string::npos) {
        rest.resize(query);
    }
    const auto scheme = rest.find("://");
    const auto slash = scheme == std::string::npos ? scheme : rest.find('/', scheme + 3);
    result.origin = rest.substr(0, slash);
    result.path = slash == std::string::npos ? "/" : rest.substr(slash);
    std::transform(result.origin.begin(), result.origin.end(), result.origin.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return result;
}

void prepare(const std::string& appUrl, const std::string& title, unsigned int background) {
    const std::string origin = parseAddress(appUrl).origin;
    webview::new_window_hook() = [origin, title, background](const std::string& url,
                                                            webview::new_window_t& window) {
        const Address asked = parseAddress(url);
        if (asked.origin != origin || asked.path != PAGE_PATH) {
            return webview::new_window_action::platform_default;
        }
        if (sidebarWindow) {
            return webview::new_window_action::refuse;
        }
        window.title = title;
        window.has_background = true;
        window.background = background;
        window.activate = asked.fragment != QUIET_FRAGMENT;
        WindowGeometry::prepareSidebar(window);
        window.on_created = [](void* native) {
            sidebarWindow = native;
            IconManager::setIcon(native);
            WindowGeometry::installSidebar(native);
        };
        window.on_closed = [](bool byUser) {
            fmtprint("[Window] The sidebar's window closed{}\n", byUser ? " by the user" : "");
            WindowGeometry::sidebarGone(byUser);
            sidebarWindow = nullptr;
        };
        return webview::new_window_action::open;
    };
}

// To the front, restored if it's minimized, with the focus
static bool raise() {
    if (!sidebarWindow) {
        return false;
    }
#ifdef _WIN32
    HWND window = static_cast<HWND>(sidebarWindow);
    if (IsIconic(window)) {
        ShowWindow(window, SW_RESTORE);
    }
    SetForegroundWindow(window);
#elif defined(__APPLE__)
    NSWindow* window = static_cast<NSWindow*>(sidebarWindow);
    if (window.miniaturized) {
        [window deminiaturize:nil];
    }
    [NSApp activateIgnoringOtherApps:YES];
    [window makeKeyAndOrderFront:nil];
#elif defined(__linux__)
    // A window manager honours this only with a recent time, or it may only mark the window as wanting
    // attention. The page's request has none: GTK asks an X11 server for it, and on Wayland it's the
    // monotonic clock's, as the input events' times are
    GtkWindow* window = GTK_WINDOW(sidebarWindow);
    const bool wayland = g_strcmp0(G_OBJECT_TYPE_NAME(gtk_widget_get_display(GTK_WIDGET(window))),
                                   "GdkWaylandDisplay") == 0;
    gtk_window_present_with_time(
        window, wayland ? static_cast<guint32>(g_get_monotonic_time() / 1000) : GDK_CURRENT_TIME);
#endif
    return true;
}

void registerBindings(webview::webview& w) {
    if (auto window = w.window(); window.ok()) {
        mainWindow = window.value();
    }
    BindingGuard::bindGuarded(w, "raiseSidebarWindow", [](const std::string&) -> std::string {
        return raise() ? R"({"success":true})" : R"({"success":false})";
    });
    BindingGuard::bindGuarded(w, "sidebarWindowWasOpen", [](const std::string&) -> std::string {
        return WindowGeometry::sidebarWasOpen() ? R"({"success":true,"open":true})"
                                                : R"({"success":true,"open":false})";
    });
}

void* otherWindow(void* window) {
    return window == sidebarWindow ? mainWindow : sidebarWindow;
}

void* activeWindow() {
    if (!sidebarWindow) {
        return mainWindow;
    }
#ifdef _WIN32
    // The higher of the two: the one the user acted in, also when another app came to the front
    // before the page's request
    for (HWND at = GetTopWindow(nullptr); at; at = GetWindow(at, GW_HWNDNEXT)) {
        if (at == mainWindow || at == sidebarWindow) {
            return at;
        }
    }
    return mainWindow;
#elif defined(__APPLE__)
    for (NSWindow* at in [NSApp orderedWindows]) {
        if (at == mainWindow || at == sidebarWindow) {
            return at;
        }
    }
    return mainWindow;
#elif defined(__linux__)
    return gtk_window_is_active(GTK_WINDOW(sidebarWindow)) ? sidebarWindow : mainWindow;
#else
    return mainWindow;
#endif
}

} // namespace SidebarWindow
