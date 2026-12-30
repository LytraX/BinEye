#include "LentFilesGtk.h"

#include <algorithm>
#include <utility>

namespace BitsMixerRoutes {

namespace {

GdkAtom keyType() {
    return gdk_atom_intern_static_string("application/vnd.portal.filetransfer");
}

std::string keyOf(const GtkSelectionData* data) {
    const gint size = gtk_selection_data_get_length(data);
    if (size <= 0) return {};
    std::string key(reinterpret_cast<const char*>(gtk_selection_data_get_data(data)), size);
    // Some programs send the end of the C string along
    key.resize(std::min(key.size(), key.find('\0')));
    return key;
}

std::vector<std::string> retrieved(const std::string& key) {
    std::vector<std::string> files;
    if (!g_utf8_validate(key.data(), static_cast<gssize>(key.size()), nullptr) || key.empty())
        return files;
    GError* error = nullptr;
    GVariant* reply = nullptr;
    if (GDBusConnection* bus = g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, &error)) {
        reply = g_dbus_connection_call_sync(
            bus, "org.freedesktop.portal.Documents", "/org/freedesktop/portal/documents",
            "org.freedesktop.portal.FileTransfer", "RetrieveFiles",
            g_variant_new("(sa{sv})", key.c_str(), nullptr), G_VARIANT_TYPE("(as)"),
            G_DBUS_CALL_FLAGS_NONE, 3000, nullptr, &error);
        g_object_unref(bus);
    }
    if (error) {
        g_warning("The files given to BinEye weren't lent: %s", error->message);
        g_error_free(error);
    }
    if (!reply) return files;
    GVariantIter* each = nullptr;
    const gchar* file = nullptr;
    g_variant_get(reply, "(as)", &each);
    while (g_variant_iter_next(each, "&s", &file)) files.emplace_back(file);
    g_variant_iter_free(each);
    g_variant_unref(reply);
    return files;
}

} // namespace

LentDrag::LentDrag(GdkDragContext* drag) {
    if (!g_list_find(gdk_drag_context_list_targets(drag), keyType())) return;
    // A widget of its own: the answer to WebKit's would be counted among those WebKit waits for
    GtkWidget* asks = gtk_invisible_new();
    using Key = std::shared_ptr<std::string>;
    g_signal_connect_data(
        asks, "drag-data-received",
        G_CALLBACK(+[](GtkWidget* asks, GdkDragContext*, gint, gint, GtkSelectionData* data, guint,
                       guint, gpointer key) {
            **static_cast<Key*>(key) = keyOf(data);
            // Not in its own signal
            g_idle_add(
                [](gpointer widget) -> gboolean {
                    gtk_widget_destroy(GTK_WIDGET(widget));
                    return G_SOURCE_REMOVE;
                },
                asks);
        }),
        new Key(key_), [](gpointer key, GClosure*) { delete static_cast<Key*>(key); },
        GConnectFlags(0));
    gtk_drag_get_data(asks, drag, keyType(), GDK_CURRENT_TIME);
}

std::vector<std::string> LentDrag::files() const {
    return retrieved(*key_);
}

void lentClipboard(std::function<void(const std::vector<std::string>&)> done) {
    using Done = decltype(done);
    gtk_clipboard_request_contents(
        gtk_clipboard_get(GDK_SELECTION_CLIPBOARD), keyType(),
        [](GtkClipboard*, GtkSelectionData* data, gpointer p) {
            const std::unique_ptr<Done> done(static_cast<Done*>(p));
            (*done)(retrieved(keyOf(data)));
        },
        new Done(std::move(done)));
}

} // namespace BitsMixerRoutes
