#include "HostStorage.h"
#include "../utils/BindingGuard.h"
#include <chrono>
#include <cstdlib>
#include <ctime>
#include <fstream>
#include <mutex>
#include <optional>
#include <random>
#include <sstream>
#include <fmt/format.h>
#include <json-c/json.h>
#include "FileSystemBindings.h"
#include "Console.h"
#include "Server.h"

#ifdef _WIN32
#include <windows.h>
#else
#include <unistd.h>
#endif

namespace HostStorage {

namespace fs = std::filesystem;

// Guards the file within this process (the server thread reads, the UI thread writes). Between
// processes, the atomic replace keeps the file whole: the last write wins.
static std::mutex fileMutex;
// The kept file's name after an unreadable file was put aside, until a read reports it
static std::optional<std::string> pendingUnreadable;
// Set when an unreadable file couldn't be put aside: nothing is written over it
static bool writesBlocked = false;
// Asked by the init script, so that only this process's page can read the file over HTTP
static std::string token;

fs::path directory() {
#ifdef _WIN32
    // The wide variable: a narrow one would be in the ANSI code page (a Greek user name)
    const wchar_t* appData = _wgetenv(L"APPDATA");
    if (appData && *appData) {
        return fs::path(appData) / "BinEye";
    }
    const wchar_t* profile = _wgetenv(L"USERPROFILE");
    return fs::path(profile ? profile : L".") / "AppData" / "Roaming" / "BinEye";
#elif defined(__APPLE__)
    const char* home = std::getenv("HOME");
    return fs::path(home ? home : ".") / "Library" / "Application Support" / "BinEye";
#else
    const char* dataHome = std::getenv("XDG_DATA_HOME");
    if (dataHome && *dataHome) {
        return fs::path(dataHome) / "BinEye";
    }
    const char* home = std::getenv("HOME");
    return fs::path(home ? home : ".") / ".local" / "share" / "BinEye";
#endif
}

static fs::path filePath() {
    return directory() / FILE_NAME;
}

static unsigned long processId() {
#ifdef _WIN32
    return GetCurrentProcessId();
#else
    return static_cast<unsigned long>(getpid());
#endif
}

static std::string createToken() {
    std::random_device random;
    std::string result;
    for (int i = 0; i < 4; ++i) {
        result += fmt::format("{:08x}", random());
    }
    return result;
}

static std::string writeResponse(bool success, const std::string& error = "") {
    return FileSystemBindings::createJsonResponse(success, "", error);
}

enum class ReadStatus { Ok, Missing, Failed };

// Reads the whole file. On Windows the file is shared for delete, so another process can replace
// it while it is being read.
static ReadStatus readBytes(const fs::path& path, std::string& out) {
#ifdef _WIN32
    HANDLE file = CreateFileW(path.c_str(), GENERIC_READ,
                              FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                              OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
        DWORD error = GetLastError();
        return error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND
            ? ReadStatus::Missing
            : ReadStatus::Failed;
    }

    out.clear();
    char buffer[64 * 1024];
    DWORD read = 0;
    BOOL ok = TRUE;
    while ((ok = ReadFile(file, buffer, sizeof(buffer), &read, nullptr)) && read > 0) {
        out.append(buffer, read);
    }
    CloseHandle(file);
    return ok ? ReadStatus::Ok : ReadStatus::Failed;
#else
    std::error_code ec;
    if (!fs::exists(path, ec)) {
        return ec ? ReadStatus::Failed : ReadStatus::Missing;
    }
    std::ifstream file(path, std::ios::in | std::ios::binary);
    if (!file.is_open()) {
        return ReadStatus::Failed;
    }
    std::stringstream buffer;
    buffer << file.rdbuf();
    out = buffer.str();
    return file.bad() ? ReadStatus::Failed : ReadStatus::Ok;
#endif
}

// A whole JSON object (nothing but whitespace after it) whose values are all strings
static bool isStorageObject(const std::string& json) {
    json_tokener* tokener = json_tokener_new();
    if (!tokener) {
        return false;
    }
    json_object* value =
        json_tokener_parse_ex(tokener, json.c_str(), static_cast<int>(json.size()));
    bool valid = value && json_tokener_get_error(tokener) == json_tokener_success;

    if (valid) {
        size_t end = json_tokener_get_parse_end(tokener);
        valid = json.find_first_not_of(" \t\r\n", end) == std::string::npos;
    }
    if (valid) {
        valid = json_object_get_type(value) == json_type_object;
    }
    if (valid) {
        json_object_object_foreach(value, key, entry) {
            (void)key;
            if (json_object_get_type(entry) != json_type_string) {
                valid = false;
                break;
            }
        }
    }

    if (value) {
        json_object_put(value);
    }
    json_tokener_free(tokener);
    return valid;
}

// `storage.unreadable.20261029T124651.123Z.json` (no colons: not allowed in Windows file names)
static std::string unreadableName() {
    auto now = std::chrono::system_clock::now();
    auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()) % 1000;
    std::time_t seconds = std::chrono::system_clock::to_time_t(now);
    std::tm utc{};
#ifdef _WIN32
    gmtime_s(&utc, &seconds);
#else
    gmtime_r(&seconds, &utc);
#endif
    char stamp[32];
    std::strftime(stamp, sizeof(stamp), "%Y%m%dT%H%M%S", &utc);
    return fmt::format("storage.unreadable.{}.{:03d}Z.json", stamp, static_cast<int>(ms.count()));
}

