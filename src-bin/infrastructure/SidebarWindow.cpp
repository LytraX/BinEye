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

#include <algorithm>
#include <optional>

#ifdef _WIN32
#include <windows.h>
#elif defined(__APPLE__)
// Objective-C++ on macOS (CMakeLists.txt)
#import <AppKit/AppKit.h>
#elif defined(__linux__)
#include <gtk/gtk.h>
#endif

namespace SidebarWindow {

using SidebarRules::Tool;

static void* mainWindow = nullptr;
// By tool, null while it isn't open
static void* sidebarWindows[SidebarRules::TOOL_COUNT] = {};

static void*& windowOf(Tool tool) {
    return sidebarWindows[static_cast<std::size_t>(tool)];
}

// The app's open windows
static std::vector<void*> openWindows() {
    std::vector<void*> result{mainWindow};
    for (void* window : sidebarWindows) {
        if (window) result.push_back(window);
    }
    return result;
}

void prepare(const std::string& appUrl, const std::string& title, unsigned int background) {
    webview::new_window_hook() = [appUrl, title, background](const std::string& url,
                                                            webview::new_window_t& window) {
        using SidebarRules::Answer;
        const auto [answer, tool] = SidebarRules::answerTo(
            url, appUrl, [](Tool asked) { return windowOf(asked) != nullptr; });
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
        WindowGeometry::prepareSidebar(tool, window);
        // A structured binding can't be captured in C++17
        window.on_created = [whose = tool, quiet = !window.activate](void* native) {
            windowOf(whose) = native;
            if (quiet) WindowFront::stayInFront(mainWindow, native);
            IconManager::setIcon(native);
            WindowGeometry::installSidebar(whose, native);
        };
        window.on_close_requested = [whose = tool] { WindowGeometry::sidebarCloseAsked(whose); };
        window.on_closed = [whose = tool](bool byUser) {
            fmtprintln("[Window] The {} window closed{}", WindowGeometry::sidebarRole(whose),
                       byUser ? " by the user" : "");
            WindowGeometry::sidebarGone(whose, byUser);
            windowOf(whose) = nullptr;
        };
        return webview::new_window_action::open;
    };
}

// The tool a binding was called for
static std::optional<Tool> toolIn(const std::string& args) {
    const auto name = BindingGuard::firstText(args);
    return name ? SidebarRules::toolNamed(*name) : std::nullopt;
}

// To the front, restored if it's minimized, with the focus
static bool raise(std::optional<Tool> tool) {
    if (!tool || !windowOf(*tool)) {
        return false;
    }
    WindowFront::raise(windowOf(*tool));
    return true;
}

void registerBindings(webview::webview& w) {
    if (auto window = w.window(); window.ok()) {
        mainWindow = window.value();
    }
    BindingGuard::bindGuarded(w, "raiseSidebarWindow", [](const std::string& args) -> std::string {
        return raise(toolIn(args)) ? R"({"success":true})" : R"({"success":false})";
    });
    BindingGuard::bindGuarded(w, "sidebarWindowWasOpen", [](const std::string& args) -> std::string {
        const auto tool = toolIn(args);
        return tool && WindowGeometry::sidebarWasOpen(*tool) ? R"({"success":true,"open":true})"
                                                             : R"({"success":true,"open":false})";
    });
}

std::vector<void*> otherWindows(void* window) {
    std::vector<void*> result = openWindows();
    result.erase(std::remove(result.begin(), result.end(), window), result.end());
    return result;
}

void* activeWindow() {
    const std::vector<void*> windows = openWindows();
    if (windows.size() == 1) {
        return mainWindow;
    }
    [[maybe_unused]] const auto isOurs = [&](void* at) {
        return std::find(windows.begin(), windows.end(), at) != windows.end();
    };
#ifdef _WIN32
    // The highest of them: the one the user acted in, also when another app came to the front
    // before the page's request
    for (HWND at = GetTopWindow(nullptr); at; at = GetWindow(at, GW_HWNDNEXT)) {
        if (isOurs(at)) {
            return at;
        }
    }
#elif defined(__APPLE__)
    for (NSWindow* at in [NSApp orderedWindows]) {
        if (isOurs(at)) {
            return at;
        }
    }
#elif defined(__linux__)
    for (void* at : windows) {
        if (gtk_window_is_active(GTK_WINDOW(at))) {
            return at;
        }
    }
#endif
    return mainWindow;
}

} // namespace SidebarWindow
