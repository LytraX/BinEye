#pragma once

#include <functional>
#include <string>
#include <vector>
#include <webview.h>

namespace FileSystemBindings {

// Error codes
constexpr const char* FSB_ERROR_USER_CANCELLED = "user-cancelled";
constexpr const char* FSB_ERROR_INVALID_ARGUMENTS = "invalid-arguments";
constexpr const char* FSB_ERROR_FILE_NOT_FOUND = "file-not-found";
constexpr const char* FSB_ERROR_FILE_READ_FAILED = "file-read-failed";
constexpr const char* FSB_ERROR_FILE_WRITE_FAILED = "file-write-failed";
constexpr const char* FSB_ERROR_FILE_READ_ONLY = "file-read-only";
constexpr const char* FSB_ERROR_FOLDER_READ_ONLY = "folder-read-only";
constexpr const char* FSB_ERROR_SAVE_FILE_OPEN = "save-file-open";
constexpr const char* FSB_ERROR_DISK_FULL = "disk-full";
constexpr const char* FSB_ERROR_SAVE_STAGE_KEPT = "save-stage-kept";
constexpr const char* FSB_ERROR_FILE_CHANGED = "file-changed";
constexpr const char* FSB_ERROR_UNSUPPORTED_PLATFORM = "unsupported-platform";

// Helper functions
std::vector<std::string> split(const std::string& str, char delimiter);
std::string createJsonResponse(bool success, const std::string& data = "", const std::string& error = "");
std::string createPathResponse(bool success, const std::string& path = "", const std::string& error = "");
// The files chosen in a dialog for several: `paths`, and the first as `path`
std::string createPathsResponse(const std::vector<std::string>& paths);

// What the open dialog chooses. `folder`: a folder, not a file, and the filter is not used.
// `hidden`: a file, with those shown that the system hides, as macOS and GTK do with a name that
// begins with a dot
enum class Pick { file, files, folder, hidden };

// Platform-specific dialog functions. `folder`: where the dialog starts, the one
// the page remembers (src-app/utils/dialog-folders.ts); empty, or one that isn't a folder, is the
// OS's own choice
#ifdef _WIN32
// The open dialog on a thread of its own, owned by BinEye's window: `done` gets the path response
// once, from that thread, as soon as the user presses Open, or the cancel when it ends
void showOpenDialogAsync(const std::string& filterName, const std::string& filterExtensions,
                         const std::string& folder, std::function<void(const std::string&)> done,
                         Pick pick = Pick::file);
#else
std::string showOpenDialog(const std::string& filterName, const std::string& filterExtensions,
                           const std::string& folder, Pick pick = Pick::file);
#endif
std::string showSaveDialog(const std::string& suggestedName, const std::string& filterName,
                           const std::string& filterExtensions, const std::string& defaultExt,
                           const std::string& folder);

// File I/O functions. Paths are UTF-8; files are read and written as bytes (no newline
// translation on Windows).
std::string readFile(const std::string& path);
// `was`: the file's mark (FileMark.h) as the page knows it: another program's version stays
std::string writeFile(const std::string& path, const std::string& data, const std::string& was = {});
std::string writeBinaryFile(const std::string& path, const std::string& base64);

// Register bindings with webview
void registerBindings(webview::webview& w);

} // namespace FileSystemBindings