// Moves an unreadable file aside; the kept name, or nullopt when it couldn't be moved
static std::optional<std::string> keepAside(const fs::path& path) {
    std::string name = unreadableName();
    std::error_code ec;
    fs::rename(path, path.parent_path() / name, ec);
    if (ec) {
        fmtprint("[Storage] Could not keep the unreadable file aside: {}\n", ec.message());
        return std::nullopt;
    }
    fmtprint("[Storage] The file could not be read; kept as {}\n", name);
    return name;
}

// Writes `bytes` to a temp file in the same folder, then replaces `target` with it
static bool writeAtomically(const fs::path& target, const std::string& bytes) {
    fs::path temp = target;
    temp += fmt::format(".{}.tmp", processId());

#ifdef _WIN32
    HANDLE file = CreateFileW(temp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS,
                              FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
        return false;
    }
    size_t offset = 0;
    bool written = true;
    while (offset < bytes.size()) {
        DWORD chunk = static_cast<DWORD>(std::min<size_t>(bytes.size() - offset, 1 << 20));
        DWORD done = 0;
        if (!WriteFile(file, bytes.data() + offset, chunk, &done, nullptr) || done == 0) {
            written = false;
            break;
        }
        offset += done;
    }
    written = written && FlushFileBuffers(file);
    CloseHandle(file);

    if (written) {
        // A reader without FILE_SHARE_DELETE (an editor, a virus scanner) makes the replace fail
        // for a moment: retry briefly
        for (int attempt = 0; attempt < 10; ++attempt) {
            if (MoveFileExW(temp.c_str(), target.c_str(),
                            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
                return true;
            }
            DWORD error = GetLastError();
            if (error != ERROR_ACCESS_DENIED && error != ERROR_SHARING_VIOLATION) {
                break;
            }
            Sleep(20);
        }
    }
    DeleteFileW(temp.c_str());
    return false;
#else
    {
        std::ofstream file(temp, std::ios::out | std::ios::binary | std::ios::trunc);
        if (!file.is_open()) {
            return false;
        }
        file.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
        file.close();
        if (file.fail()) {
            std::error_code ec;
            fs::remove(temp, ec);
            return false;
        }
    }
    // rename() replaces the target atomically
    std::error_code ec;
    fs::rename(temp, target, ec);
    if (ec) {
        fs::remove(temp, ec);
        return false;
    }
    return true;
#endif
}

// The file's object (`{}` when there is none), or nullopt when it can't be read. An unreadable
// file is kept aside and reads as `{}`.
static std::optional<std::string> readStorage() {
    std::lock_guard<std::mutex> lock(fileMutex);
    fs::path path = filePath();
    std::string content;

    switch (readBytes(path, content)) {
    case ReadStatus::Missing:
        return std::string("{}");
    case ReadStatus::Failed:
        fmtprint("[Storage] Could not read {}\n", path.u8string());
        return std::nullopt;
    case ReadStatus::Ok:
        break;
    }

    if (isStorageObject(content)) {
        return content;
    }

    auto kept = keepAside(path);
    if (!kept) {
        writesBlocked = true;
        return std::nullopt;
    }
    pendingUnreadable = kept;
    return std::string("{}");
}

std::string writeStorage(const std::string& json) {
    if (!isStorageObject(json)) {
        return writeResponse(false, FileSystemBindings::FSB_ERROR_INVALID_ARGUMENTS);
    }

    std::lock_guard<std::mutex> lock(fileMutex);
    if (writesBlocked) {
        return writeResponse(false, FileSystemBindings::FSB_ERROR_FILE_WRITE_FAILED);
    }

    std::error_code ec;
    fs::create_directories(directory(), ec);
    if (!writeAtomically(filePath(), json)) {
        fmtprint("[Storage] Could not write {}\n", filePath().u8string());
        return writeResponse(false, FileSystemBindings::FSB_ERROR_FILE_WRITE_FAILED);
    }
    return writeResponse(true);
}

void registerRoutes(httplib::Server& svr) {
    if (token.empty()) {
        token = createToken();
    }

    svr.Get(ROUTE, [](const httplib::Request& req, httplib::Response& res) {
        res.set_header("Cache-Control", "no-store");
#ifdef BINEYE_DEBUG
        // In development the page comes from the Vite dev server (another origin)
        res.set_header("Access-Control-Allow-Origin", Server::getUrl());
#endif
        if (req.get_param_value("token") != token) {
            res.status = 403;
            res.set_content("Forbidden", "text/plain");
            return;
        }

        auto storage = readStorage();
        if (!storage) {
            res.status = 500;
            res.set_content("The storage file could not be read", "text/plain");
            return;
        }

        std::string unreadable = "null";
        {
            std::lock_guard<std::mutex> lock(fileMutex);
            if (pendingUnreadable) {
                json_object* name = json_object_new_string(pendingUnreadable->c_str());
                unreadable = json_object_to_json_string(name);
                json_object_put(name);
                pendingUnreadable.reset();
            }
        }

        res.set_content("{\"storage\":" + *storage + ",\"unreadable\":" + unreadable + "}",
                        "application/json");
    });
}

void registerBindings(webview::webview& w, int serverPort) {
    if (token.empty()) {
        token = createToken();
    }

    // Write the storage file
    // Args: [json]: the whole object, as a string
    BindingGuard::bindGuarded(w, "writeStorage", [](const std::string& args) -> std::string {
        json_object* jarr = json_tokener_parse(args.c_str());
        if (!jarr || json_object_get_type(jarr) != json_type_array ||
            json_object_array_length(jarr) < 1) {
            if (jarr) json_object_put(jarr);
            return writeResponse(false, FileSystemBindings::FSB_ERROR_INVALID_ARGUMENTS);
        }

        json_object* jjson = json_object_array_get_idx(jarr, 0);
        if (json_object_get_type(jjson) != json_type_string) {
            json_object_put(jarr);
            return writeResponse(false, FileSystemBindings::FSB_ERROR_INVALID_ARGUMENTS);
        }

        std::string json(json_object_get_string(jjson),
                         static_cast<size_t>(json_object_get_string_len(jjson)));
        json_object_put(jarr);

        return writeStorage(json);
    });

    // Synchronous, before the page's scripts. Only in the app's own top-level document: another
    // document (the initial blank page, a frame) would take the unreadable notice.
    std::string storageUrl =
        fmt::format("http://localhost:{}{}?token={}", serverPort, ROUTE, token);
    std::string jsCode = fmt::format(R"(
        (function () {{
            if (window !== window.top || location.origin !== '{}') return;
            var storage = null;
            var unreadable = null;
            try {{
                var xhr = new XMLHttpRequest();
                xhr.open('GET', '{}', false);
                xhr.send();
                if (xhr.status === 200) {{
                    var result = JSON.parse(xhr.responseText);
                    storage = result.storage;
                    unreadable = result.unreadable;
                }} else {{
                    console.error('BinEye: the storage file could not be read (' + xhr.status + ')');
                }}
            }} catch (error) {{
                console.error('BinEye: the storage file could not be read', error);
            }}
            window.bineye = window.bineye || {{}};
            window.bineye.storage = storage;
            window.bineye.storageUnreadable = unreadable;
        }})();
    )",
        Server::getUrl(),
        storageUrl
    );

    w.init(jsCode);
    fmtprint("[Storage] File: {}\n", filePath().u8string());
}

} // namespace HostStorage
