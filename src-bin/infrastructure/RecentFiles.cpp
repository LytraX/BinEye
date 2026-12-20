#include "RecentFiles.h"

#include <cstdlib>
#include <filesystem>
#include <json-c/json.h>
#include <mutex>
#include <optional>
#include <string>
#include <system_error>
#include <thread>
#include <utility>

#ifdef _WIN32
#include <windows.h>
#else
#include <cerrno>
#include <sys/stat.h>
#endif

#include "../utils/BindingGuard.h"
#include "FileSystemBindings.h"
#ifdef BINEYE_HAS_ENGINE
#include "../bitsmixer/Bindings.h"
#include "identity.h"
#endif

namespace fs = std::filesystem;

namespace RecentFiles {

namespace {

// Never destroyed: a look may end while the process does
struct Ending {
    std::mutex mutex;
    bool ended = false;
};
Ending& ending() {
    static Ending* one = new Ending;
    return *one;
}

enum class Found { There, Gone, Unknown };

// Gone only when the system says that nothing is there: a server that doesn't answer, or a folder
// that can't be read, tells nothing of the file
Found look(const fs::path& path) {
#ifdef _WIN32
    if (GetFileAttributesW(path.c_str()) != INVALID_FILE_ATTRIBUTES) return Found::There;
    const DWORD error = GetLastError();
    return error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND ||
            error == ERROR_INVALID_DRIVE
        ? Found::Gone
        : Found::Unknown;
#else
    struct stat info{};
    if (::stat(path.c_str(), &info) == 0) return Found::There;
    return errno == ENOENT || errno == ENOTDIR ? Found::Gone : Found::Unknown;
#endif
}

std::string lookResult(const std::string& utf8) {
    using namespace FileSystemBindings;
    const fs::path path = fs::u8path(utf8);
    switch (look(path)) {
    case Found::Gone:
        return createPathResponse(false, "", FSB_ERROR_FILE_NOT_FOUND);
    case Found::Unknown:
        return createPathResponse(false, "", FSB_ERROR_FILE_READ_FAILED);
    case Found::There:
        break;
    }
#ifdef BINEYE_HAS_ENGINE
    if (const std::optional<fs::path> real = bineye::running::resolved(path))
        return createPathResponse(true, real->u8string());
#endif
    return createPathResponse(true, utf8);
}

std::optional<std::string> firstText(const std::string& args) {
    json_object* list = json_tokener_parse(args.c_str());
    std::optional<std::string> text;
    if (list && json_object_get_type(list) == json_type_array &&
        json_object_array_length(list) > 0) {
        json_object* first = json_object_array_get_idx(list, 0);
        if (first && json_object_get_type(first) == json_type_string)
            text = json_object_get_string(first);
    }
    if (list) json_object_put(list);
    return text;
}

} // namespace

void registerBindings(webview::webview& w) {
    using namespace FileSystemBindings;
    // macOS ends the app inside exit(), where main never reaches its own shutdown()
    std::atexit(shutdown);

    // A thread for each: one folder that sleeps holds up no other file's answer
    BindingGuard::bindGuardedAsync(
        w, "lookForFile", [](const std::string& args, BindingGuard::Done done) {
            std::optional<std::string> path = firstText(args);
            if (!path) {
                done(createPathResponse(false, "", FSB_ERROR_INVALID_ARGUMENTS));
                return;
            }
            std::thread([path = std::move(*path), done = std::move(done)] {
                std::string result;
                try {
                    result = lookResult(path);
                } catch (const std::exception&) {
                    result = createPathResponse(false, "", FSB_ERROR_FILE_READ_FAILED);
                }
                Ending& end = ending();
                std::lock_guard<std::mutex> lock(end.mutex);
                if (!end.ended) done(result);
            }).detach();
        });

    // The engine's host opens only paths the user chose in this session (EngineHost.h): a recent
    // one was chosen in an earlier one
    BindingGuard::bindGuarded(w, "approveRecent", [](const std::string& args) -> std::string {
        const std::optional<std::string> path = firstText(args);
        if (!path) return createJsonResponse(false, "", FSB_ERROR_INVALID_ARGUMENTS);
#ifdef BINEYE_HAS_ENGINE
        BitsMixerBindings::approveHandedFile(*path);
#endif
        return createJsonResponse(true);
    });
}

void shutdown() {
    Ending& end = ending();
    std::lock_guard<std::mutex> lock(end.mutex);
    end.ended = true;
}

} // namespace RecentFiles
