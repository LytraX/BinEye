#pragma once

#include <webview.h>
#include <cmrc/cmrc.hpp>

#ifdef _WIN32
#include <windows.h>
#include "resource.h"
// #elif defined(__APPLE__)
// #include <Cocoa/Cocoa.h>
#elif defined(__linux__)
#include <gtk/gtk.h>
#endif

CMRC_DECLARE(icons);

class IconManager {
public:
    static void setIcon(webview::webview& w) {
#ifdef _WIN32
        setWindowsIcon(w);
#elif defined(__APPLE__)
        setMacOSIcon(w);
#elif defined(__linux__)
        setLinuxIcon(w);
#endif
    }

private:
#ifdef _WIN32
    static void setWindowsIcon(webview::webview& w) {
        // Webview uses the icon from the .rc resource file
        // No programmatic setting needed - the icon is already embedded
        // and Windows will use it for the window, taskbar, etc.
    }
#endif

#ifdef __APPLE__
    static void setMacOSIcon(webview::webview& w) {
        // macOS uses the app bundle icon automatically
        // The icon.icns file is handled by the bundle system
        // No programmatic setting needed for basic app icon

        // If you need to set it programmatically:
        /*
        auto window_result = w.window();
        if (!window_result.has_error()) {
            id window = static_cast<id>(window_result.value());
            NSString* imagePath = [[NSBundle mainBundle] pathForResource:@"icon" ofType:@"icns"];
            if (imagePath) {
                NSImage* icon = [[NSImage alloc] initWithContentsOfFile:imagePath];
                if (icon) {
                    [NSApp setApplicationIconImage:icon];
                }
            }
        }
        */
    }
#endif

#ifdef __linux__
    static void setLinuxIcon(webview::webview& w) {
        auto window_result = w.window();
        if (window_result.has_error()) return; // Handle error case

        GtkWidget* window = static_cast<GtkWidget*>(window_result.value());
        auto fs = cmrc::icons::get_filesystem();

        GList* icon_list = NULL;

        // Load all available icon sizes from embedded resources
        const char* icon_files[] = {
            "app-16.png", "app-32.png", "app-48.png",
            "app-64.png", "app-128.png", "app-256.png"
        };

        for (const char* filename : icon_files) {
            try {
                cmrc::file iconFile = fs.open(filename);

                // Create GdkPixbuf from embedded PNG data
                GInputStream* stream = g_memory_input_stream_new_from_data(
                    iconFile.begin(), iconFile.size(), NULL);

                GdkPixbuf* pixbuf = gdk_pixbuf_new_from_stream(stream, NULL, NULL);
                g_object_unref(stream);

                if (pixbuf) {
                    icon_list = g_list_append(icon_list, pixbuf);
                }
            } catch (const std::exception& e) {
                // Icon file not found, continue with next size
            }
        }

        if (icon_list) {
            gtk_window_set_icon_list(GTK_WINDOW(window), icon_list);
            g_list_foreach(icon_list, (GFunc)g_object_unref, NULL);
            g_list_free(icon_list);
        }
    }
#endif
};
