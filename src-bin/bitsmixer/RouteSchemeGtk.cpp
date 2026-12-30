// BitsMixer on WebKitGTK: the custom scheme bineye-bm: (D), the measured route: 0.86 ms per 64 KB
// window (1.2 ms on the 2011 i7 with a GPU). The handler runs on the GTK main loop only long
// enough to check the origin and queue the request; the engine's reply is copied into one GBytes
// per window on the host's reader thread, and the request is finished back on the main loop
// (well under 1 ms there, 14.5.1). No reply is larger than the slot (1 MiB): bulk goes as a series
// of requests, which WebKitGTK handles without blocking the page.
#if defined(__linux__)

#include "Routes.h"

#include "DraggedFiles.h"
#include "EngineHost.h"
#include "LentFilesGtk.h"
#include "SchemeCommon.h"

#include <fcntl.h>
#include <gio/gunixfdlist.h>
#include <gtk/gtk.h>
#include <lent.h>
#include <webkit2/webkit2.h>

#include <memory>
#include <string>
#include <utility>

namespace BitsMixerRoutes {

namespace {

BitsMixerBindings::Options g_options;
WebKitWebView* g_view = nullptr; // the app's own, from the webview fork's configure hook

GdkDragContext* g_drag = nullptr; // held, so that no later drag has the same address
DraggedFiles g_dragged;
std::unique_ptr<LentDrag> g_lentDrag; // the same, in a sandbox

// An address may name the computer its path is on
bool isHere(const gchar* host) {
    return !host || !*host || g_ascii_strcasecmp(host, "localhost") == 0 ||
           g_ascii_strcasecmp(host, g_get_host_name()) == 0;
}

// A path that is no UTF-8 can't be said in JSON, and is left out
std::vector<std::string> pathsOf(gchar** uris) {
    std::vector<std::string> paths;
    for (gchar** uri = uris; uri && *uri; ++uri) {
        gchar* host = nullptr;
        gchar* path = g_filename_from_uri(*uri, &host, nullptr);
        if (path && isHere(host) && g_utf8_validate(path, -1, nullptr)) paths.emplace_back(path);
        g_free(host);
        g_free(path);
    }
    return paths;
}

GdkDragContext* dragOf(const GValue* params) {
    auto* drag = GDK_DRAG_CONTEXT(g_value_get_object(params + 1));
    g_set_object(&g_drag, drag);
    return drag;
}

// WebKit asks for the data as the drag comes in, before the page hears of it, and again each time
// it comes back
void onDragData(const GValue* params) {
    auto* drag = dragOf(params);
    auto* data = static_cast<GtkSelectionData*>(g_value_get_boxed(params + 4));
    if (gchar** uris = gtk_selection_data_get_uris(data)) {
        g_dragged.bring(drag, pathsOf(uris));
        g_strfreev(uris);
    } else {
        // It's asked for in each form the drag has, one after another
        g_dragged.over(drag);
    }
}
void onDragMotion(const GValue* params) {
    auto* drag = dragOf(params);
    g_dragged.over(drag);
    // Wayland has one address for all of its drags: a new one is told by what became of the last
    if (!g_lentDrag && bineye::lent::inSandbox()) g_lentDrag = std::make_unique<LentDrag>(drag);
}
void onDragDrop(const GValue* params) {
    auto* drag = dragOf(params);
    if (const auto lent = std::exchange(g_lentDrag, nullptr)) {
        // What the portal lends nothing for stays as it was given: the sandbox may see its folder
        if (auto files = lent->files(); !files.empty()) g_dragged.bring(drag, std::move(files));
    }
    g_dragged.drop(drag);
}
void onDragLeave(const GValue*) {
    g_dragged.leave();
    // After WebKit's own timer for the same, which has a higher priority
    g_idle_add(
        [](gpointer) -> gboolean {
            if (g_dragged.settle()) g_lentDrag.reset();
            return G_SOURCE_REMOVE;
        },
        nullptr);
}

// Of every web view: the sidebar's own window has another one than the app's
template <void (*handle)(const GValue*)>
gboolean onAnyView(GSignalInvocationHint*, guint, const GValue* params, gpointer) {
    if (WEBKIT_IS_WEB_VIEW(g_value_get_object(params))) handle(params);
    return TRUE;
}

void listenForDrags() {
    // The signals exist once the class does
    static gpointer widgets = g_type_class_ref(GTK_TYPE_WIDGET);
    (void)widgets;
    const auto on = [](const char* signal, GSignalEmissionHook hook) {
        g_signal_add_emission_hook(g_signal_lookup(signal, GTK_TYPE_WIDGET), 0, hook, nullptr,
                                   nullptr);
    };
    on("drag-data-received", onAnyView<onDragData>);
    on("drag-motion", onAnyView<onDragMotion>);
    on("drag-leave", onAnyView<onDragLeave>);
    on("drag-drop", onAnyView<onDragDrop>);
}

struct Finish {
    WebKitURISchemeRequest* request;
    std::vector<uint8_t> body;
    std::string origin;
};

void refuse(WebKitURISchemeRequest* request, const char* why) {
    GError* e = g_error_new_literal(G_IO_ERROR, G_IO_ERROR_PERMISSION_DENIED, why);
    webkit_uri_scheme_request_finish_error(request, e);
    g_error_free(e);
}

gboolean finishOnMain(gpointer p) {
    auto* f = static_cast<Finish*>(p);
    auto* vec = new std::vector<uint8_t>(std::move(f->body));
    GBytes* bytes = g_bytes_new_with_free_func(
        vec->data(), vec->size(), [](gpointer d) { delete static_cast<std::vector<uint8_t>*>(d); },
        vec);
    GInputStream* s = g_memory_input_stream_new_from_bytes(bytes);
    WebKitURISchemeResponse* resp =
        webkit_uri_scheme_response_new(s, static_cast<gint64>(g_bytes_get_size(bytes)));
    webkit_uri_scheme_response_set_content_type(resp, "application/octet-stream");
    SoupMessageHeaders* h = soup_message_headers_new(SOUP_MESSAGE_HEADERS_RESPONSE);
    // The exact origin, never *: only the app's page may read it
    soup_message_headers_append(h, "Access-Control-Allow-Origin", f->origin.c_str());
    soup_message_headers_append(h, "Cache-Control", "no-store");
    webkit_uri_scheme_response_set_http_headers(resp, h);
    webkit_uri_scheme_request_finish_with_response(f->request, resp);
    g_object_unref(resp);
    g_object_unref(s);
    g_bytes_unref(bytes);
    g_object_unref(f->request);
    delete f;
    return G_SOURCE_REMOVE;
}

// The page's origin: the request's Origin header, else the page the view shows
std::string requestOrigin(WebKitURISchemeRequest* request) {
    std::string origin;
#if WEBKIT_CHECK_VERSION(2, 36, 0)
    if (SoupMessageHeaders* h = webkit_uri_scheme_request_get_http_headers(request)) {
        if (const char* o = soup_message_headers_get_one(h, "Origin")) origin = o;
    }
#endif
    if (origin.empty()) {
        if (WebKitWebView* v = webkit_uri_scheme_request_get_web_view(request)) {
            if (const char* uri = webkit_web_view_get_uri(v)) {
                origin = BitsMixerScheme::originOf(uri);
            }
        }
    }
    for (auto& c : origin) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return origin;
}

void onRequest(WebKitURISchemeRequest* request, gpointer) {
    // Only the app's own view, showing the app's own page
    WebKitWebView* view = webkit_uri_scheme_request_get_web_view(request);
    std::string origin = requestOrigin(request);
    if ((g_view && view != g_view) ||
        (origin != g_options.appOrigin && origin != g_options.serverOrigin)) {
        refuse(request, "bineye-bm: refused for this origin");
        return;
    }
    std::string query;
    if (!BitsMixerScheme::windowQuery(webkit_uri_scheme_request_get_uri(request), query)) {
        refuse(request, "bineye-bm: not a window request");
        return;
    }
    g_object_ref(request);
    bineye::bitsmixer::host::EngineHost::instance().requestScheme(
        BitsMixerScheme::requestFromQuery(query),
        [request, origin](const std::string& json, const uint8_t* bytes, size_t n) {
            // On the reader thread: one copy, into the reply's body
            auto* f = new Finish{request, BitsMixerScheme::frameBody(json, bytes, n), origin};
            g_main_context_invoke(nullptr, finishOnMain, f);
        });
}

} // namespace

const char* routeName() {
    return "scheme";
}

void prepareScheme(const BitsMixerBindings::Options& options) {
    g_options = options;
    WebKitWebContext* ctx = webkit_web_context_get_default();
    webkit_web_context_register_uri_scheme(ctx, BitsMixerBindings::kScheme, onRequest, nullptr,
                                           nullptr);
    // A fetch from the app's http://localhost origin is cross-origin: CORS decides, with the
    // exact origin the handler sends
    webkit_security_manager_register_uri_scheme_as_cors_enabled(
        webkit_web_context_get_security_manager(ctx), BitsMixerBindings::kScheme);
    webview::configure_hook() = [](void* native) { g_view = static_cast<WebKitWebView*>(native); };
    listenForDrags();
}

bool initSharedBuffer(webview::webview&, uint64_t&, std::string& error) {
    error = "WebKitGTK uses the custom scheme";
    return false;
}

void givenFiles(Given from, std::function<void(const std::vector<std::string>&)> done) {
    if (from == Given::drag) return done(g_dragged.files());
    if (from == Given::drop) return done(g_dragged.takeDropped());
    using Done = decltype(done);
    gtk_clipboard_request_uris(
        gtk_clipboard_get(GDK_SELECTION_CLIPBOARD),
        [](GtkClipboard*, gchar** uris, gpointer p) {
            std::unique_ptr<Done> done(static_cast<Done*>(p));
            auto copied = pathsOf(uris);
            if (copied.empty() || !bineye::lent::inSandbox()) return (*done)(copied);
            lentClipboard([done = std::move(*done),
                           copied = std::move(copied)](const std::vector<std::string>& lent) {
                done(lent.empty() ? copied : lent);
            });
        },
        new Done(std::move(done)));
}

// In a sandbox the file manager's own interface can't be reached, nor would it know the lent name.
// The portal takes the file itself, and shows it in its folder outside
static bool revealByPortal(const std::string& place, std::string& error) {
    const int file = ::open(bineye::lent::openable(place).c_str(), O_RDONLY | O_CLOEXEC);
    if (file < 0) {
        error = "BinEye can't see it from its sandbox";
        return false;
    }
    GError* e = nullptr;
    GVariant* answer = nullptr;
    GUnixFDList* files = g_unix_fd_list_new_from_array(&file, 1); // closes it
    if (GDBusConnection* bus = g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, &e)) {
        GVariantBuilder options;
        g_variant_builder_init(&options, G_VARIANT_TYPE("a{sv}"));
        answer = g_dbus_connection_call_with_unix_fd_list_sync(
            bus, "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.OpenURI", "OpenDirectory",
            g_variant_new("(sha{sv})", "", 0, &options), nullptr, G_DBUS_CALL_FLAGS_NONE, 3000,
            files, nullptr, nullptr, &e);
        g_object_unref(bus);
    }
    g_object_unref(files);
    if (!answer) error = e ? e->message : "the portal didn't answer";
    if (e) g_error_free(e);
    if (!answer) return false;
    g_variant_unref(answer);
    return true;
}

