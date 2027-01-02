// The desktop's Secret Service, and in a snap's or a Flatpak's sandbox the Secret portal: both over
// D-Bus with GIO, which GTK brings.
//
// With BINEYE_GIO_AT_RUN_TIME, for a program that must start without GLib, only the Secret Service,
// with a GIO that is looked for when it's needed (gio_at_run_time.h).
#include "SystemKey.h"

#ifdef BINEYE_GIO_AT_RUN_TIME
#include "gio_at_run_time.h"
#else
#include "../infrastructure/InstallKind.h"

#include <gio/gio.h>
#include <gio/gunixfdlist.h>
#include <glib-unix.h>
#endif

#include <cerrno>
#include <chrono>
#include <thread>
#include <unistd.h>

namespace bineye::secrets {

namespace {

// A service whose program starts and never takes its name would hold a call for 25 s
constexpr int kCallMs = 10'000;

struct Unref {
    void operator()(GVariant* v) const { g_variant_unref(v); }
    void operator()(GDBusConnection* c) const { g_object_unref(c); }
#ifndef BINEYE_GIO_AT_RUN_TIME
    void operator()(GUnixFDList* l) const { g_object_unref(l); }
#endif
};
template <typename T>
using Owned = std::unique_ptr<T, Unref>;
using Variant = Owned<GVariant>;

Owned<GDBusConnection> sessionBus() {
    return Owned<GDBusConnection>(g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, nullptr));
}

// A signal of a request or a prompt, waited for on a main context of its own, so that nothing else
// of the app runs in between
class SignalWait {
public:
    SignalWait(GDBusConnection* bus, const char* sender, const char* interface, const char* member,
               const std::string& path)
        : bus_(bus), context_(g_main_context_new()) {
        g_main_context_push_thread_default(context_);
        id_ = g_dbus_connection_signal_subscribe(
            bus, sender, interface, member, path.c_str(), nullptr, G_DBUS_SIGNAL_FLAGS_NONE,
            [](GDBusConnection*, const char*, const char*, const char*, const char*, GVariant* args,
               void* self) { static_cast<SignalWait*>(self)->args_.reset(g_variant_ref(args)); },
            this, nullptr);
    }
    ~SignalWait() {
        g_dbus_connection_signal_unsubscribe(bus_, id_);
        while (g_main_context_iteration(context_, FALSE)) {
        }
        g_main_context_pop_thread_default(context_);
        g_main_context_unref(context_);
    }
    SignalWait(const SignalWait&) = delete;
    SignalWait& operator=(const SignalWait&) = delete;

    // Null when the question was given up
    GVariant* run(const Question& question) {
        GSource* tick = g_timeout_source_new(100);
        g_source_set_callback(
            tick, [](void*) -> gboolean { return G_SOURCE_CONTINUE; }, nullptr, nullptr);
        g_source_attach(tick, context_);
        while (!args_ && !question.isGivenUp) g_main_context_iteration(context_, TRUE);
        g_source_destroy(tick);
        g_source_unref(tick);
        return args_.get();
    }

private:
    GDBusConnection* bus_;
    GMainContext* context_;
    guint id_ = 0;
    Variant args_;
};

constexpr const char* kService = "org.freedesktop.secrets";
constexpr const char* kRoot = "/org/freedesktop/secrets";

GVariant* attributesOf(const std::string& id) {
    GVariantBuilder b;
    g_variant_builder_init(&b, G_VARIANT_TYPE("a{ss}"));
    g_variant_builder_add(&b, "{ss}", "application", "io.lytrax.bineye");
    g_variant_builder_add(&b, "{ss}", "file", id.c_str());
    return g_variant_builder_end(&b);
}

// One conversation with the Secret Service
struct Service {
    Owned<GDBusConnection> bus = sessionBus();
    std::string session;
    // Of the last call without an answer
    SystemAnswer why = SystemAnswer::noSystem;

    Variant call(const std::string& object, const char* interface, const char* method,
                 GVariant* args, const char* reply) {
        const Variant given(args ? g_variant_ref_sink(args) : nullptr);
        if (!bus) return nullptr;
        GError* error = nullptr;
        Variant answer(g_dbus_connection_call_sync(
            bus.get(), kService, object.c_str(), interface, method, given.get(),
            G_VARIANT_TYPE(reply), G_DBUS_CALL_FLAGS_NONE, kCallMs, nullptr, &error));
        if (!error) return answer;
        char* name = g_dbus_error_get_remote_error(error);
        why = g_strcmp0(name, "org.freedesktop.Secret.Error.IsLocked") == 0
                  ? SystemAnswer::locked
                  : SystemAnswer::noSystem;
        g_free(name);
        g_error_free(error);
        return nullptr;
    }
    Variant callRoot(const char* method, GVariant* args, const char* reply) {
        return call(kRoot, "org.freedesktop.Secret.Service", method, args, reply);
    }

