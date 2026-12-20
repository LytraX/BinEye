// httplib.h (through HostStorage.h) before webview.h: on Linux GTK brings X11's `Success` macro,
// which breaks httplib's Error::Success
#include "HostStorage.h"
#include "SidebarWindow.h"
#include "SidebarRules.h"
#include "Console.h"
#include "IconManager.h"
#include "WindowFront.h"
#include "WindowGeometry.h"
#include "../utils/BindingGuard.h"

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

void prepare(const std::string& appUrl, const std::string& title, unsigned int background) {
    webview::new_window_hook() = [appUrl, title, background](const std::string& url,
                                                            webview::new_window_t& window) {
        using SidebarRules::Answer;
        const Answer answer = SidebarRules::answerTo(url, appUrl, sidebarWindow != nullptr);
        if (answer == Answer::Platform) {
            return webview::new_window_action::platform_default;
        }
        if (answer == Answer::Refuse) {
            return webview::new_window_action::refuse;
        }
        window.title = title;
        window.has_background = true;
        window.background = background;
        window.activate = answer != Answer::OpenQuietly;
        WindowGeometry::prepareSidebar(window);
        window.on_created = [](void* native) {
            sidebarWindow = native;
            IconManager::setIcon(native);
            WindowGeometry::installSidebar(native);
        };
        window.on_close_requested = [] { WindowGeometry::sidebarCloseAsked(); };
        window.on_closed = [](bool byUser) {
            fmtprintln("[Window] The sidebar's window closed{}", byUser ? " by the user" : "");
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
    WindowFront::raise(sidebarWindow);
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