bool revealInFileManager(const std::string& utf8Path, bool folder, std::string& error) {
    if (bineye::lent::inSandbox()) return revealByPortal(utf8Path, error);
    if (!g_file_test(utf8Path.c_str(), folder ? G_FILE_TEST_IS_DIR : G_FILE_TEST_EXISTS)) {
        error = folder ? "the folder isn't there" : "the file isn't there";
        return false;
    }
    // The file manager's own interface (Nautilus, Nemo, Dolphin, Thunar...): the file selected
    gchar* uri = g_filename_to_uri(utf8Path.c_str(), nullptr, nullptr);
    if (uri) {
        GError* e = nullptr;
        GDBusConnection* bus = g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, &e);
        if (bus) {
            GVariantBuilder items;
            g_variant_builder_init(&items, G_VARIANT_TYPE("as"));
            g_variant_builder_add(&items, "s", uri);
            GVariant* r = g_dbus_connection_call_sync(
                bus, "org.freedesktop.FileManager1", "/org/freedesktop/FileManager1",
                "org.freedesktop.FileManager1", folder ? "ShowFolders" : "ShowItems",
                g_variant_new("(ass)", &items, ""), nullptr, G_DBUS_CALL_FLAGS_NONE, 3000, nullptr,
                &e);
            g_object_unref(bus);
            if (r) {
                g_variant_unref(r);
                g_free(uri);
                return true;
            }
        }
        if (e) g_error_free(e);
        g_free(uri);
    }
    // No file manager on the bus: its folder, by xdg-open (nothing selected)
    gchar* dir = folder ? g_strdup(utf8Path.c_str()) : g_path_get_dirname(utf8Path.c_str());
    gchar* argv[] = {const_cast<gchar*>("xdg-open"), dir, nullptr};
    GError* e = nullptr;
    gboolean ok =
        g_spawn_async(nullptr, argv, nullptr, G_SPAWN_SEARCH_PATH, nullptr, nullptr, nullptr, &e);
    g_free(dir);
    if (!ok) {
        error = e ? e->message : "xdg-open didn't start";
        if (e) g_error_free(e);
        return false;
    }
    return true;
}

} // namespace BitsMixerRoutes

#endif