    // The user's default keyring. BinEye never makes one: that would ask for a new password
    NoSystem keyring(std::string& path) {
        const Variant alias = callRoot("ReadAlias", g_variant_new("(s)", "default"), "(o)");
        if (!alias) return NoSystem::noService;
        const char* found = nullptr;
        g_variant_get(alias.get(), "(&o)", &found);
        path = found;
        return path == "/" ? NoSystem::noKeyring : NoSystem::none;
    }

    bool isLocked(const std::string& keyring) {
        const Variant answer =
            call(keyring, "org.freedesktop.DBus.Properties", "Get",
                 g_variant_new("(ss)", "org.freedesktop.Secret.Collection", "Locked"), "(v)");
        if (!answer) return false;
        gboolean isIt = FALSE;
        const Variant boxed(g_variant_get_child_value(answer.get(), 0));
        const Variant value(g_variant_get_variant(boxed.get()));
        if (g_variant_is_of_type(value.get(), G_VARIANT_TYPE_BOOLEAN))
            isIt = g_variant_get_boolean(value.get());
        return isIt;
    }

    // Where the file's key is. `locked`: `path` is what has to be unlocked, the keyring itself when
    // it shows nothing of what is in it while it's locked
    SystemAnswer find(const std::string& id, std::string& path) {
        const Variant found =
            callRoot("SearchItems", g_variant_new("(@a{ss})", attributesOf(id)), "(aoao)");
        if (!found) return why;
        for (const auto answer : {SystemAnswer::ok, SystemAnswer::locked}) {
            const Variant list(
                g_variant_get_child_value(found.get(), answer == SystemAnswer::ok ? 0 : 1));
            if (!g_variant_n_children(list.get())) continue;
            const char* first = nullptr;
            g_variant_get_child(list.get(), 0, "&o", &first);
            path = first;
            return answer;
        }
        if (keyring(path) != NoSystem::none) return SystemAnswer::noSystem;
        return isLocked(path) ? SystemAnswer::locked : SystemAnswer::missing;
    }

    // `plain`: on the user's own bus the value isn't encrypted once more. Every program that could
    // listen there can ask the keyring itself
    SystemAnswer open() {
        const Variant opened = callRoot(
            "OpenSession", g_variant_new("(sv)", "plain", g_variant_new_string("")), "(vo)");
        if (!opened) return why;
        const char* path = nullptr;
        g_variant_get(opened.get(), "(v&o)", nullptr, &path);
        session = path;
        return SystemAnswer::ok;
    }

    SystemAnswer unlock(const std::string& object, const Question& question) {
        const char* objects[] = {object.c_str(), nullptr};
        const Variant done = callRoot("Unlock", g_variant_new("(^ao)", objects), "(aoo)");
        if (!done) return why;
        const char* prompt = nullptr;
        g_variant_get(done.get(), "(@ao&o)", nullptr, &prompt);
        return ask(prompt, question);
    }

    // "/" is no question
    SystemAnswer ask(const std::string& prompt, const Question& question) {
        constexpr const char* kPrompt = "org.freedesktop.Secret.Prompt";
        if (prompt == "/") return SystemAnswer::ok;
        SignalWait completed(bus.get(), kService, kPrompt, "Completed", prompt);
        if (!call(prompt, kPrompt, "Prompt", g_variant_new("(s)", ""), "()")) return why;
        GVariant* args = completed.run(question);
        if (!args) {
            call(prompt, kPrompt, "Dismiss", nullptr, "()");
            return SystemAnswer::locked;
        }
        gboolean isDismissed = TRUE;
        g_variant_get(args, "(bv)", &isDismissed, nullptr);
        return isDismissed ? SystemAnswer::locked : SystemAnswer::ok;
    }
};

class ServiceKey : public SystemKey {
public:
    const char* kind() const override { return "secret-service"; }

    NoSystem unavailable() override {
        std::string keyring;
        return Service().keyring(keyring);
    }

    SystemAnswer look(const std::string& id) override {
        std::string item;
        return Service().find(id, item);
    }

