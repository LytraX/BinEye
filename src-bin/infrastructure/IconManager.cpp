#include "IconManager.h"
#include "Console.h"
#include <webview.h>
#include <cmrc/cmrc.hpp>

// Windows needs no include: the window icon comes from the .rc resource.
#ifdef __linux__
#include <gtk/gtk.h>
#endif

CMRC_DECLARE(icons);

void IconManager::setIcon(webview::webview& w) {
    if (auto window = w.window(); window.ok()) setIcon(window.value());
}

void IconManager::setIcon(void* nativeWindow) {
#ifdef _WIN32
    setWindowsIcon(nativeWindow);
#elif defined(__APPLE__)
    setMacOSIcon(nativeWindow);
#elif defined(__linux__)
    setLinuxIcon(nativeWindow);
#endif
}

#ifdef _WIN32
void IconManager::setWindowsIcon(void*) {
    // Webview uses the icon from the .rc resource file
    // No programmatic setting needed - the icon is already embedded
    // and Windows will use it for the window, taskbar, etc.
}
#endif

#ifdef __APPLE__
void IconManager::setMacOSIcon(void*) {
    // macOS uses the app bundle icon automatically
    // The icon.icns file is handled by the bundle system
    // No programmatic setting needed for basic app icon
}
#endif

#ifdef __linux__
void IconManager::setLinuxIcon(void* nativeWindow) {
    GtkWidget* window = static_cast<GtkWidget*>(nativeWindow);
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
            fmtprintln("[Window] The icon {} can't be opened: {}", filename, e.what());
        }
    }

    if (icon_list) {
        gtk_window_set_icon_list(GTK_WINDOW(window), icon_list);
        // g_object_unref is void(gpointer); g_list_free_full's GDestroyNotify is
        // void(gpointer) too, so it takes it directly - no cast between incompatible
        // function types (the old (GFunc) cast tripped -Wcast-function-type on gcc)
        g_list_free_full(icon_list, g_object_unref);
    }
}
#endif
