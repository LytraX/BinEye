#include "HostStorage.h"
#include "AtomicFile.h"
#include "FileLock.h"
// By its path: the shared C++ folder as an include folder would shadow system headers (uuid/uuid.h)
#include "../../src-shared/cpp/bineye/core/data_folder.h"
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
// processes, the atomic replace keeps the file whole for a reader, and writers take turns by a lock.
static std::mutex fileMutex;
// The kept file's name after an unreadable file was put aside, until a read reports it
static std::optional<std::string> pendingUnreadable;
// Set when an unreadable file couldn't be put aside: nothing is written over it
static bool writesBlocked = false;
static std::function<std::vector<std::string>()> otherWindows;
// Asked by the init script, so that only this process's page can read the file over HTTP
static std::string token;

fs::path directory() {
    return bineye::dataFolder();
}

static constexpr const char* LOCK_NAME = "storage.lock";
// On the UI thread; another window's write takes milliseconds
static constexpr int LOCK_WAIT_MS = 1000;

static fs::path filePath() {
    return directory() / FILE_NAME;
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

// The file's change stamp: its size and modification time, `"0"` when there is no file. Another
// window's write (an atomic replace) changes it; reading it costs no read of the file.
static std::string fileStamp(const fs::path& path) {
    std::error_code ec;
    auto size = fs::file_size(path, ec);
    if (ec) {
        return "0";
    }
    auto time = fs::last_write_time(path, ec);
    if (ec) {
        return "0";
    }
    return fmt::format("{}-{}", size, time.time_since_epoch().count());
}

// What a read found
struct StorageRead {
    // The file's object; `{}` when there is none or it was kept aside as unreadable
    std::string content;
    // No file, or an unreadable one kept aside: what the page holds must not be replaced by `{}`
    bool empty = false;
    std::string stamp;
};

// The file read, or nullopt when it can't be read. An unreadable file is kept aside and reads as
// `{}`.
static std::optional<StorageRead> readStorage() {
    std::lock_guard<std::mutex> lock(fileMutex);
    fs::path path = filePath();
    std::string content;
    // The temp files a window killed mid-write left, at this process's first read
    static bool swept = false;
    if (!swept) {
        swept = true;
        AtomicFile::sweep(path.parent_path(), path.filename().u8string() + ".");
    }

    std::string stamp = fileStamp(path);
    switch (readBytes(path, content)) {
    case ReadStatus::Missing:
        return StorageRead{"{}", true, "0"};
    case ReadStatus::Failed:
        fmtprint("[Storage] Could not read {}\n", path.u8string());
        return std::nullopt;
    case ReadStatus::Ok:
        break;
    }

    if (isStorageObject(content)) {
        return StorageRead{std::move(content), false, stamp};
    }

    auto kept = keepAside(path);
    if (!kept) {
        writesBlocked = true;
        return std::nullopt;
    }
    pendingUnreadable = kept;
    return StorageRead{"{}", true, "0"};
}

std::string writeStorage(const std::string& json, const std::string& since) {
    if (!isStorageObject(json)) {
        return writeResponse(false, FileSystemBindings::FSB_ERROR_INVALID_ARGUMENTS);
    }

    std::lock_guard<std::mutex> lock(fileMutex);
    if (writesBlocked) {
        return writeResponse(false, FileSystemBindings::FSB_ERROR_FILE_WRITE_FAILED);
    }

    std::error_code ec;
    fs::create_directories(directory(), ec);
    // From the stamp's check to the new stamp, no other window writes: its write would be lost under
    // this one, or its stamp taken for this one's. A folder that can't lock is written all the same
    const FileLock turn(directory() / LOCK_NAME, LOCK_WAIT_MS);

    // Another window's write since the page read the file: the page takes it in and writes again
    if (!since.empty()) {
        const std::string now = fileStamp(filePath());
        if (now != since && now != "0")
            return writeResponse(false, FileSystemBindings::FSB_ERROR_FILE_CHANGED);
    }

    if (!AtomicFile::write(filePath(), json)) {
        fmtprint("[Storage] Could not write {}\n", filePath().u8string());
        return writeResponse(false, FileSystemBindings::FSB_ERROR_FILE_WRITE_FAILED);
    }
    // The stamp of the file as written: the page's next read can skip it while it stays
    return FileSystemBindings::createJsonResponse(true, fileStamp(filePath()), "");
}

void otherWindowsBy(std::function<std::vector<std::string>()> others) {
    otherWindows = std::move(others);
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

        if (req.has_param("windows")) {
            json_object* ids = json_object_new_array();
            if (otherWindows) {
                for (const std::string& id : otherWindows()) {
                    json_object_array_add(ids, json_object_new_string(id.c_str()));
                }
            }
            res.set_content(otherWindows ? json_object_to_json_string(ids) : "null",
                            "application/json");
            json_object_put(ids);
            return;
        }

        // `since`: the stamp the page last saw; while the file still has it, nothing is read
        std::string since = req.get_param_value("since");
        if (!since.empty()) {
            std::string stamp;
            {
                std::lock_guard<std::mutex> lock(fileMutex);
                stamp = fileStamp(filePath());
            }
            if (stamp == since && stamp != "0") {
                res.set_content("{\"unchanged\":true}", "application/json");
                return;
            }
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

        json_object* stamp = json_object_new_string(storage->stamp.c_str());
        std::string stampJson = json_object_to_json_string(stamp);
        json_object_put(stamp);
        res.set_content("{\"storage\":" + storage->content + ",\"unreadable\":" + unreadable +
                            ",\"empty\":" + (storage->empty ? "true" : "false") +
                            ",\"stamp\":" + stampJson + "}",
                        "application/json");
    });
}