    SystemAnswer make(const std::string& id, SecretBytes& key, std::string&,
                      const Question& question) override {
        Service service;
        std::string keyring;
        if (service.keyring(keyring) != NoSystem::none) return SystemAnswer::noSystem;
        SystemAnswer answer = service.unlock(keyring, question);
        if (answer == SystemAnswer::ok) answer = service.open();
        if (answer != SystemAnswer::ok) return answer;
        key = randomKey();
        GVariantBuilder properties;
        g_variant_builder_init(&properties, G_VARIANT_TYPE("a{sv}"));
        g_variant_builder_add(&properties, "{sv}", "org.freedesktop.Secret.Item.Label",
                              g_variant_new_string("BinEye secrets"));
        g_variant_builder_add(&properties, "{sv}", "org.freedesktop.Secret.Item.Attributes",
                              attributesOf(id));
        GVariant* value = g_variant_new_fixed_array(G_VARIANT_TYPE_BYTE, key.data(), key.size(), 1);
        GVariant* none = g_variant_new_fixed_array(G_VARIANT_TYPE_BYTE, nullptr, 0, 1);
        const Variant made =
            service.call(keyring, "org.freedesktop.Secret.Collection", "CreateItem",
                         g_variant_new("(a{sv}(o@ay@ays)b)", &properties, service.session.c_str(),
                                       none, value, "application/octet-stream", TRUE),
                         "(oo)");
        if (!made) return service.why;
        const char* prompt = nullptr;
        g_variant_get(made.get(), "(&o&o)", nullptr, &prompt);
        return service.ask(prompt, question);
    }

    SystemAnswer take(const std::string& id, const std::string&, SecretBytes& key,
                      const Question& question) override {
        Service service;
        std::string item;
        SystemAnswer answer = service.find(id, item);
        if (answer == SystemAnswer::locked) {
            answer = service.unlock(item, question);
            // Again: `item` can be the keyring, and what is in it shows only now
            if (answer == SystemAnswer::ok) answer = service.find(id, item);
        }
        if (answer == SystemAnswer::ok) answer = service.open();
        if (answer != SystemAnswer::ok) return answer;
        const char* items[] = {item.c_str(), nullptr};
        const Variant secrets =
            service.callRoot("GetSecrets", g_variant_new("(^aoo)", items, service.session.c_str()),
                             "(a{o(oayays)})");
        if (!secrets) return service.why;
        const Variant all(g_variant_get_child_value(secrets.get(), 0));
        if (!g_variant_n_children(all.get())) return SystemAnswer::missing;
        const Variant entry(g_variant_get_child_value(all.get(), 0));
        const Variant secret(g_variant_get_child_value(entry.get(), 1));
        const Variant value(g_variant_get_child_value(secret.get(), 2));
        gsize size = 0;
        const auto* bytes =
            static_cast<const char*>(g_variant_get_fixed_array(value.get(), &size, 1));
        if (size != kKeyBytes) return SystemAnswer::missing;
        key.assign(bytes, bytes + size);
        return SystemAnswer::ok;
    }

    void remove(const std::string& id) override {
        Service service;
        std::string item;
        // One in a locked keyring stays: its key opens nothing any more, and isn't worth a question
        if (service.find(id, item) == SystemAnswer::ok)
            service.call(item, "org.freedesktop.Secret.Item", "Delete", nullptr, "(o)");
    }
};

#ifndef BINEYE_GIO_AT_RUN_TIME

constexpr const char* kPortal = "org.freedesktop.portal.Desktop";
constexpr const char* kDesktop = "/org/freedesktop/portal/desktop";
constexpr const char* kSecret = "org.freedesktop.portal.Secret";

class PortalKey : public SystemKey {
public:
    const char* kind() const override { return "portal"; }
    bool asksUnforeseen() const override { return true; }

    NoSystem unavailable() override {
        const auto bus = sessionBus();
        // KDE's offers it only once its keyring has answered, a moment after its own start
        for (int attempt = 0; bus && attempt < 2; ++attempt) {
            if (attempt) std::this_thread::sleep_for(std::chrono::milliseconds(500));
            const Variant version(g_dbus_connection_call_sync(
                bus.get(), kPortal, kDesktop, "org.freedesktop.DBus.Properties", "Get",
                g_variant_new("(ss)", kSecret, "version"), G_VARIANT_TYPE("(v)"),
                G_DBUS_CALL_FLAGS_NONE, kCallMs, nullptr, nullptr));
            if (version) return NoSystem::none;
        }
        return NoSystem::portal;
    }

