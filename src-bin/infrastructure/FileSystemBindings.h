#pragma once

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
constexpr const char* FSB_ERROR_UNSUPPORTED_PLATFORM = "unsupported-platform";

// Helper functions (kept inline for simplicity)
std::vector<std::string> split(const std::string& str, char delimiter);
std::string createJsonResponse(bool success, const std::string& data = "", const std::string& error = "");
std::string createPathResponse(bool success, const std::string& path = "", const std::string& error = "");

// Platform-specific dialog functions
std::string showOpenDialog(const std::string& filterName, const std::string& filterExtensions);
std::string showSaveDialog(const std::string& suggestedName, const std::string& filterName,
                           const std::string& filterExtensions, const std::string& defaultExt);

// File I/O functions. Paths are UTF-8; files are read and written as bytes (no newline
// translation on Windows).
std::string readFile(const std::string& path);
std::string writeFile(const std::string& path, const std::string& data);
std::string writeBinaryFile(const std::string& path, const std::string& base64);

// Decode standard base64 (padding required, no line breaks); false for invalid input
bool decodeBase64(const std::string& base64, std::string& out);

// Register bindings with webview
void registerBindings(webview::webview& w);

} // namespace FileSystemBindings
