// On Linux GTK, through webview.h, brings X11's macros: the library's headers and httplib.h, by
// HostStorage.h, first
#include "../infrastructure/HostStorage.h"
#include "entry.h"
#include "settings.h"
#include "window.h"

#include "AgentHost.h"

#include "../bitsmixer/EngineHost.h"
#include "../infrastructure/Console.h"
#include "../infrastructure/SidebarWindow.h"
#include "../infrastructure/WindowFront.h"
#include "../utils/BindingGuard.h"
#include "../utils/JsUtils.h"
// By its path: the shared C++ folder as an include folder would shadow system headers (uuid/uuid.h)
#include "../../src-shared/cpp/bineye/core/data_folder.h"

#include <json-c/json.h>
#include <lent.h>

#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <filesystem>
#include <functional>
#include <list>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <thread>
#include <utility>
#include <vector>

namespace AgentHost {

namespace fs = std::filesystem;
namespace running = bineye::running;
using Clock = std::chrono::steady_clock;

namespace {

// How often the settings file is looked at: the switch may be turned in another window
constexpr std::chrono::seconds LOOK_TIME{1};
// What a system may take to bring a window to the front
constexpr std::chrono::milliseconds FRONT_TIME{400};

struct Json {
    json_object* value = nullptr;
    explicit Json(json_object* v) : value(v) {}
    ~Json() {
        if (value) json_object_put(value);
    }
    Json(const Json&) = delete;
    Json& operator=(const Json&) = delete;
};

json_object* text(const std::string& value) {
    return json_object_new_string_len(value.data(), static_cast<int>(value.size()));
}

std::string dumped(json_object* value) {
    return json_object_to_json_string_ext(value, JSON_C_TO_STRING_PLAIN);
}

std::string textAt(json_object* object, const char* key) {
    json_object* value = nullptr;
    if (!json_object_object_get_ex(object, key, &value) ||
        !json_object_is_type(value, json_type_string))
        return {};
    return {json_object_get_string(value), static_cast<size_t>(json_object_get_string_len(value))};
}

struct State {
    std::mutex mutex;
    std::condition_variable wake;
    webview::webview* view = nullptr;
    std::unique_ptr<running::Window> window;
    std::thread thread;
    bool ended = false;
    struct Later {
        Clock::time_point at;
        std::function<void()> run;
    };
    std::list<Later> later;
    running::Window& agents() { return *window; }
};

// Never freed: macOS ends the app inside exit(), with threads that may still look at it
State& state() {
    static State* its = new State();
    return *its;
}

// On the UI thread, unless the window is going
void onUi(std::function<void()> run) {
    State& its = state();
    std::lock_guard<std::mutex> lock(its.mutex);
    if (its.ended || !its.view) return;
    its.view->dispatch([run = std::move(run)] {
        bool ended = false;
        {
            std::lock_guard<std::mutex> inner(state().mutex);
            ended = state().ended;
        }
        if (!ended) run();
    });
}

// The page has the event, or asks for all of it in `agentsReady` once it's there
void tellPage(const std::string& event) {
    onUi([event] {
        state().view->eval(
            "window.bineye && window.bineye.agents && window.bineye.agents(JSON.parse(" +
            JsUtils::formatJsValue(event) + "))");
    });
}

json_object* agentsJson() {
    json_object* list = json_object_new_array();
    for (const running::Agent& agent : state().agents().agents()) {
        json_object* one = json_object_new_object();
        json_object_object_add(one, "session", text(agent.session));
        json_object_object_add(one, "name", text(agent.name));
        json_object_array_add(list, one);
    }
    return list;
}

json_object* questionJson(const running::Question& question) {
    json_object* one = json_object_new_object();
    json_object_object_add(one, "id", json_object_new_int64(static_cast<int64_t>(question.id)));
    json_object_object_add(one, "session", text(question.session));
    json_object_object_add(one, "name", text(question.name));
    json_object* request = json_tokener_parse(question.request.c_str());
    json_object_object_add(one, "request", request);
    return one;
}

void runLater(std::chrono::milliseconds time, std::function<void()> run) {
    State& its = state();
    {
        std::lock_guard<std::mutex> lock(its.mutex);
        its.later.push_back({Clock::now() + time, std::move(run)});
    }
    its.wake.notify_all();
}

// Brings the main window to the front, then says what came of it
void front(uint64_t question) {
    onUi([question] {
        auto window = state().view->window();
        void* native = window.ok() ? window.value() : nullptr;
        WindowFront::raise(native);
        runLater(FRONT_TIME, [question, native] {
            onUi([question, native] {
                const bool isFront = WindowFront::isFront(native);
                if (!isFront) WindowFront::askAttention(native);
                state().agents().answer(question,
                                        isFront ? R"({"front":true})" : R"({"front":false})");
            });
        });
    });
}

// A question for the user: the window asks for attention, and doesn't take the focus from where
// they work
void asksUser() {
    onUi([] {
        auto window = state().view->window();
        void* native = window.ok() ? window.value() : nullptr;
        const auto others = SidebarWindow::otherWindows(native);
        if (!WindowFront::isFront(native) &&
            std::none_of(others.begin(), others.end(), WindowFront::isFront))
            WindowFront::askAttention(native);
    });
}

// A path the page may open or save to from now on: the server has checked the folders the user
// allowed, and this window takes one for a new file only where nothing is
bool takesPath(const std::string& type, json_object* request) {
    const std::string path = textAt(request, "path");
    if (path.empty()) return true;
    auto& engine = bineye::bitsmixer::host::EngineHost::instance();
    if (type == "open") engine.approvePath(path);
    if (type != "save") return true;
    std::error_code error;
    if (fs::symlink_status(fs::u8path(bineye::lent::openable(path)), error).type() !=
        fs::file_type::not_found)
        return false;
    engine.approveSavePath(path);
    return true;
}

void asked(const running::Question& question) {
    const Json request(json_tokener_parse(question.request.c_str()));
    const std::string type = textAt(request.value, "type");
    if (type == "front") return front(question.id);
    if (type == "permit" || type == "saveLeave") asksUser();
    if (!takesPath(type, request.value))
        return state().agents().answer(question.id, R"({"exists":true})");
    const Json event(json_object_new_object());
    json_object_object_add(event.value, "type", text("question"));
    json_object_object_add(event.value, "question", questionJson(question));
    tellPage(dumped(event.value));
}

void off(uint64_t question) {
    tellPage(R"({"type":"off","id":)" + std::to_string(question) + "}");
}

void gone(uint64_t question) {
    tellPage(R"({"type":"gone","id":)" + std::to_string(question) + "}");
}

void agentsChanged() {
    const Json event(json_object_new_object());
    json_object_object_add(event.value, "type", text("agents"));
    json_object_object_add(event.value, "agents", agentsJson());
    tellPage(dumped(event.value));
}

// Follows the switch, and runs what was put off
void look() {
    State& its = state();
    const fs::path folder = bineye::dataFolder();
    const fs::path settings = folder / "storage.json";
    std::optional<std::pair<uintmax_t, fs::file_time_type>> seen;
    bool first = true;
    // Those of BinEyes that were killed: no server may ever come to remove them
    running::runningIn(folder, true);
    for (;;) {
        std::error_code sizeError, timeError;
        const uintmax_t size = fs::file_size(settings, sizeError);
        const fs::file_time_type time = fs::last_write_time(settings, timeError);
        std::optional<std::pair<uintmax_t, fs::file_time_type>> now;
        if (!sizeError && !timeError) now = std::make_pair(size, time);
        if (first || now != seen) {
            const running::AgentSettings found = running::agentSettings(folder);
            if (found.current) {
                its.agents().allow(found.on);
                seen = now;
                first = false;
            }
        }
        std::unique_lock<std::mutex> lock(its.mutex);
        auto until = Clock::now() + LOOK_TIME;
        for (const State::Later& one : its.later) until = (std::min)(until, one.at);
        its.wake.wait_until(lock, until, [&its, until] {
            if (its.ended) return true;
            for (const State::Later& one : its.later) {
                if (one.at < until) return true;
            }
            return false;
        });
        if (its.ended) return;
        std::list<State::Later> due;
        for (auto at = its.later.begin(); at != its.later.end();) {
            const auto next = std::next(at);
            if (at->at <= Clock::now()) due.splice(due.end(), its.later, at);
            at = next;
        }
        lock.unlock();
        for (const State::Later& one : due) one.run();
    }
}

// A binding's arguments: a JSON array
class Arguments {
public:
    explicit Arguments(const std::string& request) : list_(json_tokener_parse(request.c_str())) {
        if (!json_object_is_type(list_.value, json_type_array))
            throw std::runtime_error("the arguments aren't a list");
    }
    json_object* at(size_t index, json_type type) const {
        json_object* value = index < json_object_array_length(list_.value)
                                 ? json_object_array_get_idx(list_.value, index)
                                 : nullptr;
        if (!json_object_is_type(value, type)) throw std::runtime_error("a missing argument");
        return value;
    }
    std::string textAt(size_t index) const {
        json_object* value = at(index, json_type_string);
        return {json_object_get_string(value),
                static_cast<size_t>(json_object_get_string_len(value))};
    }
    // A list's texts; none where the page gives no list
    std::vector<std::string> textsAt(size_t index) const {
        std::vector<std::string> texts;
        if (index >= json_object_array_length(list_.value)) return texts;
        json_object* list = json_object_array_get_idx(list_.value, index);
        if (!json_object_is_type(list, json_type_array)) return texts;
        for (size_t i = 0; i < json_object_array_length(list); ++i) {
            json_object* one = json_object_array_get_idx(list, i);
            if (json_object_is_type(one, json_type_string))
                texts.emplace_back(json_object_get_string(one));
        }
        return texts;
    }

private:
    Json list_;
};

std::string environment(const char* variable) {
    const char* value = std::getenv(variable);
    return value ? value : "";
}

// The program an agent's client starts, in the setup the user copies: one that keeps its place
// through updates (HOST.md, "The program in an agent's setup")
std::string setupProgram(InstallKind::Kind kind) {
    switch (kind) {
    case InstallKind::Kind::Flatpak:
        // The client is outside of the sandbox, where BinEye's own path leads nowhere
        return "flatpak";
#ifdef _WIN32
    case InstallKind::Kind::MicrosoftStore: {
        // Other programs can't start an executable of a package by its own path, only its alias
        const wchar_t* local = _wgetenv(L"LOCALAPPDATA");
        if (!local || !*local) return {};
        return (fs::path(local) / "Microsoft" / "WindowsApps" / "BinEye.exe").u8string();
    }
#endif
    case InstallKind::Kind::AppImage:
        return environment("APPIMAGE");
    case InstallKind::Kind::Snap: {
        // <the snaps' folder>/bineye/<revision>, with the commands in <the snaps' folder>/bin
        const fs::path snap(environment("SNAP"));
        return (snap.parent_path().parent_path() / "bin" / "bineye").u8string();
    }
    default:
        return InstallKind::executable().u8string();
    }
}

void bind(webview::webview& w, InstallKind::Kind kind) {
    static const std::string done = R"({"success":true})";
    BindingGuard::bindGuarded(w, "agentsReady", [](const std::string&) -> std::string {
        const Json result(json_object_new_object());
        json_object_object_add(result.value, "success", json_object_new_boolean(1));
        json_object_object_add(result.value, "agents", agentsJson());
        json_object* questions = json_object_new_array();
        for (const running::Question& question : state().agents().questions()) {
            const Json request(json_tokener_parse(question.request.c_str()));
            if (textAt(request.value, "type") != "front")
                json_object_array_add(questions, questionJson(question));
        }
        json_object_object_add(result.value, "questions", questions);
        return dumped(result.value);
    });
    BindingGuard::bindGuarded(w, "agentsFiles", [](const std::string& request) -> std::string {
        const Arguments arguments(request);
        std::vector<fs::path> files;
        for (const std::string& path : arguments.textsAt(0)) files.push_back(fs::u8path(path));
        state().agents().holds(files);
        return done;
    });
    BindingGuard::bindGuarded(w, "agentsUsed", [](const std::string&) -> std::string {
        state().agents().used();
        state().agents().lookAgain();
        return done;
    });
    BindingGuard::bindGuarded(w, "agentsAnswer", [](const std::string& request) -> std::string {
        const Arguments arguments(request);
        const int64_t id = json_object_get_int64(arguments.at(0, json_type_int));
        std::map<std::string, std::string> files;
        for (const std::string& file : arguments.textsAt(2)) {
            const auto path = bineye::bitsmixer::host::EngineHost::instance().pathOf(file);
            if (path && !path->empty()) files[file] = *path;
        }
        state().agents().answer(static_cast<uint64_t>(id), arguments.textAt(1), files);
        return done;
    });
    BindingGuard::bindGuarded(w, "agentsStop", [](const std::string& request) -> std::string {
        state().agents().stop(Arguments(request).textAt(0));
        return done;
    });
    BindingGuard::bindGuarded(w, "agentsSetup", [kind](const std::string&) -> std::string {
        const std::string program = setupProgram(kind);
        const Json result(json_object_new_object());
        json_object_object_add(result.value, "success", json_object_new_boolean(!program.empty()));
        json_object_object_add(result.value, "program", text(program));
        json_object* args = json_object_new_array();
        json_object* env = json_object_new_object();
        if (kind == InstallKind::Kind::Flatpak) {
            // Many clients start a server with few of the session's variables. Without this one
            // Flatpak doesn't find the portal, and the server sees none of the folders picked
            json_object_object_add(env, "XDG_RUNTIME_DIR", text(environment("XDG_RUNTIME_DIR")));
            json_object_array_add(args, text("run"));
            json_object_array_add(args, text(InstallKind::flatpakId()));
        }
        json_object_array_add(args, text("--mcp"));
        json_object_object_add(result.value, "args", args);
        json_object_object_add(result.value, "env", env);
        // macOS runs a copy opened where it was unpacked from a place that changes at each start
        const bool moves = kind == InstallKind::Kind::MacOS &&
                           program.find("/AppTranslocation/") != std::string::npos;
        json_object_object_add(result.value, "translocated", json_object_new_boolean(moves));
        return dumped(result.value);
    });
}

} // namespace

void start(webview::webview& w, InstallKind::Kind kind, const std::string& version) {
    State& its = state();
    its.view = &w;
    its.window = std::make_unique<running::Window>(
        bineye::dataFolder(), version, running::Window::Events{asked, off, gone, agentsChanged});
    if (its.window->id().empty())
        fmtprintln("[Agents] No entry could be made: agents can't find this window");
    HostStorage::otherWindowsBy([own = its.window->id()] {
        std::vector<std::string> ids;
        for (const running::Running& entry : running::runningIn(bineye::dataFolder(), false))
            if (entry.id != own) ids.push_back(entry.id);
        return ids;
    });
    bind(w, kind);
    // macOS ends the app inside exit(), where main never reaches its own shutdown()
    std::atexit(shutdown);
    its.thread = std::thread(look);
}

std::string windowId() {
    return state().window ? state().window->id() : std::string();
}

void shutdown() {
    State& its = state();
    {
        std::lock_guard<std::mutex> lock(its.mutex);
        if (its.ended || !its.window) return;
        its.ended = true;
    }
    its.wake.notify_all();
    its.thread.join();
    // Not `reset`: it empties the pointer before the destructor, whose connections' threads still
    // tell of agents through it until they end
    delete its.window.get();
    (void)its.window.release();
}

} // namespace AgentHost
