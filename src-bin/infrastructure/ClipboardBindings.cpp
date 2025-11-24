#include "ClipboardBindings.h"
#include <webview.h>
#include <string>
#include <json-c/json.h>

#ifdef _WIN32
#include <windows.h>
#elif defined(__APPLE__)
#include <AppKit/AppKit.h>
#elif defined(__linux__)
#include <gtk/gtk.h>
#endif

namespace ClipboardBindings {

// Helper function to create JSON response
std::string createJsonResponse(bool success, const std::string& error) {
    json_object* jobj = json_object_new_object();
    json_object_object_add(jobj, "success", json_object_new_boolean(success));

    if (!error.empty()) {
        json_object_object_add(jobj, "error", json_object_new_string(error.c_str()));
    }

    const char* json_str = json_object_to_json_string(jobj);
    std::string result(json_str);
    json_object_put(jobj);

    return result;
}

#ifdef _WIN32
bool setClipboardText(const std::string& text) {
    if (!OpenClipboard(nullptr)) {
        return false;
    }

    EmptyClipboard();

    // Calculate buffer size (including null terminator)
    int size_needed = MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, NULL, 0);
    HGLOBAL hGlob = GlobalAlloc(GMEM_MOVEABLE, size_needed * sizeof(wchar_t));
    
    if (!hGlob) {
        CloseClipboard();
        return false;
    }

    wchar_t* dst = (wchar_t*)GlobalLock(hGlob);
    MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, dst, size_needed);
    GlobalUnlock(hGlob);

    if (!SetClipboardData(CF_UNICODETEXT, hGlob)) {
        GlobalFree(hGlob);
        CloseClipboard();
        return false;
    }

    CloseClipboard();

    return true;
}
#elif defined(__APPLE__)
bool setClipboardText(const std::string& text) {
    @autoreleasepool {
        NSPasteboard* pasteboard = [NSPasteboard generalPasteboard];
        [pasteboard clearContents];
        NSString* nsText = [[NSString alloc] initWithBytes:text.data()
                                                    length:text.size()
                                                  encoding:NSUTF8StringEncoding];
        if (!nsText) return false;
        return [pasteboard setString:nsText forType:NSPasteboardTypeString];
    }
}
#elif defined(__linux__)
bool setClipboardText(const std::string& text) {
    GtkClipboard* clipboard = gtk_clipboard_get(GDK_SELECTION_CLIPBOARD);
    gtk_clipboard_set_text(clipboard, text.c_str(), -1);
    gtk_clipboard_store(clipboard);
    return true;
}
#else
bool setClipboardText(const std::string& text) {
    return false;
}
#endif

void registerBindings(webview::webview& w) {
    // Write text to clipboard
    // Args: [text]
    w.bind("clipboardWriteText", [](const std::string& args) -> std::string {
        std::string text;

        // Parse JSON args
        if (!args.empty() && args != "[]") {
            json_object* jarr = json_tokener_parse(args.c_str());
            if (!jarr || json_object_get_type(jarr) != json_type_array) {
                if (jarr) json_object_put(jarr);
                return createJsonResponse(false, "Invalid arguments");
            }

            int len = json_object_array_length(jarr);
            if (len > 0) {
                json_object* jtext = json_object_array_get_idx(jarr, 0);
                if (json_object_get_type(jtext) == json_type_string) {
                    text = json_object_get_string(jtext);
                }
            }
            json_object_put(jarr);
        }

        if (setClipboardText(text)) {
            return createJsonResponse(true);
        } else {
            return createJsonResponse(false, "Failed to write to clipboard");
        }
    });
}

} // namespace ClipboardBindings
