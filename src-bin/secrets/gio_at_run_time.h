#pragma once
// GIO by its headers alone, looked for when it's first needed: a program linked to it doesn't start
// where it's missing, as in a bare container. After this header each of the functions named here is
// the one that was found; any other would be linked, which the build refuses. C++17
#include <gio/gio.h>

#include <dlfcn.h>
#include <type_traits>

// Some are macros too, in some GLibs
#undef g_bus_get_sync
#undef g_dbus_connection_call_sync
#undef g_dbus_connection_signal_subscribe
#undef g_dbus_connection_signal_unsubscribe
#undef g_dbus_error_get_remote_error
#undef g_error_free
#undef g_free
#undef g_main_context_iteration
#undef g_main_context_new
#undef g_main_context_pop_thread_default
#undef g_main_context_push_thread_default
#undef g_main_context_unref
#undef g_object_unref
#undef g_source_attach
#undef g_source_destroy
#undef g_source_set_callback
#undef g_source_unref
#undef g_strcmp0
#undef g_timeout_source_new
#undef g_variant_builder_add
#undef g_variant_builder_end
#undef g_variant_builder_init
#undef g_variant_get
#undef g_variant_get_boolean
#undef g_variant_get_child
#undef g_variant_get_child_value
#undef g_variant_get_fixed_array
#undef g_variant_get_variant
#undef g_variant_is_of_type
#undef g_variant_n_children
#undef g_variant_new
#undef g_variant_new_fixed_array
#undef g_variant_new_string
#undef g_variant_ref
#undef g_variant_ref_sink
#undef g_variant_type_checked_
#undef g_variant_unref

namespace bineye::secrets {

struct Gio {
    decltype(&::g_bus_get_sync) g_bus_get_sync = nullptr;
    decltype(&::g_dbus_connection_call_sync) g_dbus_connection_call_sync = nullptr;
    decltype(&::g_dbus_connection_signal_subscribe) g_dbus_connection_signal_subscribe = nullptr;
    decltype(&::g_dbus_connection_signal_unsubscribe) g_dbus_connection_signal_unsubscribe = nullptr;
    decltype(&::g_dbus_error_get_remote_error) g_dbus_error_get_remote_error = nullptr;
    decltype(&::g_error_free) g_error_free = nullptr;
    decltype(&::g_free) g_free = nullptr;
    decltype(&::g_main_context_iteration) g_main_context_iteration = nullptr;
    decltype(&::g_main_context_new) g_main_context_new = nullptr;
    decltype(&::g_main_context_pop_thread_default) g_main_context_pop_thread_default = nullptr;
    decltype(&::g_main_context_push_thread_default) g_main_context_push_thread_default = nullptr;
    decltype(&::g_main_context_unref) g_main_context_unref = nullptr;
    decltype(&::g_object_unref) g_object_unref = nullptr;
    decltype(&::g_source_attach) g_source_attach = nullptr;
    decltype(&::g_source_destroy) g_source_destroy = nullptr;
    decltype(&::g_source_set_callback) g_source_set_callback = nullptr;
    decltype(&::g_source_unref) g_source_unref = nullptr;
    decltype(&::g_strcmp0) g_strcmp0 = nullptr;
    decltype(&::g_timeout_source_new) g_timeout_source_new = nullptr;
    decltype(&::g_variant_builder_add) g_variant_builder_add = nullptr;
    decltype(&::g_variant_builder_end) g_variant_builder_end = nullptr;
    decltype(&::g_variant_builder_init) g_variant_builder_init = nullptr;
    decltype(&::g_variant_get) g_variant_get = nullptr;
    decltype(&::g_variant_get_boolean) g_variant_get_boolean = nullptr;
    decltype(&::g_variant_get_child) g_variant_get_child = nullptr;
    decltype(&::g_variant_get_child_value) g_variant_get_child_value = nullptr;
    decltype(&::g_variant_get_fixed_array) g_variant_get_fixed_array = nullptr;
    decltype(&::g_variant_get_variant) g_variant_get_variant = nullptr;
    decltype(&::g_variant_is_of_type) g_variant_is_of_type = nullptr;
    decltype(&::g_variant_n_children) g_variant_n_children = nullptr;
    decltype(&::g_variant_new) g_variant_new = nullptr;
    decltype(&::g_variant_new_fixed_array) g_variant_new_fixed_array = nullptr;
    decltype(&::g_variant_new_string) g_variant_new_string = nullptr;
    decltype(&::g_variant_ref) g_variant_ref = nullptr;
    decltype(&::g_variant_ref_sink) g_variant_ref_sink = nullptr;
    decltype(&::g_variant_type_checked_) g_variant_type_checked_ = nullptr;
    decltype(&::g_variant_unref) g_variant_unref = nullptr;

    bool isThere() const { return isThere_; }

