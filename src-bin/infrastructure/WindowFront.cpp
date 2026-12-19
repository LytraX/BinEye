#include "WindowFront.h"

#ifdef _WIN32
#include <windows.h>
#elif defined(__APPLE__)
// Objective-C++ on macOS (CMakeLists.txt)
#import <AppKit/AppKit.h>
#elif defined(__linux__)
#include <gtk/gtk.h>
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

} // namespace WindowFront