void registerBindings(webview::webview& w, int serverPort) {
    if (token.empty()) {
        token = createToken();
    }

    // Write the storage file
    // Args: [json, since]: the whole object, as a string, and the change stamp the file must still
    // have, if any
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
        json_object* jsince =
            json_object_array_length(jarr) > 1 ? json_object_array_get_idx(jarr, 1) : nullptr;
        const std::string since = jsince && json_object_get_type(jsince) == json_type_string
            ? json_object_get_string(jsince)
            : "";
        json_object_put(jarr);

        return writeStorage(json, since);
    });

    // Synchronous, before the page's scripts. Only in the app's own top-level document: another
    // document (the initial blank page, a frame) would take the unreadable notice.
    std::string storageUrl =
        fmt::format("http://localhost:{}{}?token={}", serverPort, ROUTE, token);
    std::string jsCode = fmt::format(R"(
        (function () {{
            if (window !== window.top || location.origin !== '{}') return;
            function read(query) {{
                try {{
                    var xhr = new XMLHttpRequest();
                    xhr.open('GET', '{}' + (query || ''), false);
                    xhr.send();
                    if (xhr.status === 200) return JSON.parse(xhr.responseText);
                    console.error('BinEye: the storage file could not be read (' + xhr.status + ')');
                }} catch (error) {{
                    console.error('BinEye: the storage file could not be read', error);
                }}
                return null;
            }}
            var result = read();
            window.bineye = window.bineye || {{}};
            window.bineye.storage = result ? result.storage : null;
            window.bineye.storageUnreadable = result ? result.unreadable : null;
            window.bineye.storageStamp = result ? result.stamp : null;
            // Read again later (another window's writes), skipped while the file keeps the stamp
            // `since`: 'unchanged'; 'none' when there is nothing to take in (no file, an unreadable
            // one kept aside, a failed read: this window's values stay); else the content
            window.bineye.readStorage = function (since) {{
                var again = read(since ? '&since=' + encodeURIComponent(since) : '');
                if (!again) return {{ status: 'none' }};
                if (again.unchanged) return {{ status: 'unchanged' }};
                if (again.empty || again.unreadable) return {{ status: 'none' }};
                return {{ status: 'changed', storage: again.storage, stamp: again.stamp }};
            }};
            window.bineye.otherWindows = function () {{
                return read('&windows=1');
            }};
        }})();
    )",
        Server::getUrl(),
        storageUrl
    );

    w.init(jsCode);
    fmtprint("[Storage] File: {}\n", filePath().u8string());
}

} // namespace HostStorage
