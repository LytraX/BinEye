#include "SessionEnd.h"

#ifdef __linux__
#include <csignal>
#include <cstring>
#include <gio/gio.h>
#include <glib-unix.h>
#endif

namespace SessionEnd {

#ifdef __linux__

static constexpr const char* MANAGER = "org.gnome.SessionManager";
static constexpr const char* MANAGER_PATH = "/org/gnome/SessionManager";
static constexpr const char* CLIENT_INTERFACE = "org.gnome.SessionManager.ClientPrivate";

static std::function<void()> onSessionEnd;

// The manager asks whether the session may end, then says that it does, and waits for an answer to
// each
static void onManagerSignal(GDBusConnection* bus, const gchar*, const gchar* client, const gchar*,
                            const gchar* signal, GVariant*, gpointer) {
    const bool ends = std::strcmp(signal, "EndSession") == 0;
    if (!ends && std::strcmp(signal, "QueryEndSession") != 0) {
        return;
    }
    if (ends) {
        onSessionEnd();
    }
    g_dbus_connection_call(bus, MANAGER, client, CLIENT_INTERFACE, "EndSessionResponse",
                           g_variant_new("(bs)", TRUE, ""), nullptr, G_DBUS_CALL_FLAGS_NONE, -1,
                           nullptr, nullptr, nullptr);
}

static void onRegistered(GObject* source, GAsyncResult* result, gpointer) {
    GDBusConnection* bus = G_DBUS_CONNECTION(source);
    // No session manager, or one without this interface: nothing to listen to
    GVariant* reply = g_dbus_connection_call_finish(bus, result, nullptr);
    if (!reply) {
        return;
    }
    const gchar* client = nullptr;
    g_variant_get(reply, "(&o)", &client);
    g_dbus_connection_signal_subscribe(bus, MANAGER, CLIENT_INTERFACE, nullptr, client, nullptr,
                                       G_DBUS_SIGNAL_FLAGS_NONE, onManagerSignal, nullptr, nullptr);
    g_variant_unref(reply);
}

static gboolean onTerminate(gpointer) {
    onSessionEnd();
    std::signal(SIGTERM, SIG_DFL);
    std::raise(SIGTERM);
    return G_SOURCE_REMOVE;
}

void install(std::function<void()> onEnd) {
    onSessionEnd = std::move(onEnd);
    g_unix_signal_add(SIGTERM, onTerminate, nullptr);
    // Asked without waiting: a start isn't held up by the bus. The connection is the process's own
    g_bus_get(
        G_BUS_TYPE_SESSION, nullptr,
        +[](GObject*, GAsyncResult* result, gpointer) {
            GDBusConnection* bus = g_bus_get_finish(result, nullptr);
            if (!bus) {
                return;
            }
            const gchar* startupId = g_getenv("DESKTOP_AUTOSTART_ID");
            g_dbus_connection_call(bus, MANAGER, MANAGER_PATH, MANAGER, "RegisterClient",
                                   g_variant_new("(ss)", "BinEye", startupId ? startupId : ""),
                                   G_VARIANT_TYPE("(o)"), G_DBUS_CALL_FLAGS_NO_AUTO_START, -1,
                                   nullptr, onRegistered, nullptr);
        },
        nullptr);
}

#else

void install(std::function<void()>) {}

#endif

} // namespace SessionEnd
