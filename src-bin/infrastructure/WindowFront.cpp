#include "WindowFront.h"

#ifdef _WIN32
#include <windows.h>
#elif defined(__APPLE__)
// Objective-C++ on macOS (CMakeLists.txt)
#import <AppKit/AppKit.h>
#elif defined(__linux__)
#include <gtk/gtk.h>
#ifdef GDK_WINDOWING_WAYLAND
#include <gdk/gdkwayland.h>
#define HAS_WAYLAND
#endif
#endif

namespace WindowFront {

void raise(void* native) {
    if (!native) return;
#ifdef _WIN32
    HWND window = static_cast<HWND>(native);
    if (IsIconic(window)) {
        ShowWindow(window, SW_RESTORE);
    }
    SetForegroundWindow(window);
#elif defined(__APPLE__)
    NSWindow* window = static_cast<NSWindow*>(native);
    if (window.miniaturized) {
        [window deminiaturize:nil];
    }
    [NSApp activateIgnoringOtherApps:YES];
    [window makeKeyAndOrderFront:nil];
#elif defined(__linux__)
    // A window manager honours this only with a recent time, or it may only mark the window as
    // wanting attention. The page's request has none: GTK asks an X11 server for it, and on Wayland
    // it's the monotonic clock's, as the input events' times are
    GtkWindow* window = GTK_WINDOW(native);
    const bool wayland = g_strcmp0(G_OBJECT_TYPE_NAME(gtk_widget_get_display(GTK_WIDGET(window))),
                                   "GdkWaylandDisplay") == 0;
    gtk_window_present_with_time(
        window, wayland ? static_cast<guint32>(g_get_monotonic_time() / 1000) : GDK_CURRENT_TIME);
#endif
}

bool isFront(void* native) {
    if (!native) return false;
#ifdef _WIN32
    HWND window = static_cast<HWND>(native);
    return !IsIconic(window) && GetForegroundWindow() == window;
#elif defined(__APPLE__)
    NSWindow* window = static_cast<NSWindow*>(native);
    return NSApp.active && window.keyWindow && !window.miniaturized;
#elif defined(__linux__)
    return gtk_window_is_active(GTK_WINDOW(native));
#else
    return false;
#endif
}

void askAttention(void* native) {
    if (!native) return;
#ifdef _WIN32
    FLASHWINFO flash{sizeof flash, static_cast<HWND>(native), FLASHW_ALL | FLASHW_TIMERNOFG, 0, 0};
    FlashWindowEx(&flash);
#elif defined(__APPLE__)
    [NSApp requestUserAttention:NSInformationalRequest];
#elif defined(__linux__)
    gtk_window_set_urgency_hint(GTK_WINDOW(native), TRUE);
#endif
}

#ifdef HAS_WAYLAND
// How long after a window is shown the compositor's focus is given back; later it's the user's
static constexpr guint FOCUS_WAIT_MS = 2000;

// A compositor lets a window have the focus by a token, asked for with the last click's number and
// from the window that was clicked. Once the new window has the focus that can't be proven any more
// and the request is refused, so the token is taken before
static void takeToken(GtkWidget* opening, gpointer front) {
    if (!gtk_window_is_active(GTK_WINDOW(front))) return;
    // GTK has the token only for starting a program. None is started, and it wants one named
    GAppInfo* named = g_app_info_create_from_commandline("bineye", nullptr, G_APP_INFO_CREATE_NONE,
                                                         nullptr);
    if (!named) return;
    auto* context = gdk_display_get_app_launch_context(gtk_widget_get_display(opening));
    g_object_set_data_full(
        G_OBJECT(opening), "front-token",
        g_app_launch_context_get_startup_notify_id(G_APP_LAUNCH_CONTEXT(context), named, nullptr),
        g_free);
    g_object_unref(context);
    g_object_unref(named);
    g_object_ref(opening);
    g_timeout_add(
        FOCUS_WAIT_MS,
        [](gpointer window) -> gboolean {
            g_object_set_data(G_OBJECT(window), "front-token", nullptr);
            g_object_unref(window);
            return G_SOURCE_REMOVE;
        },
        opening);
}

static void giveBack(GtkWindow* opening, GParamSpec*, gpointer front) {
    if (!gtk_window_is_active(opening)) return;
    auto* token = static_cast<char*>(g_object_steal_data(G_OBJECT(opening), "front-token"));
    if (!token) return;
    // GTK's next request uses it
    gdk_wayland_display_set_startup_notification_id(gtk_widget_get_display(GTK_WIDGET(opening)),
                                                    token);
    g_free(token);
    raise(front);
}
#endif

#ifdef __linux__
// How long GNOME takes to look at a new window, with room for a busy start
static constexpr guint LOOKED_AT_MS = 2000;

// GNOME marks a window that comes up behind the one with the focus as asking for attention and says
// it "is ready"; one that isn't in the taskbar, it leaves alone. So it's there only a moment later
static void toTaskbarSoon(GtkWidget* opening) {
    g_object_ref(opening);
    g_timeout_add(
        LOOKED_AT_MS,
        [](gpointer window) -> gboolean {
            gtk_window_set_skip_taskbar_hint(GTK_WINDOW(window), FALSE);
            g_object_unref(window);
            return G_SOURCE_REMOVE;
        },
        opening);
}
#endif

void stayInFront([[maybe_unused]] void* front, [[maybe_unused]] void* opening) {
#ifdef __linux__
    if (!front || !opening) return;
#ifdef HAS_WAYLAND
    const bool wayland = GDK_IS_WAYLAND_DISPLAY(gtk_widget_get_display(GTK_WIDGET(opening)));
#else
    const bool wayland = false;
#endif
    if (!wayland) {
        gtk_window_set_skip_taskbar_hint(GTK_WINDOW(opening), TRUE);
        g_signal_connect(opening, "map", G_CALLBACK(toTaskbarSoon), nullptr);
        return;
    }
#endif
#ifdef HAS_WAYLAND
    g_signal_connect_object(opening, "map", G_CALLBACK(takeToken), front, GConnectFlags(0));
    g_signal_connect_object(opening, "notify::is-active", G_CALLBACK(giveBack), front,
                            GConnectFlags(0));
#endif
}

} // namespace WindowFront