    Gio() {
        // Never closed: GLib's threads and types stay until the program's end
        void* const library = ::dlopen("libgio-2.0.so.0", RTLD_NOW | RTLD_LOCAL);
        if (!library) return;
        isThere_ = true;
        // It finds those of GLib and GObject too, which GIO brings
        const auto find = [&](const char* name, auto& function) {
            function = reinterpret_cast<std::decay_t<decltype(function)>>(::dlsym(library, name));
            if (!function) isThere_ = false;
        };
        find("g_bus_get_sync", g_bus_get_sync);
        find("g_dbus_connection_call_sync", g_dbus_connection_call_sync);
        find("g_dbus_connection_signal_subscribe", g_dbus_connection_signal_subscribe);
        find("g_dbus_connection_signal_unsubscribe", g_dbus_connection_signal_unsubscribe);
        find("g_dbus_error_get_remote_error", g_dbus_error_get_remote_error);
        find("g_error_free", g_error_free);
        find("g_free", g_free);
        find("g_main_context_iteration", g_main_context_iteration);
        find("g_main_context_new", g_main_context_new);
        find("g_main_context_pop_thread_default", g_main_context_pop_thread_default);
        find("g_main_context_push_thread_default", g_main_context_push_thread_default);
        find("g_main_context_unref", g_main_context_unref);
        find("g_object_unref", g_object_unref);
        find("g_source_attach", g_source_attach);
        find("g_source_destroy", g_source_destroy);
        find("g_source_set_callback", g_source_set_callback);
        find("g_source_unref", g_source_unref);
        find("g_strcmp0", g_strcmp0);
        find("g_timeout_source_new", g_timeout_source_new);
        find("g_variant_builder_add", g_variant_builder_add);
        find("g_variant_builder_end", g_variant_builder_end);
        find("g_variant_builder_init", g_variant_builder_init);
        find("g_variant_get", g_variant_get);
        find("g_variant_get_boolean", g_variant_get_boolean);
        find("g_variant_get_child", g_variant_get_child);
        find("g_variant_get_child_value", g_variant_get_child_value);
        find("g_variant_get_fixed_array", g_variant_get_fixed_array);
        find("g_variant_get_variant", g_variant_get_variant);
        find("g_variant_is_of_type", g_variant_is_of_type);
        find("g_variant_n_children", g_variant_n_children);
        find("g_variant_new", g_variant_new);
        find("g_variant_new_fixed_array", g_variant_new_fixed_array);
        find("g_variant_new_string", g_variant_new_string);
        find("g_variant_ref", g_variant_ref);
        find("g_variant_ref_sink", g_variant_ref_sink);
        find("g_variant_type_checked_", g_variant_type_checked_);
        find("g_variant_unref", g_variant_unref);
    }

private:
    bool isThere_ = false;
};

inline const Gio& gio() {
    static const Gio found;
    return found;
}

} // namespace bineye::secrets

// A macro isn't replaced in its own text, so the member's name stays
#define g_bus_get_sync bineye::secrets::gio().g_bus_get_sync
#define g_dbus_connection_call_sync bineye::secrets::gio().g_dbus_connection_call_sync
#define g_dbus_connection_signal_subscribe bineye::secrets::gio().g_dbus_connection_signal_subscribe
#define g_dbus_connection_signal_unsubscribe bineye::secrets::gio().g_dbus_connection_signal_unsubscribe
#define g_dbus_error_get_remote_error bineye::secrets::gio().g_dbus_error_get_remote_error
#define g_error_free bineye::secrets::gio().g_error_free
#define g_free bineye::secrets::gio().g_free
#define g_main_context_iteration bineye::secrets::gio().g_main_context_iteration
#define g_main_context_new bineye::secrets::gio().g_main_context_new
#define g_main_context_pop_thread_default bineye::secrets::gio().g_main_context_pop_thread_default
#define g_main_context_push_thread_default bineye::secrets::gio().g_main_context_push_thread_default
#define g_main_context_unref bineye::secrets::gio().g_main_context_unref
#define g_object_unref bineye::secrets::gio().g_object_unref
#define g_source_attach bineye::secrets::gio().g_source_attach
#define g_source_destroy bineye::secrets::gio().g_source_destroy
#define g_source_set_callback bineye::secrets::gio().g_source_set_callback
#define g_source_unref bineye::secrets::gio().g_source_unref
#define g_strcmp0 bineye::secrets::gio().g_strcmp0
#define g_timeout_source_new bineye::secrets::gio().g_timeout_source_new
#define g_variant_builder_add bineye::secrets::gio().g_variant_builder_add
#define g_variant_builder_end bineye::secrets::gio().g_variant_builder_end
#define g_variant_builder_init bineye::secrets::gio().g_variant_builder_init
#define g_variant_get bineye::secrets::gio().g_variant_get
#define g_variant_get_boolean bineye::secrets::gio().g_variant_get_boolean
#define g_variant_get_child bineye::secrets::gio().g_variant_get_child
#define g_variant_get_child_value bineye::secrets::gio().g_variant_get_child_value
#define g_variant_get_fixed_array bineye::secrets::gio().g_variant_get_fixed_array
#define g_variant_get_variant bineye::secrets::gio().g_variant_get_variant
#define g_variant_is_of_type bineye::secrets::gio().g_variant_is_of_type
#define g_variant_n_children bineye::secrets::gio().g_variant_n_children
#define g_variant_new bineye::secrets::gio().g_variant_new
#define g_variant_new_fixed_array bineye::secrets::gio().g_variant_new_fixed_array
#define g_variant_new_string bineye::secrets::gio().g_variant_new_string
#define g_variant_ref bineye::secrets::gio().g_variant_ref
#define g_variant_ref_sink bineye::secrets::gio().g_variant_ref_sink
#define g_variant_type_checked_ bineye::secrets::gio().g_variant_type_checked_
#define g_variant_unref bineye::secrets::gio().g_variant_unref
