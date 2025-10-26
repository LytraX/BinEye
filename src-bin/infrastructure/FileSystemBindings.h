#pragma once

#include <string>
#include <vector>
#include <fstream>
#include <sstream>
#include <webview.h>
#include <json-c/json.h>

#ifdef _WIN32
#include <windows.h>
#include <commdlg.h>
#elif defined(__APPLE__)
#include <AppKit/AppKit.h>
#elif defined(__linux__)
#include <gtk/gtk.h>
#endif

namespace FileSystemBindings {

// Error codes
constexpr const char* FSB_ERROR_USER_CANCELLED = "user-cancelled";
constexpr const char* FSB_ERROR_INVALID_ARGUMENTS = "invalid-arguments";
constexpr const char* FSB_ERROR_FILE_NOT_FOUND = "file-not-found";
constexpr const char* FSB_ERROR_FILE_READ_FAILED = "file-read-failed";
constexpr const char* FSB_ERROR_FILE_WRITE_FAILED = "file-write-failed";
constexpr const char* FSB_ERROR_UNSUPPORTED_PLATFORM = "unsupported-platform";

// Helper to split string by delimiter
inline std::vector<std::string> split(const std::string& str, char delimiter) {
    std::vector<std::string> tokens;
    std::string token;
    std::istringstream tokenStream(str);
    while (std::getline(tokenStream, token, delimiter)) {
        if (!token.empty()) {
            tokens.push_back(token);
        }
    }
    return tokens;
}

// Helper function to create JSON response
inline std::string createJsonResponse(bool success, const std::string& data = "", const std::string& error = "") {
    json_object* jobj = json_object_new_object();
    json_object_object_add(jobj, "success", json_object_new_boolean(success));

    if (!data.empty()) {
        json_object_object_add(jobj, "data", json_object_new_string(data.c_str()));
    }

    if (!error.empty()) {
        json_object_object_add(jobj, "error", json_object_new_string(error.c_str()));
    }

    const char* json_str = json_object_to_json_string(jobj);
    std::string result(json_str);
    json_object_put(jobj);

    return result;
}

// Helper function to create JSON response with path
inline std::string createPathResponse(bool success, const std::string& path = "", const std::string& error = "") {
    json_object* jobj = json_object_new_object();
    json_object_object_add(jobj, "success", json_object_new_boolean(success));

    if (!path.empty()) {
        json_object_object_add(jobj, "path", json_object_new_string(path.c_str()));
    }

    if (!error.empty()) {
        json_object_object_add(jobj, "error", json_object_new_string(error.c_str()));
    }

    const char* json_str = json_object_to_json_string(jobj);
    std::string result(json_str);
    json_object_put(jobj);

    return result;
}

#ifdef _WIN32
inline std::string showOpenDialog(const std::string& filterName, const std::string& filterExtensions) {
    OPENFILENAMEW ofn;
    wchar_t szFile[MAX_PATH] = {0};

    // Build filter string: "FilterName (*.ext1;*.ext2)\0*.ext1;*.ext2\0All Files (*.*)\0*.*\0"
    std::wstring filterStr;
    if (!filterName.empty() && !filterExtensions.empty()) {
        // Convert to wide strings
        int nameSize = MultiByteToWideChar(CP_UTF8, 0, filterName.c_str(), -1, NULL, 0);
        std::wstring wFilterName(nameSize - 1, 0);
        MultiByteToWideChar(CP_UTF8, 0, filterName.c_str(), -1, &wFilterName[0], nameSize);

        int extSize = MultiByteToWideChar(CP_UTF8, 0, filterExtensions.c_str(), -1, NULL, 0);
        std::wstring wExtensions(extSize - 1, 0);
        MultiByteToWideChar(CP_UTF8, 0, filterExtensions.c_str(), -1, &wExtensions[0], extSize);

        // Format: "Name (*.ext)\0*.ext\0"
        filterStr = wFilterName + L" (" + wExtensions + L")";
        filterStr.push_back(L'\0');
        filterStr += wExtensions;
        filterStr.push_back(L'\0');
    }

    // Add "All Files"
    filterStr += L"All Files (*.*)";
    filterStr.push_back(L'\0');
    filterStr += L"*.*";
    filterStr.push_back(L'\0');

    ZeroMemory(&ofn, sizeof(ofn));
    ofn.lStructSize = sizeof(ofn);
    ofn.hwndOwner = NULL;
    ofn.lpstrFile = szFile;
    ofn.nMaxFile = sizeof(szFile) / sizeof(wchar_t);
    ofn.lpstrFilter = filterStr.c_str();
    ofn.nFilterIndex = 1;
    ofn.lpstrFileTitle = NULL;
    ofn.nMaxFileTitle = 0;
    ofn.lpstrInitialDir = NULL;
    ofn.Flags = OFN_PATHMUSTEXIST | OFN_FILEMUSTEXIST | OFN_NOCHANGEDIR;

    if (GetOpenFileNameW(&ofn) == TRUE) {
        // Convert wide string to UTF-8
        int size_needed = WideCharToMultiByte(CP_UTF8, 0, szFile, -1, NULL, 0, NULL, NULL);
        std::string path(size_needed - 1, 0);
        WideCharToMultiByte(CP_UTF8, 0, szFile, -1, &path[0], size_needed, NULL, NULL);

        return createPathResponse(true, path);
    }

    return createPathResponse(false, "", FSB_ERROR_USER_CANCELLED);
}

inline std::string showSaveDialog(const std::string& suggestedName, const std::string& filterName,
                                  const std::string& filterExtensions, const std::string& defaultExt) {
    OPENFILENAMEW ofn;
    wchar_t szFile[MAX_PATH] = {0};

    // Convert suggested name to wide string
    if (!suggestedName.empty()) {
        MultiByteToWideChar(CP_UTF8, 0, suggestedName.c_str(), -1, szFile, MAX_PATH);
    }

    // Build filter string
    std::wstring filterStr;
    if (!filterName.empty() && !filterExtensions.empty()) {
        int nameSize = MultiByteToWideChar(CP_UTF8, 0, filterName.c_str(), -1, NULL, 0);
        std::wstring wFilterName(nameSize - 1, 0);
        MultiByteToWideChar(CP_UTF8, 0, filterName.c_str(), -1, &wFilterName[0], nameSize);

        int extSize = MultiByteToWideChar(CP_UTF8, 0, filterExtensions.c_str(), -1, NULL, 0);
        std::wstring wExtensions(extSize - 1, 0);
        MultiByteToWideChar(CP_UTF8, 0, filterExtensions.c_str(), -1, &wExtensions[0], extSize);

        filterStr = wFilterName + L" (" + wExtensions + L")";
        filterStr.push_back(L'\0');
        filterStr += wExtensions;
        filterStr.push_back(L'\0');
    }

    filterStr += L"All Files (*.*)";
    filterStr.push_back(L'\0');
    filterStr += L"*.*";
    filterStr.push_back(L'\0');

    // Convert default extension
    std::wstring wDefExt;
    if (!defaultExt.empty()) {
        int defExtSize = MultiByteToWideChar(CP_UTF8, 0, defaultExt.c_str(), -1, NULL, 0);
        wDefExt.resize(defExtSize - 1);
        MultiByteToWideChar(CP_UTF8, 0, defaultExt.c_str(), -1, &wDefExt[0], defExtSize);
    }

    ZeroMemory(&ofn, sizeof(ofn));
    ofn.lStructSize = sizeof(ofn);
    ofn.hwndOwner = NULL;
    ofn.lpstrFile = szFile;
    ofn.nMaxFile = sizeof(szFile) / sizeof(wchar_t);
    ofn.lpstrFilter = filterStr.c_str();
    ofn.nFilterIndex = 1;
    ofn.lpstrFileTitle = NULL;
    ofn.nMaxFileTitle = 0;
    ofn.lpstrInitialDir = NULL;
    ofn.lpstrDefExt = wDefExt.empty() ? NULL : wDefExt.c_str();
    ofn.Flags = OFN_PATHMUSTEXIST | OFN_OVERWRITEPROMPT | OFN_NOCHANGEDIR;

    if (GetSaveFileNameW(&ofn) == TRUE) {
        // Convert wide string to UTF-8
        int size_needed = WideCharToMultiByte(CP_UTF8, 0, szFile, -1, NULL, 0, NULL, NULL);
        std::string path(size_needed - 1, 0);
        WideCharToMultiByte(CP_UTF8, 0, szFile, -1, &path[0], size_needed, NULL, NULL);

        return createPathResponse(true, path);
    }

    return createPathResponse(false, "", FSB_ERROR_USER_CANCELLED);
}

#elif defined(__APPLE__)

inline std::string showOpenDialog(const std::string& filterName, const std::string& filterExtensions) {
    @autoreleasepool {
        NSOpenPanel* panel = [NSOpenPanel openPanel];
        [panel setCanChooseFiles:YES];
        [panel setCanChooseDirectories:NO];
        [panel setAllowsMultipleSelection:NO];

        // Parse extensions: "*.words.bineye;*.bineye" -> ["words.bineye", "bineye"]
        if (!filterExtensions.empty()) {
            NSMutableArray* types = [NSMutableArray array];
            auto extensions = split(filterExtensions, ';');
            for (const auto& ext : extensions) {
                // Remove "*." prefix if present
                std::string cleanExt = ext;
                if (cleanExt.find("*.") == 0) {
                    cleanExt = cleanExt.substr(2);
                }
                NSString* nsExt = [NSString stringWithUTF8String:cleanExt.c_str()];
                [types addObject:nsExt];
            }
            [panel setAllowedFileTypes:types];
        }

        NSModalResponse response = [panel runModal];

        if (response == NSModalResponseOK) {
            NSURL* url = [[panel URLs] firstObject];
            NSString* path = [url path];
            std::string pathStr([path UTF8String]);
            return createPathResponse(true, pathStr);
        }

        return createPathResponse(false, "", FSB_ERROR_USER_CANCELLED);
    }
}

inline std::string showSaveDialog(const std::string& suggestedName, const std::string& filterName,
                                  const std::string& filterExtensions, const std::string& defaultExt) {
    @autoreleasepool {
        NSSavePanel* panel = [NSSavePanel savePanel];

        // Parse extensions
        if (!filterExtensions.empty()) {
            NSMutableArray* types = [NSMutableArray array];
            auto extensions = split(filterExtensions, ';');
            for (const auto& ext : extensions) {
                std::string cleanExt = ext;
                if (cleanExt.find("*.") == 0) {
                    cleanExt = cleanExt.substr(2);
                }
                NSString* nsExt = [NSString stringWithUTF8String:cleanExt.c_str()];
                [types addObject:nsExt];
            }
            [panel setAllowedFileTypes:types];
            [panel setAllowsOtherFileTypes:NO];
        }

        if (!suggestedName.empty()) {
            NSString* nameStr = [NSString stringWithUTF8String:suggestedName.c_str()];
            [panel setNameFieldStringValue:nameStr];
        }

        NSModalResponse response = [panel runModal];

        if (response == NSModalResponseOK) {
            NSURL* url = [panel URL];
            NSString* path = [url path];
            std::string pathStr([path UTF8String]);
            return createPathResponse(true, pathStr);
        }

        return createPathResponse(false, "", FSB_ERROR_USER_CANCELLED);
    }
}

#elif defined(__linux__)

inline std::string showOpenDialog(const std::string& filterName, const std::string& filterExtensions) {
    std::string result;

    GtkWidget* dialog = gtk_file_chooser_dialog_new(
        "Open File",
        NULL,
        GTK_FILE_CHOOSER_ACTION_OPEN,
        "_Cancel", GTK_RESPONSE_CANCEL,
        "_Open", GTK_RESPONSE_ACCEPT,
        NULL
    );

    // Add file filter if provided
    if (!filterName.empty() && !filterExtensions.empty()) {
        GtkFileFilter* filter = gtk_file_filter_new();
        gtk_file_filter_set_name(filter, filterName.c_str());

        // Parse extensions: "*.words.bineye;*.bineye"
        auto extensions = split(filterExtensions, ';');
        for (const auto& ext : extensions) {
            gtk_file_filter_add_pattern(filter, ext.c_str());
        }
        gtk_file_chooser_add_filter(GTK_FILE_CHOOSER(dialog), filter);
    }

    // Add "All Files" filter
    GtkFileFilter* all_filter = gtk_file_filter_new();
    gtk_file_filter_set_name(all_filter, "All Files");
    gtk_file_filter_add_pattern(all_filter, "*");
    gtk_file_chooser_add_filter(GTK_FILE_CHOOSER(dialog), all_filter);

    gint res = gtk_dialog_run(GTK_DIALOG(dialog));

    if (res == GTK_RESPONSE_ACCEPT) {
        char* filename = gtk_file_chooser_get_filename(GTK_FILE_CHOOSER(dialog));
        result = createPathResponse(true, filename);
        g_free(filename);
    } else {
        result = createPathResponse(false, "", FSB_ERROR_USER_CANCELLED);
    }

    gtk_widget_destroy(dialog);

    // Process pending GTK events
    while (gtk_events_pending()) {
        gtk_main_iteration();
    }

    return result;
}

inline std::string showSaveDialog(const std::string& suggestedName, const std::string& filterName,
                                  const std::string& filterExtensions, const std::string& defaultExt) {
    std::string result;

    GtkWidget* dialog = gtk_file_chooser_dialog_new(
        "Save File",
        NULL,
        GTK_FILE_CHOOSER_ACTION_SAVE,
        "_Cancel", GTK_RESPONSE_CANCEL,
        "_Save", GTK_RESPONSE_ACCEPT,
        NULL
    );

    gtk_file_chooser_set_do_overwrite_confirmation(GTK_FILE_CHOOSER(dialog), TRUE);

    if (!suggestedName.empty()) {
        gtk_file_chooser_set_current_name(GTK_FILE_CHOOSER(dialog), suggestedName.c_str());
    }

    // Add file filter
    if (!filterName.empty() && !filterExtensions.empty()) {
        GtkFileFilter* filter = gtk_file_filter_new();
        gtk_file_filter_set_name(filter, filterName.c_str());

        auto extensions = split(filterExtensions, ';');
        for (const auto& ext : extensions) {
            gtk_file_filter_add_pattern(filter, ext.c_str());
        }
        gtk_file_chooser_add_filter(GTK_FILE_CHOOSER(dialog), filter);
    }

    gint res = gtk_dialog_run(GTK_DIALOG(dialog));

    if (res == GTK_RESPONSE_ACCEPT) {
        char* filename = gtk_file_chooser_get_filename(GTK_FILE_CHOOSER(dialog));
        std::string path(filename);

        // Ensure default extension if provided and no extension exists
        if (!defaultExt.empty()) {
            std::string cleanDefExt = defaultExt;
            if (cleanDefExt.find("*.") == 0) {
                cleanDefExt = cleanDefExt.substr(1); // Remove "*", keep "."
            }
            if (cleanDefExt[0] != '.') {
                cleanDefExt = "." + cleanDefExt;
            }

            // Check if path has any extension
            size_t lastDot = path.find_last_of('.');
            size_t lastSlash = path.find_last_of('/');
            bool hasExtension = (lastDot != std::string::npos &&
                               (lastSlash == std::string::npos || lastDot > lastSlash));

            if (!hasExtension) {
                path += cleanDefExt;
            }
        }

        result = createPathResponse(true, path);
        g_free(filename);
    } else {
        result = createPathResponse(false, "", FSB_ERROR_USER_CANCELLED);
    }

    gtk_widget_destroy(dialog);

    // Process pending GTK events
    while (gtk_events_pending()) {
        gtk_main_iteration();
    }

    return result;
}

#else
// Fallback for unsupported platforms
inline std::string showOpenDialog(const std::string&, const std::string&) {
    return createPathResponse(false, "", FSB_ERROR_UNSUPPORTED_PLATFORM);
}

inline std::string showSaveDialog(const std::string&, const std::string&, const std::string&, const std::string&) {
    return createPathResponse(false, "", FSB_ERROR_UNSUPPORTED_PLATFORM);
}
#endif

inline std::string readFile(const std::string& path) {
    try {
        std::ifstream file(path, std::ios::in);
        if (!file.is_open()) {
            return createJsonResponse(false, "", FSB_ERROR_FILE_NOT_FOUND);
        }

        std::stringstream buffer;
        buffer << file.rdbuf();
        std::string content = buffer.str();

        file.close();

        return createJsonResponse(true, content);
    } catch (const std::exception&) {
        return createJsonResponse(false, "", FSB_ERROR_FILE_READ_FAILED);
    }
}

inline std::string writeFile(const std::string& path, const std::string& data) {
    try {
        std::ofstream file(path, std::ios::out | std::ios::trunc);
        if (!file.is_open()) {
            return createJsonResponse(false, "", FSB_ERROR_FILE_WRITE_FAILED);
        }

        file << data;
        file.close();

        return createJsonResponse(true);
    } catch (const std::exception&) {
        return createJsonResponse(false, "", FSB_ERROR_FILE_WRITE_FAILED);
    }
}

inline void registerBindings(webview::webview& w) {
    // Show open file dialog
    // Args: [filterName, filterExtensions]
    // Example: ["BinEye Files", "*.words.bineye;*.bineye"]
    w.bind("showOpenDialog", [](const std::string& args) -> std::string {
        std::string filterName = "All Files";
        std::string filterExtensions = "*.*";

        // Parse JSON args if provided
        if (!args.empty() && args != "[]") {
            json_object* jarr = json_tokener_parse(args.c_str());
            if (jarr && json_object_get_type(jarr) == json_type_array) {
                int len = json_object_array_length(jarr);

                if (len > 0) {
                    json_object* jname = json_object_array_get_idx(jarr, 0);
                    if (json_object_get_type(jname) == json_type_string) {
                        filterName = json_object_get_string(jname);
                    }
                }

                if (len > 1) {
                    json_object* jext = json_object_array_get_idx(jarr, 1);
                    if (json_object_get_type(jext) == json_type_string) {
                        filterExtensions = json_object_get_string(jext);
                    }
                }

                json_object_put(jarr);
            }
        }

        return showOpenDialog(filterName, filterExtensions);
    });

    // Show save file dialog
    // Args: [suggestedName, filterName, filterExtensions, defaultExt]
    // Example: ["untitled.words.bineye", "BinEye Files", "*.words.bineye;*.bineye", "words.bineye"]
    w.bind("showSaveDialog", [](const std::string& args) -> std::string {
        std::string suggestedName;
        std::string filterName = "All Files";
        std::string filterExtensions = "*.*";
        std::string defaultExt;

        // Parse JSON args if provided
        if (!args.empty() && args != "[]") {
            json_object* jarr = json_tokener_parse(args.c_str());
            if (jarr && json_object_get_type(jarr) == json_type_array) {
                int len = json_object_array_length(jarr);

                if (len > 0) {
                    json_object* jname = json_object_array_get_idx(jarr, 0);
                    if (json_object_get_type(jname) == json_type_string) {
                        suggestedName = json_object_get_string(jname);
                    }
                }

                if (len > 1) {
                    json_object* jfiltername = json_object_array_get_idx(jarr, 1);
                    if (json_object_get_type(jfiltername) == json_type_string) {
                        filterName = json_object_get_string(jfiltername);
                    }
                }

                if (len > 2) {
                    json_object* jext = json_object_array_get_idx(jarr, 2);
                    if (json_object_get_type(jext) == json_type_string) {
                        filterExtensions = json_object_get_string(jext);
                    }
                }

                if (len > 3) {
                    json_object* jdefext = json_object_array_get_idx(jarr, 3);
                    if (json_object_get_type(jdefext) == json_type_string) {
                        defaultExt = json_object_get_string(jdefext);
                    }
                }

                json_object_put(jarr);
            }
        }

        return showSaveDialog(suggestedName, filterName, filterExtensions, defaultExt);
    });

    // Read file
    w.bind("readFile", [](const std::string& args) -> std::string {
        // Parse JSON args to get path
        json_object* jarr = json_tokener_parse(args.c_str());
        if (!jarr || json_object_get_type(jarr) != json_type_array) {
            if (jarr) json_object_put(jarr);
            return createJsonResponse(false, "", FSB_ERROR_INVALID_ARGUMENTS);
        }

        if (json_object_array_length(jarr) < 1) {
            json_object_put(jarr);
            return createJsonResponse(false, "", FSB_ERROR_INVALID_ARGUMENTS);
        }

        json_object* jpath = json_object_array_get_idx(jarr, 0);
        if (json_object_get_type(jpath) != json_type_string) {
            json_object_put(jarr);
            return createJsonResponse(false, "", FSB_ERROR_INVALID_ARGUMENTS);
        }

        std::string path = json_object_get_string(jpath);
        json_object_put(jarr);

        return readFile(path);
    });

    // Write file
    w.bind("writeFile", [](const std::string& args) -> std::string {
        // Parse JSON args to get path and data
        json_object* jarr = json_tokener_parse(args.c_str());
        if (!jarr || json_object_get_type(jarr) != json_type_array) {
            if (jarr) json_object_put(jarr);
            return createJsonResponse(false, "", FSB_ERROR_INVALID_ARGUMENTS);
        }

        if (json_object_array_length(jarr) < 2) {
            json_object_put(jarr);
            return createJsonResponse(false, "", FSB_ERROR_INVALID_ARGUMENTS);
        }

        json_object* jpath = json_object_array_get_idx(jarr, 0);
        json_object* jdata = json_object_array_get_idx(jarr, 1);

        if (json_object_get_type(jpath) != json_type_string ||
            json_object_get_type(jdata) != json_type_string) {
            json_object_put(jarr);
            return createJsonResponse(false, "", FSB_ERROR_INVALID_ARGUMENTS);
        }

        std::string path = json_object_get_string(jpath);
        std::string data = json_object_get_string(jdata);
        json_object_put(jarr);

        return writeFile(path, data);
    });
}

} // namespace FileSystemBindings