    SystemAnswer look(const std::string&) override {
        return unavailable() == NoSystem::none ? SystemAnswer::ok : SystemAnswer::noSystem;
    }

    SystemAnswer make(const std::string& id, SecretBytes& key, std::string& blob,
                      const Question& question) override {
        return take(id, blob, key, question);
    }

    SystemAnswer take(const std::string& id, const std::string&, SecretBytes& key,
                      const Question& question) override {
        if (unavailable() != NoSystem::none) return SystemAnswer::noSystem;
        const auto bus = sessionBus();
        int ends[2];
        if (!bus || !g_unix_open_pipe(ends, FD_CLOEXEC, nullptr)) return SystemAnswer::noSystem;
        // The answer can come before the call returns, so the request's path is worked out before
        std::string sender = g_dbus_connection_get_unique_name(bus.get()) + 1;
        for (char& c : sender)
            if (c == '.') c = '_';
        const std::string token = newToken();
        SignalWait answered(bus.get(), kPortal, "org.freedesktop.portal.Request", "Response",
                            std::string(kDesktop) + "/request/" + sender + "/" + token);
        GVariantBuilder options;
        g_variant_builder_init(&options, G_VARIANT_TYPE("a{sv}"));
        g_variant_builder_add(&options, "{sv}", "handle_token",
                              g_variant_new_string(token.c_str()));
        Owned<GUnixFDList> files(g_unix_fd_list_new());
        const int index = g_unix_fd_list_append(files.get(), ends[1], nullptr);
        const Variant handle(g_dbus_connection_call_with_unix_fd_list_sync(
            bus.get(), kPortal, kDesktop, kSecret, "RetrieveSecret",
            g_variant_new("(ha{sv})", index, &options), G_VARIANT_TYPE("(o)"),
            G_DBUS_CALL_FLAGS_NONE, kCallMs, files.get(), nullptr, nullptr, nullptr));
        // The list has a copy of the end: with one left, the reading would never come to its end
        files.reset();
        ::close(ends[1]);
        SystemAnswer answer = handle ? SystemAnswer::locked : SystemAnswer::noSystem;
        // Its question can't be taken back: GNOME's leaves `Request.Close` without an answer
        if (GVariant* args = handle ? answered.run(question) : nullptr) {
            guint32 response = 2;
            g_variant_get(args, "(u@a{sv})", &response, nullptr);
            if (response == 0 && readKey(ends[0], id, key)) answer = SystemAnswer::ok;
        }
        ::close(ends[0]);
        return answer;
    }

    void remove(const std::string&) override {}

private:
    static std::string newToken() {
        std::string token = "bineye";
        for (const char c : randomBytes(16)) token += static_cast<char>('a' + (c & 15));
        return token;
    }

    // The app has one secret there, so a file's key is made from it and the file's id
    static bool readKey(int from, const std::string& id, SecretBytes& key) {
        SecretBytes secret, buffer(256);
        for (;;) {
            const ssize_t got = ::read(from, buffer.data(), buffer.size());
            if (got < 0 && errno == EINTR) continue;
            if (got <= 0) break;
            append(secret, {buffer.data(), static_cast<size_t>(got)});
        }
        if (secret.size() < kKeyBytes) return false;
        key = keyOfBytes(view(secret), id, "BinEye secrets");
        return true;
    }
};

#else

// A system without GLib has no Secret Service either
class NoKey : public SystemKey {
public:
    const char* kind() const override { return "secret-service"; }
    NoSystem unavailable() override { return NoSystem::noService; }
    SystemAnswer look(const std::string&) override { return SystemAnswer::noSystem; }
    SystemAnswer make(const std::string&, SecretBytes&, std::string&, const Question&) override {
        return SystemAnswer::noSystem;
    }
    SystemAnswer take(const std::string&, const std::string&, SecretBytes&,
                      const Question&) override {
        return SystemAnswer::noSystem;
    }
    void remove(const std::string&) override {}
};

#endif

} // namespace

#ifdef BINEYE_GIO_AT_RUN_TIME
std::unique_ptr<SystemKey> systemKey() {
    if (!gio().isThere()) return std::make_unique<NoKey>();
    return std::make_unique<ServiceKey>();
}
#else
std::unique_ptr<SystemKey> systemKey() {
    const auto installed = InstallKind::detect();
    if (installed == InstallKind::Kind::Snap || installed == InstallKind::Kind::Flatpak)
        return std::make_unique<PortalKey>();
    return std::make_unique<ServiceKey>();
}
#endif

} // namespace bineye::secrets
