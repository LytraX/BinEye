#pragma once

// The desktop app's storage file (docs/en/architecture/HOST.md): one JSON object of string values
// by key, in the per-user app data folder. It holds what the browser keeps in localStorage (the
// session, its kept copies, the settings), since the UI's origin (a random port) changes on every
// launch.
//
// - The page reads it synchronously at document creation (an init script fetches it from the
//   embedded server with a per-process token), so a reload sees the current file.
// - The page writes it through the `writeStorage` binding: the whole object, atomically (a temp
//   file in the same folder, then a replace).
// - A file that can't be read as such an object is kept aside under
//   `storage.unreadable.<UTC time>.json` (never deleted) and the page starts empty; the next read
//   tells the page the kept file's name, once.
// - Each read and write gives the file's change stamp (size and modification time); a later read
//   with the stamp the page last saw answers "unchanged" without reading the file while it holds.
//   A later read that finds no file, or an unreadable one, is "nothing to take in": the page keeps
//   what it holds (only the first read at load starts empty).

#include <filesystem>
#include <functional>
#include <string>
#include <vector>
#include <httplib.h>
#include <webview.h>

namespace HostStorage {

constexpr const char* FILE_NAME = "storage.json";
// Route of the embedded server that serves the file to the init script
constexpr const char* ROUTE = "/__bineye/storage";

/// The folder of the storage file: `%APPDATA%\BinEye` on Windows,
/// `~/Library/Application Support/BinEye` on macOS, `$XDG_DATA_HOME/BinEye`
/// (`~/.local/share/BinEye`) on Linux.
std::filesystem::path directory();

/// Registers the route that serves the file. Before any catch-all route.
void registerRoutes(httplib::Server& svr);

/// Gives the ids of the other BinEyes that run now, for the page (`window.bineye.otherWindows`).
/// Called on the server's thread. Before the page is loaded.
void otherWindowsBy(std::function<std::vector<std::string>()> others);

/// Registers `writeStorage` and the init script that sets `window.bineye.storage` and
/// `window.bineye.storageUnreadable`. `serverPort` is the embedded server's port.
void registerBindings(webview::webview& w, int serverPort);

/// Validates `json` (an object of string values) and writes it atomically. Returns the binding's
/// result: `{"success":true}` or `{"success":false,"error":"..."}`. With `since`, nothing is written
/// when the file has another change stamp now (`file-changed`).
std::string writeStorage(const std::string& json, const std::string& since = "");

} // namespace HostStorage
