#pragma once

#include <string>
#include <webview.h>

namespace ClipboardBindings {

// Helper function to create JSON response
std::string createJsonResponse(bool success, const std::string& error = "");

// Platform-specific clipboard functions
bool setClipboardText(const std::string& text);

// Register bindings with webview
void registerBindings(webview::webview& w);

} // namespace ClipboardBindings
