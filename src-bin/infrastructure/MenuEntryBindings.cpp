#include "MenuEntryBindings.h"

#include <cstdlib>
#include <functional>
#include <mutex>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <gio/gio.h>
#include <json-c/json.h>

#include "../utils/BindingGuard.h"
#include "Console.h"
#include "FileSystemBindings.h"
#include "MenuEntry.h"

namespace MenuEntryBindings {

namespace fs = std::filesystem;

namespace {

using MenuEntry::Facts;
using MenuEntry::Result;
using MenuEntry::State;

// One at a time: each reads what the one before it wrote. A disk can take its time, so none is on
// the window's thread
std::mutex working;
std::mutex starting;
std::vector<std::thread> workers;
bool ended = false;

void run(std::function<void()> work) {
    std::lock_guard<std::mutex> lock(starting);
    if (ended) return;
    workers.emplace_back([work = std::move(work)] {
        std::lock_guard<std::mutex> lock(working);
        work();
    });
}

std::string environment(const char* variable) {
    const char* value = std::getenv(variable);
    return value ? value : "";
}

Facts factsOf(InstallKind::Kind kind) {
    Facts facts;
    facts.kind = kind;
    facts.appImage = environment("APPIMAGE");
    facts.source = fs::path(environment("APPDIR")) / "usr" / "share";
    facts.dataHome = g_get_user_data_dir();
    for (const char* const* folder = g_get_system_data_dirs(); *folder; ++folder)
        facts.dataDirs.emplace_back(*folder);
    return facts;
}

void runTool(const char* tool, const fs::path& folder) {
    if (!g_file_test(folder.c_str(), G_FILE_TEST_IS_DIR)) return;
    // Without one the desktop finds the new files by itself, later
    char* program = g_find_program_in_path(tool);
    if (!program) return;
    std::string path = folder.string();
    char* arguments[] = {program, path.data(), nullptr};
    const auto quiet =
        static_cast<GSpawnFlags>(G_SPAWN_STDOUT_TO_DEV_NULL | G_SPAWN_STDERR_TO_DEV_NULL);
    // What AppImage's own start sets is nothing for a program of the system's
    char** environment = g_get_environ();
    for (const char* variable : {"APPIMAGE", "APPDIR", "ARGV0", "OWD"})
        environment = g_environ_unsetenv(environment, variable);
    g_spawn_sync(nullptr, arguments, environment, quiet, nullptr, nullptr, nullptr, nullptr,
                 nullptr, nullptr);
    g_strfreev(environment);
    g_free(program);
}

// Plasma keeps what it found for an icon's name, a missing icon too, until this signal or the next
// login
void tellPlasma() {
    GDBusConnection* bus = g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, nullptr);
    if (!bus) return;
    g_dbus_connection_emit_signal(bus, nullptr, "/KIconLoader", "org.kde.KIconLoader",
                                  "iconChanged", g_variant_new("(i)", 0), nullptr);
    g_dbus_connection_flush_sync(bus, nullptr, nullptr);
    g_object_unref(bus);
}

// The system's lists of what the entries open and of the file types, and the desktop's icons
void refresh(const Facts& facts) {
    runTool("update-desktop-database", facts.dataHome / "applications");
    runTool("update-mime-database", facts.dataHome / "mime");
    tellPlasma();
}

const char* nameOf(State state) {
    switch (state) {
    case State::Absent:
        return "none";
    case State::Added:
        return "added";
    case State::OtherVersion:
    case State::Stale:
        return "other-version";
    case State::Foreign:
        return "foreign";
    case State::Elsewhere:
        return "elsewhere";
    case State::Unavailable:
        break;
    }
    return "unavailable";
}

const char* errorOf(Result result) {
    switch (result) {
    case Result::WouldReplace:
        return MENU_ERROR_WOULD_REPLACE;
    case Result::Failed:
        return FileSystemBindings::FSB_ERROR_FILE_WRITE_FAILED;
    case Result::Refused:
        return MENU_ERROR_REFUSED;
    case Result::Done:
        break;
    }
    return nullptr;
}

// How it is now, and why the call did nothing
std::string answer(const Facts& facts, Result result) {
    const MenuEntry::Found found = MenuEntry::look(facts);
    json_object* object = json_object_new_object();
    json_object_object_add(object, "success", json_object_new_boolean(result == Result::Done));
    json_object_object_add(object, "state", json_object_new_string(nameOf(found.state)));
    if (!found.program.empty())
        json_object_object_add(object, "path",
                               json_object_new_string(found.program.string().c_str()));
    if (const char* error = errorOf(result))
        json_object_object_add(object, "error", json_object_new_string(error));
    std::string json = json_object_to_json_string_ext(object, JSON_C_TO_STRING_PLAIN);
    json_object_put(object);
    return json;
}

bool firstIsTrue(const std::string& args) {
    json_object* list = json_tokener_parse(args.c_str());
    const bool isTrue = list && json_object_get_type(list) == json_type_array &&
                        json_object_array_length(list) > 0 &&
                        json_object_get_boolean(json_object_array_get_idx(list, 0));
    if (list) json_object_put(list);
    return isTrue;
}

Result addNow(const Facts& facts, bool replace) {
    const Result result = MenuEntry::add(facts, replace);
    if (result == Result::Done) refresh(facts);
    return result;
}

} // namespace

void registerBindings(webview::webview& w, InstallKind::Kind kind) {
    if (kind != InstallKind::Kind::AppImage) return;
    // The environment is read here, on the thread that may change it
    const Facts facts = factsOf(kind);
    run([facts] {
        if (MenuEntry::look(facts).state != State::Stale) return;
        const bool done = addNow(facts, false) == Result::Done;
        fmtprintln("[Menu] The entry's file is gone: {}",
                   done ? "it starts this one now" : "it couldn't be changed");
    });
    BindingGuard::bindGuardedAsync(
        w, "menuEntry", [facts](const std::string&, BindingGuard::Done done) {
            run([facts, done = std::move(done)] { done(answer(facts, Result::Done)); });
        });
    BindingGuard::bindGuardedAsync(
        w, "addToMenu", [facts](const std::string& args, BindingGuard::Done done) {
            run([facts, replace = firstIsTrue(args), done = std::move(done)] {
                done(answer(facts, addNow(facts, replace)));
            });
        });
    BindingGuard::bindGuardedAsync(
        w, "removeFromMenu", [facts](const std::string&, BindingGuard::Done done) {
            run([facts, done = std::move(done)] {
                done(answer(facts, MenuEntry::remove(facts, [&] { refresh(facts); })));
            });
        });
}

void shutdown() {
    std::vector<std::thread> last;
    {
        std::lock_guard<std::mutex> lock(starting);
        ended = true;
        last.swap(workers);
    }
    for (std::thread& worker : last) worker.join();
}

} // namespace MenuEntryBindings
