#pragma once

// WebKitGTK gives each scrolling area of a page a layer of its own, and with it every transformed
// element around one: a sheet with a scrolling node. It draws such a layer at 100 % and enlarges the
// picture, so above 100 % zoom all of the sheet's text is blurred. Without those layers an area
// scrolls all the same and the sheet is drawn at its zoom.
// The other platforms get an empty inline version.

#include <webview.h>

#ifdef __linux__

#include <cstring>
#include <dlfcn.h>
#include <type_traits>
#include <gtk/gtk.h>

namespace GtkScrollLayers {

/// Before the page is loaded
inline void turnOff(webview::webview& w) {
    const auto view = w.browser_controller();
    if (!view.ok() || !view.value()) return;
    void* settings = nullptr;
    g_object_get(view.value(), "settings", &settings, nullptr);
    if (!settings) return;

    // Looked up, since the system's WebKitGTK can be older than these (2.42) and the app starts
    // there too
    const auto find = [](auto& function, const char* name) {
        function = reinterpret_cast<std::decay_t<decltype(function)>>(dlsym(RTLD_DEFAULT, name));
        return function != nullptr;
    };
    void* (*allFeatures)() = nullptr;
    gsize (*lengthOf)(void*) = nullptr;
    void* (*featureAt)(void*, gsize) = nullptr;
    void (*release)(void*) = nullptr;
    const char* (*identifierOf)(void*) = nullptr;
    void (*setEnabled)(void*, void*, gboolean) = nullptr;
    if (find(allFeatures, "webkit_settings_get_all_features") &&
        find(lengthOf, "webkit_feature_list_get_length") &&
        find(featureAt, "webkit_feature_list_get") &&
        find(release, "webkit_feature_list_unref") &&
        find(identifierOf, "webkit_feature_get_identifier") &&
        find(setEnabled, "webkit_settings_set_feature_enabled")) {
        void* features = allFeatures();
        for (gsize i = 0; i < lengthOf(features); ++i) {
            void* feature = featureAt(features, i);
            if (std::strcmp(identifierOf(feature), "AsyncOverflowScrolling") == 0)
                setEnabled(settings, feature, FALSE);
        }
        release(features);
    }
    g_object_unref(settings);
}

} // namespace GtkScrollLayers

#else

namespace GtkScrollLayers {
inline void turnOff(webview::webview&) {}
} // namespace GtkScrollLayers

#endif
