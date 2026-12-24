#include "FileSystemBindings.h"
#include "SaveName.h"
#include "SidebarWindow.h"
#ifdef BINEYE_HAS_ENGINE
#include "bitsmixer/Bindings.h"
#include "bitsmixer/Links.h"
#endif
#include "../utils/BindingGuard.h"
#include <array>
#include <cerrno>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <json-c/json.h>

#ifdef _WIN32
#include <windows.h>
#include <shobjidl.h>
#include <functional>
#include <thread>
#elif defined(__APPLE__)
#include <AppKit/AppKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>  // UTType for the dialogs' allowedContentTypes (macOS 11+)
#elif defined(__linux__)
#include <gtk/gtk.h>
#endif

namespace FileSystemBindings {

// Helper to split string by delimiter
std::vector<std::string> split(const std::string& str, char delimiter) {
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
std::string createJsonResponse(bool success, const std::string& data, const std::string& error) {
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
std::string createPathResponse(bool success, const std::string& path, const std::string& error) {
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

std::string createPathsResponse(const std::vector<std::string>& paths) {
    json_object* jobj = json_object_new_object();
    json_object_object_add(jobj, "success", json_object_new_boolean(!paths.empty()));
    if (paths.empty()) {
        json_object_object_add(jobj, "error", json_object_new_string(FSB_ERROR_USER_CANCELLED));
    } else {
        json_object_object_add(jobj, "path", json_object_new_string(paths.front().c_str()));
        json_object* all = json_object_new_array();
        for (const auto& path : paths)
            json_object_array_add(all, json_object_new_string(path.c_str()));
        json_object_object_add(jobj, "paths", all);
    }
    std::string result(json_object_to_json_string(jobj));
    json_object_put(jobj);
    return result;
}

// The page asks for every file with "*.*" (a File node, an Input's Load file, a link), and the
// dialogs add their own "All Files" entry: it's listed once. "*" counts too.
[[maybe_unused]] static bool isAllFiles(const std::string& filterExtensions) {
    return filterExtensions == "*.*" || filterExtensions == "*";
}

#ifdef _WIN32
// The dialogs are owned by the window that asked, the app's or a sidebar's own: it's disabled
// while one is open, so nothing behind the dialog takes a click, the dialog stays above it, and it
// has the focus again afterwards. The app's other windows are disabled too: a click there would act
// on the same page.
class DialogOwner {
public:
    DialogOwner()
        : owner_(static_cast<HWND>(SidebarWindow::activeWindow())),
          others_(SidebarWindow::otherWindows(owner_)) {}

    HWND window() const {
        return owner_;
    }
    // Around the dialog, on its thread
    void disableOthers() const {
        for (void* other : others_) EnableWindow(static_cast<HWND>(other), FALSE);
    }
    void enableOthers() const {
        for (void* other : others_) {
            if (IsWindow(static_cast<HWND>(other))) EnableWindow(static_cast<HWND>(other), TRUE);
        }
    }

private:
    HWND owner_;
    std::vector<void*> others_;
};

static std::wstring wideOf(const std::string& s) {
    if (s.empty()) return {};
    int n = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, NULL, 0);
    std::wstring w(n > 0 ? n - 1 : 0, 0);
    if (n > 1) MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, &w[0], n);
    return w;
}

static std::string utf8Of(const wchar_t* w) {
    int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, NULL, 0, NULL, NULL);
    std::string s(n > 0 ? n - 1 : 0, 0);
    if (n > 1) WideCharToMultiByte(CP_UTF8, 0, w, -1, &s[0], n, NULL, NULL);
    return s;
}

// What a file dialog chose, as the page's answer: at the press of Open, or once it has closed. Empty
// when the system gives no path for it
static std::string chosenIn(IFileDialog* dialog, Pick pick) {
    auto pathOf = [](IShellItem* item) {
        std::string path;
        PWSTR wide = nullptr;
        if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &wide)) && wide) {
            path = utf8Of(wide);
            CoTaskMemFree(wide);
        }
        item->Release();
        return path;
    };
    IShellItem* item = nullptr;
    if (pick != Pick::files) {
        if (FAILED(dialog->GetResult(&item)) || !item) return {};
        const std::string path = pathOf(item);
        return path.empty() ? path : createPathResponse(true, path);
    }
    std::vector<std::string> paths;
    IFileOpenDialog* open = nullptr;
    IShellItemArray* items = nullptr;
    if (SUCCEEDED(dialog->QueryInterface(IID_PPV_ARGS(&open)))) {
        DWORD count = 0;
        if (SUCCEEDED(open->GetResults(&items)) && items) {
            items->GetCount(&count);
            for (DWORD i = 0; i < count; ++i)
                if (SUCCEEDED(items->GetItemAt(i, &item)) && item) {
                    std::string path = pathOf(item);
                    if (!path.empty()) paths.push_back(std::move(path));
                }
            items->Release();
        }
        open->Release();
    }
    return paths.empty() ? std::string() : createPathsResponse(paths);
}

namespace {
// Hears the press of Open: the path goes to the page then, not when Show() returns. Windows' dialog
// takes 300 to 700 ms more to tear itself down after it, which the File node doesn't wait for.
class OpenDialogEvents : public IFileDialogEvents {
public:
    explicit OpenDialogEvents(std::function<void(IFileDialog*)> onOk) : onOk_(std::move(onOk)) {}
    HRESULT __stdcall QueryInterface(REFIID riid, void** out) override {
        if (riid == IID_IUnknown || riid == __uuidof(IFileDialogEvents)) {
            *out = static_cast<IFileDialogEvents*>(this);
            AddRef();
            return S_OK;
        }
        *out = nullptr;
        return E_NOINTERFACE;
    }
    // Lives on the dialog thread's stack, longer than the dialog holds it
    ULONG __stdcall AddRef() override { return 2; }
    ULONG __stdcall Release() override { return 1; }
    HRESULT __stdcall OnFileOk(IFileDialog* dialog) override {
        onOk_(dialog);
        return S_OK;
    }
    HRESULT __stdcall OnFolderChanging(IFileDialog*, IShellItem*) override { return S_OK; }
    HRESULT __stdcall OnFolderChange(IFileDialog*) override { return S_OK; }
    HRESULT __stdcall OnSelectionChange(IFileDialog*) override { return S_OK; }
    HRESULT __stdcall OnShareViolation(IFileDialog*, IShellItem*,
                                       FDE_SHAREVIOLATION_RESPONSE*) override {
        return S_OK;
    }
    HRESULT __stdcall OnTypeChange(IFileDialog*) override { return S_OK; }
    HRESULT __stdcall OnOverwrite(IFileDialog*, IShellItem*, FDE_OVERWRITE_RESPONSE*) override {
        return S_OK;
    }

private:
    std::function<void(IFileDialog*)> onOk_;
};
} // namespace

// A folder the dialog may start in: one that exists, as a wide path; else empty
static std::wstring existingFolder(const std::string& folder) {
    if (folder.empty()) return {};
    std::wstring w = wideOf(folder);
    DWORD attr = GetFileAttributesW(w.c_str());
    if (attr == INVALID_FILE_ATTRIBUTES || !(attr & FILE_ATTRIBUTE_DIRECTORY)) return {};
    return w;
}

void showOpenDialogAsync(const std::string& filterName, const std::string& filterExtensions,
                         const std::string& folder, std::function<void(const std::string&)> done,
                         Pick pick) {
    const DialogOwner owner;
    owner.disableOthers();
    std::thread([owner, filterName, filterExtensions, folder, pick,
                 done = std::move(done)] {
        // Answered once: at Open, or at the end (cancelled, or a dialog that failed)
        bool answered = false;
        auto answer = [&](const std::string& result) {
            if (answered || result.empty()) return;
            answered = true;
            done(result);
        };
        HRESULT init = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        IFileOpenDialog* dialog = nullptr;
        if (SUCCEEDED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER,
                                       IID_PPV_ARGS(&dialog)))) {
            std::wstring name = wideOf(filterName), ext = wideOf(filterExtensions);
            std::wstring label = name + L" (" + ext + L")";
            std::vector<COMDLG_FILTERSPEC> types;
            if (!filterName.empty() && !filterExtensions.empty())
                types.push_back({label.c_str(), ext.c_str()});
            // "All Files", unless that's what was asked for
            if (types.empty() || !isAllFiles(filterExtensions))
                types.push_back({L"All Files (*.*)", L"*.*"});
            if (pick != Pick::folder)
                dialog->SetFileTypes(static_cast<UINT>(types.size()), types.data());
            FILEOPENDIALOGOPTIONS options = 0;
            dialog->GetOptions(&options);
            dialog->SetOptions(options | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST |
                               FOS_NOCHANGEDIR |
                               (pick == Pick::files ? FOS_ALLOWMULTISELECT : 0) |
                               (pick == Pick::folder ? FOS_PICKFOLDERS : FOS_FILEMUSTEXIST));
            // The folder of the last file opened (the page keeps it): Windows' own memory is one
            // folder per executable name, shared by every dialog of every BinEye.exe
            std::wstring start = existingFolder(folder);
            IShellItem* at = nullptr;
            if (!start.empty() &&
                SUCCEEDED(SHCreateItemFromParsingName(start.c_str(), nullptr, IID_PPV_ARGS(&at)))) {
                dialog->SetFolder(at);
                at->Release();
            }
            OpenDialogEvents events(
                [&](IFileDialog* chosen) { answer(chosenIn(chosen, pick)); });
            DWORD cookie = 0;
            bool advised = SUCCEEDED(dialog->Advise(&events, &cookie));
            // Owned by the window that asked, from this thread: Show disables it until the dialog
            // ends
            HRESULT shown = dialog->Show(owner.window());
            // Not heard at Open (no events): the result now
            if (SUCCEEDED(shown) && !answered) answer(chosenIn(dialog, pick));
            if (advised) dialog->Unadvise(cookie);
            dialog->Release();
        }
        owner.enableOthers();
        answer(createPathResponse(false, "", FSB_ERROR_USER_CANCELLED));
        if (SUCCEEDED(init)) CoUninitialize();
    }).detach();
}

namespace {
// Windows' dialog adds the ending to a name that has none it knows: "x.bineye" stays as it is. The
// name is completed here, and the question before a file is replaced is about the completed one.
class SaveDialogEvents : public OpenDialogEvents {
public:
    explicit SaveDialogEvents(const std::string& ending)
        : OpenDialogEvents([](IFileDialog*) {}), ending_(ending) {}

    HRESULT __stdcall OnFileOk(IFileDialog* dialog) override {
        IShellItem* item = nullptr;
        if (FAILED(dialog->GetResult(&item)) || !item) return S_OK;
        const std::wstring chosen = pathOf(item);
        item->Release();
        path_ = completed(dialog, chosen);
        if (path_ == chosen || GetFileAttributesW(path_.c_str()) == INVALID_FILE_ATTRIBUTES)
            return S_OK;
        const std::wstring question = path_.substr(path_.find_last_of(L"\\/") + 1) +
                                      L" already exists.\nDo you want to replace it?";
        HWND window = nullptr;
        IOleWindow* own = nullptr;
        if (SUCCEEDED(dialog->QueryInterface(IID_PPV_ARGS(&own)))) {
            own->GetWindow(&window);
            own->Release();
        }
        return MessageBoxW(window, question.c_str(), L"Confirm Save As",
                           MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2) == IDYES
                   ? S_OK
                   : S_FALSE;
    }
    HRESULT __stdcall OnOverwrite(IFileDialog* dialog, IShellItem* item,
                                  FDE_OVERWRITE_RESPONSE* response) override {
        const std::wstring chosen = pathOf(item);
        *response = completed(dialog, chosen) == chosen ? FDEOR_DEFAULT : FDEOR_ACCEPT;
        return S_OK;
    }
    const std::wstring& path() const {
        return path_;
    }

private:
    static std::wstring pathOf(IShellItem* item) {
        std::wstring path;
        PWSTR wide = nullptr;
        if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &wide)) && wide) {
            path = wide;
            CoTaskMemFree(wide);
        }
        return path;
    }
    std::wstring completed(IFileDialog* dialog, const std::wstring& chosen) const {
        std::wstring path = chosen;
        PWSTR typed = nullptr;
        // "x.bitsmixer" typed has the whole ending after it by now
        if (SUCCEEDED(dialog->GetFileName(&typed)) && typed) {
            const std::wstring name = typed, whole = L"." + wideOf(ending_);
            CoTaskMemFree(typed);
            const std::wstring added = name + whole;
            if (!ending_.empty() && path.size() > added.size() &&
                path.compare(path.size() - added.size(), added.size(), added) == 0)
                path.resize(path.size() - whole.size());
        }
        return wideOf(SaveName::completePath(utf8Of(path.c_str()), ending_));
    }

    std::string ending_;
    std::wstring path_;
};
} // namespace

std::string showSaveDialog(const std::string& suggestedName, const std::string& filterName,
                           const std::string& filterExtensions, const std::string& defaultExt,
                           const std::string& folder) {
    const std::string cancelled = createPathResponse(false, "", FSB_ERROR_USER_CANCELLED);
    IFileSaveDialog* dialog = nullptr;
    const HRESULT init =
        CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    if (FAILED(CoCreateInstance(CLSID_FileSaveDialog, nullptr, CLSCTX_INPROC_SERVER,
                                IID_PPV_ARGS(&dialog)))) {
        if (SUCCEEDED(init)) CoUninitialize();
        return cancelled;
    }
    const std::wstring label = wideOf(filterName) + L" (" + wideOf(filterExtensions) + L")";
    const std::wstring pattern = wideOf(filterExtensions), ending = wideOf(defaultExt);
    std::vector<COMDLG_FILTERSPEC> types;
    if (!filterName.empty() && !filterExtensions.empty())
        types.push_back({label.c_str(), pattern.c_str()});
    if (types.empty() || !isAllFiles(filterExtensions))
        types.push_back({L"All Files (*.*)", L"*.*"});
    dialog->SetFileTypes(static_cast<UINT>(types.size()), types.data());
    dialog->SetFileName(wideOf(SaveName::complete(suggestedName, defaultExt)).c_str());
    if (!ending.empty()) dialog->SetDefaultExtension(ending.c_str());
    FILEOPENDIALOGOPTIONS options = 0;
    dialog->GetOptions(&options);
    dialog->SetOptions(options | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR |
                       FOS_OVERWRITEPROMPT);
    // The folder of the last file saved, or the sheet's own
    const std::wstring start = existingFolder(folder);
    IShellItem* at = nullptr;
    if (!start.empty() &&
        SUCCEEDED(SHCreateItemFromParsingName(start.c_str(), nullptr, IID_PPV_ARGS(&at)))) {
        dialog->SetFolder(at);
        at->Release();
    }

    SaveDialogEvents events(defaultExt);
    DWORD cookie = 0;
    const bool advised = SUCCEEDED(dialog->Advise(&events, &cookie));
    const DialogOwner owner;
    owner.disableOthers();
    const HRESULT shown = advised ? dialog->Show(owner.window()) : E_FAIL;
    owner.enableOthers();
    if (advised) dialog->Unadvise(cookie);
    dialog->Release();
    if (SUCCEEDED(init)) CoUninitialize();
    if (FAILED(shown) || events.path().empty()) return cancelled;
    return createPathResponse(true, utf8Of(events.path().c_str()));
}

#elif defined(__APPLE__)

// The panels' `allowedContentTypes` for "*.words.bineye;*.bineye": every extension is converted
// with UTType, which resolves it to its registered type (bineye is io.lytrax.bineye) or to a
// dynamic one derived from the same extension - what a file with that extension gets too, so the
// dialogs keep filtering exactly those files. It replaces `setAllowedFileTypes:`, deprecated in
// macOS 12, our minimum. A pattern (an extension with '*') has no type: it is dropped, and with
// no type at all the panel filters nothing - the open/save calls all pass real extension lists.
static NSArray<UTType*>* allowedTypesFromExtensions(const std::string& filterExtensions) {
    NSMutableArray<UTType*>* types = [NSMutableArray array];
    auto extensions = split(filterExtensions, ';');
    for (const auto& ext : extensions) {
        std::string cleanExt = ext;
        if (cleanExt.find("*.") == 0) {
            cleanExt = cleanExt.substr(2);
        }
        if (cleanExt.empty() || cleanExt.find('*') != std::string::npos) {
            continue;
        }
        UTType* type =
            [UTType typeWithFilenameExtension:[NSString stringWithUTF8String:cleanExt.c_str()]];
        if (type) {
            [types addObject:type];
        }
    }
    return types;
}

// A folder a panel may start in: one that exists, else nil
static NSURL* existingFolderURL(const std::string& folder) {
    if (folder.empty()) return nil;
    NSString* path = [NSString stringWithUTF8String:folder.c_str()];
    BOOL dir = NO;
    if (!path || ![[NSFileManager defaultManager] fileExistsAtPath:path isDirectory:&dir] || !dir)
        return nil;
    return [NSURL fileURLWithPath:path isDirectory:YES];
}

// Modal for the whole app, so the page stays as it was behind it. A panel has no parent window, so
// the one that asked, the app's or a sidebar's own, is given the focus back.
static NSModalResponse runPanel(NSSavePanel* panel) {
    NSWindow* asking = static_cast<NSWindow*>(SidebarWindow::activeWindow());
    const NSModalResponse response = [panel runModal];
    [asking makeKeyAndOrderFront:nil];
    return response;
}

std::string showOpenDialog([[maybe_unused]] const std::string& filterName,
                           const std::string& filterExtensions, const std::string& folder,
                           Pick pick) {
    const bool pickFolder = pick == Pick::folder;
    @autoreleasepool {
        NSOpenPanel* panel = [NSOpenPanel openPanel];
        if (NSURL* start = existingFolderURL(folder)) panel.directoryURL = start;
        [panel setCanChooseFiles:!pickFolder];
        [panel setCanChooseDirectories:pickFolder];
        [panel setCanCreateDirectories:pickFolder];
        [panel setAllowsMultipleSelection:pick == Pick::files];

        // Parse extensions: "*.words.bineye;*.bineye" -> the allowed content types
        if (!pickFolder && !filterExtensions.empty()) {
            NSArray<UTType*>* types = allowedTypesFromExtensions(filterExtensions);
            if (types.count > 0) {
                panel.allowedContentTypes = types;
            }
        }

        NSModalResponse response = runPanel(panel);

        if (response == NSModalResponseOK && pick == Pick::files) {
            std::vector<std::string> paths;
            for (NSURL* one in [panel URLs]) paths.emplace_back([[one path] UTF8String]);
            return createPathsResponse(paths);
        }

        if (response == NSModalResponseOK) {
            NSURL* url = [[panel URLs] firstObject];
            NSString* path = [url path];
            std::string pathStr([path UTF8String]);
            return createPathResponse(true, pathStr);
        }

        return createPathResponse(false, "", FSB_ERROR_USER_CANCELLED);
    }
}

// The panel's own question, about a name that isn't the one it gave
static bool askReplace(NSString* path) {
    NSAlert* alert = [[[NSAlert alloc] init] autorelease];
    alert.alertStyle = NSAlertStyleWarning;
    alert.messageText =
        [NSString stringWithFormat:@"“%@” already exists. Do you want to replace it?",
                                   path.lastPathComponent];
    alert.informativeText = @"Replacing it will overwrite its current contents.";
    [alert addButtonWithTitle:@"Cancel"];
    [alert addButtonWithTitle:@"Replace"].hasDestructiveAction = YES;
    return [alert runModal] == NSAlertSecondButtonReturn;
}

std::string showSaveDialog(const std::string& suggestedName,
                           [[maybe_unused]] const std::string& filterName,
                           const std::string& filterExtensions, const std::string& defaultExt,
                           const std::string& folder) {
    @autoreleasepool {
        NSSavePanel* panel = [NSSavePanel savePanel];
        if (NSURL* start = existingFolderURL(folder)) panel.directoryURL = start;

        if (defaultExt.empty()) {
            NSArray<UTType*>* types = allowedTypesFromExtensions(filterExtensions);
            if (types.count > 0) panel.allowedContentTypes = types;
        }

        if (!suggestedName.empty()) {
            // Shown whole: hidden, the ending's last part is added to every name, "x.json" too
            panel.extensionHidden = NO;
            const std::string name = SaveName::complete(suggestedName, defaultExt);
            [panel setNameFieldStringValue:[NSString stringWithUTF8String:name.c_str()]];
        }

        // Typing over what the panel selects leaves the ending's last part, typing over all of it
        // none, and the panel asks about a file under the name as typed
        while (runPanel(panel) == NSModalResponseOK) {
            const std::string typed = panel.URL.path.UTF8String;
            const std::string path = SaveName::completePath(typed, defaultExt);
            NSString* whole = [NSString stringWithUTF8String:path.c_str()];
            if (path == typed || ![[NSFileManager defaultManager] fileExistsAtPath:whole] ||
                askReplace(whole))
                return createPathResponse(true, path);
        }

        return createPathResponse(false, "", FSB_ERROR_USER_CANCELLED);
    }
}

#elif defined(__linux__)

// The window that asked, the app's or a sidebar's own: its dialog stays above it, and it has the
// focus again afterwards
static GtkWindow* askingWindow() {
    return GTK_WINDOW(SidebarWindow::activeWindow());
}

// The folder a chooser starts in, when it exists
static void startIn(GtkWidget* dialog, const std::string& folder) {
    if (!folder.empty() && g_file_test(folder.c_str(), G_FILE_TEST_IS_DIR))
        gtk_file_chooser_set_current_folder(GTK_FILE_CHOOSER(dialog), folder.c_str());
}

std::string showOpenDialog(const std::string& filterName, const std::string& filterExtensions,
                           const std::string& folder, Pick pick) {
    const bool pickFolder = pick == Pick::folder;
    std::string result;

    GtkWidget* dialog = gtk_file_chooser_dialog_new(
        pickFolder ? "Select Folder" : "Open File",
        askingWindow(),
        pickFolder ? GTK_FILE_CHOOSER_ACTION_SELECT_FOLDER : GTK_FILE_CHOOSER_ACTION_OPEN,
        "_Cancel", GTK_RESPONSE_CANCEL,
        pickFolder ? "_Select" : "_Open", GTK_RESPONSE_ACCEPT,
        NULL
    );
    startIn(dialog, folder);
    gtk_file_chooser_set_select_multiple(GTK_FILE_CHOOSER(dialog), pick == Pick::files);

    // Add file filter if provided; every file is the "All Files" filter below (GTK's "*.*" would
    // also leave out the names without a dot)
    if (!pickFolder && !filterName.empty() && !filterExtensions.empty() &&
        !isAllFiles(filterExtensions)) {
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
    if (!pickFolder) {
        GtkFileFilter* all_filter = gtk_file_filter_new();
        gtk_file_filter_set_name(all_filter, "All Files");
        gtk_file_filter_add_pattern(all_filter, "*");
        gtk_file_chooser_add_filter(GTK_FILE_CHOOSER(dialog), all_filter);
    }

    gint res = gtk_dialog_run(GTK_DIALOG(dialog));

    if (res == GTK_RESPONSE_ACCEPT && pick == Pick::files) {
        std::vector<std::string> paths;
        GSList* names = gtk_file_chooser_get_filenames(GTK_FILE_CHOOSER(dialog));
        for (GSList* one = names; one; one = one->next)
            paths.emplace_back(static_cast<const char*>(one->data));
        g_slist_free_full(names, g_free);
        result = createPathsResponse(paths);
    } else if (res == GTK_RESPONSE_ACCEPT) {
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

// GTK's own question, about a name that isn't the one typed
static bool askReplace(GtkWidget* dialog, const std::string& path) {
    char* name = g_path_get_basename(path.c_str());
    GtkWidget* question = gtk_message_dialog_new(
        GTK_WINDOW(dialog),
        static_cast<GtkDialogFlags>(GTK_DIALOG_MODAL | GTK_DIALOG_DESTROY_WITH_PARENT),
        GTK_MESSAGE_QUESTION, GTK_BUTTONS_NONE,
        g_dgettext("gtk30", "A file named “%s” already exists.  Do you want to replace it?"),
        name);
    gtk_dialog_add_button(GTK_DIALOG(question), g_dgettext("gtk30", "_Cancel"),
                          GTK_RESPONSE_CANCEL);
    gtk_dialog_add_button(GTK_DIALOG(question), g_dgettext("gtk30", "_Replace"),
                          GTK_RESPONSE_ACCEPT);
    gtk_dialog_set_default_response(GTK_DIALOG(question), GTK_RESPONSE_CANCEL);
    const bool replace = gtk_dialog_run(GTK_DIALOG(question)) == GTK_RESPONSE_ACCEPT;
    gtk_widget_destroy(question);
    g_free(name);
    return replace;
}

// GTK asks about the name as typed: no question when another file will be written
static GtkFileChooserConfirmation confirmOverwrite(GtkFileChooser* chooser, gpointer ending) {
    char* filename = gtk_file_chooser_get_filename(chooser);
    const bool asTyped =
        filename &&
        SaveName::completePath(filename, *static_cast<const std::string*>(ending)) == filename;
    g_free(filename);
    return asTyped ? GTK_FILE_CHOOSER_CONFIRMATION_CONFIRM
                   : GTK_FILE_CHOOSER_CONFIRMATION_ACCEPT_FILENAME;
}

struct ShownName {
    std::string name;
    std::string ending;
};

// GTK selects the name up to its last dot, so typing would leave a part of the ending
static void selectStem(GtkWidget* widget, gpointer data) {
    const auto& shown = *static_cast<const ShownName*>(data);
    if (GTK_IS_ENTRY(widget)) {
        if (shown.name == gtk_entry_get_text(GTK_ENTRY(widget)))
            gtk_editable_select_region(
                GTK_EDITABLE(widget), 0,
                static_cast<gint>(g_utf8_strlen(
                    shown.name.c_str(),
                    static_cast<gssize>(SaveName::stemLength(shown.name, shown.ending)))));
    } else if (GTK_IS_CONTAINER(widget)) {
        gtk_container_forall(GTK_CONTAINER(widget), selectStem, data);
    }
}

std::string showSaveDialog(const std::string& suggestedName, const std::string& filterName,
                           const std::string& filterExtensions, const std::string& defaultExt,
                           const std::string& folder) {
    std::string result;

    GtkWidget* dialog = gtk_file_chooser_dialog_new(
        "Save File",
        askingWindow(),
        GTK_FILE_CHOOSER_ACTION_SAVE,
        "_Cancel", GTK_RESPONSE_CANCEL,
        "_Save", GTK_RESPONSE_ACCEPT,
        NULL
    );
    startIn(dialog, folder);

    gtk_file_chooser_set_do_overwrite_confirmation(GTK_FILE_CHOOSER(dialog), TRUE);
    std::string ending = defaultExt;
    g_signal_connect(dialog, "confirm-overwrite", G_CALLBACK(confirmOverwrite), &ending);

    ShownName shown{SaveName::complete(suggestedName, ending), ending};
    if (!shown.name.empty()) {
        gtk_file_chooser_set_current_name(GTK_FILE_CHOOSER(dialog), shown.name.c_str());
        g_signal_connect_after(dialog, "map", G_CALLBACK(selectStem), &shown);
    }

    // Add file filter
    if (!filterName.empty() && !filterExtensions.empty()) {
        GtkFileFilter* filter = gtk_file_filter_new();
        gtk_file_filter_set_name(filter, filterName.c_str());

        // Every file is "*": GTK's "*.*" leaves out the names without a dot
        auto extensions =
            split(isAllFiles(filterExtensions) ? std::string("*") : filterExtensions, ';');
        for (const auto& ext : extensions) {
            gtk_file_filter_add_pattern(filter, ext.c_str());
        }
        gtk_file_chooser_add_filter(GTK_FILE_CHOOSER(dialog), filter);
    }

    std::string path;
    while (path.empty() && gtk_dialog_run(GTK_DIALOG(dialog)) == GTK_RESPONSE_ACCEPT) {
        char* typed = gtk_file_chooser_get_filename(GTK_FILE_CHOOSER(dialog));
        if (!typed) continue;
        path = SaveName::completePath(typed, ending);
        if (path != typed && g_file_test(path.c_str(), G_FILE_TEST_EXISTS) &&
            !askReplace(dialog, path))
            path.clear();
        g_free(typed);
    }

    if (!path.empty()) {
        result = createPathResponse(true, path);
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
std::string showOpenDialog(const std::string&, const std::string&, const std::string&, Pick) {
    return createPathResponse(false, "", FSB_ERROR_UNSUPPORTED_PLATFORM);
}

std::string showSaveDialog(const std::string&, const std::string&, const std::string&, const std::string&,
                           const std::string&) {
    return createPathResponse(false, "", FSB_ERROR_UNSUPPORTED_PLATFORM);
}
#endif

// A path from the UTF-8 string the webview passes. On Windows a narrow string would be read in
// the ANSI code page, so non-ASCII names (a Greek folder) would fail; u8path converts to UTF-16.
// On macOS and Linux the native encoding is UTF-8 and the bytes are kept.
static std::filesystem::path pathFromUtf8(const std::string& path) {
    return std::filesystem::u8path(path);
}

// Why a write failed, as far as the system's `error` says
static const char* writeError(const std::filesystem::path& path, int error) {
    if (error == ENOSPC) return FSB_ERROR_DISK_FULL;
    if (error != EACCES && error != EPERM && error != EROFS) return FSB_ERROR_FILE_WRITE_FAILED;
    std::error_code ec;
    switch (std::filesystem::status(path, ec).type()) {
    case std::filesystem::file_type::not_found:
        return FSB_ERROR_FOLDER_READ_ONLY;
    case std::filesystem::file_type::regular:
#ifdef _WIN32
        // Windows also denies emptying a hidden file, which isn't read-only
        if (!(GetFileAttributesW(path.c_str()) & FILE_ATTRIBUTE_READONLY) &&
            (GetFileAttributesW(path.c_str()) & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM)))
            return FSB_ERROR_FILE_WRITE_FAILED;
#endif
        return FSB_ERROR_FILE_READ_ONLY;
    default:
        return FSB_ERROR_FILE_WRITE_FAILED;
    }
}

// Write bytes as they are: binary mode, so Windows doesn't turn "\n" into "\r\n"
static std::string writeBytes(const std::string& path, const std::string& bytes) {
    try {
        const auto target = pathFromUtf8(path);
        std::error_code ec;
        const bool made = !std::filesystem::exists(target, ec) && !ec;
        errno = 0;
        std::ofstream file(target, std::ios::out | std::ios::binary | std::ios::trunc);
        if (!file.is_open()) {
            return createJsonResponse(false, "", writeError(target, errno));
        }

        errno = 0;
        file.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
        file.close();
        if (file.fail()) {
            const char* why = errno == ENOSPC ? FSB_ERROR_DISK_FULL : FSB_ERROR_FILE_WRITE_FAILED;
            if (made) std::filesystem::remove(target, ec);
            return createJsonResponse(false, "", why);
        }

        return createJsonResponse(true);
    } catch (const std::exception&) {
        return createJsonResponse(false, "", FSB_ERROR_FILE_WRITE_FAILED);
    }
}

std::string readFile(const std::string& path) {
    try {
        std::ifstream file(pathFromUtf8(path), std::ios::in | std::ios::binary);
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

std::string writeFile(const std::string& path, const std::string& data) {
    return writeBytes(path, data);
}

bool decodeBase64(const std::string& base64, std::string& out) {
    // Value of each character, -1 for characters outside the alphabet
    static const auto table = [] {
        std::array<int, 256> t{};
        t.fill(-1);
        const char* alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        for (int i = 0; i < 64; ++i) {
            t[static_cast<unsigned char>(alphabet[i])] = i;
        }
        return t;
    }();

    out.clear();
    const size_t length = base64.size();
    if (length % 4 != 0) {
        return false;
    }
    out.reserve(length / 4 * 3);

    for (size_t i = 0; i < length; i += 4) {
        const bool last = i + 4 == length;
        int values[4];
        int padding = 0;
        for (size_t j = 0; j < 4; ++j) {
            const char c = base64[i + j];
            if (c == '=') {
                // Padding only at the end of the last quad: "xx==" or "xxx="
                if (!last || j < 2) {
                    return false;
                }
                values[j] = 0;
                ++padding;
            } else {
                if (padding > 0) {
                    return false;
                }
                values[j] = table[static_cast<unsigned char>(c)];
                if (values[j] < 0) {
                    return false;
                }
            }
        }

        const unsigned int triple = (values[0] << 18) | (values[1] << 12) | (values[2] << 6) | values[3];
        out.push_back(static_cast<char>((triple >> 16) & 0xFF));
        if (padding < 2) {
            out.push_back(static_cast<char>((triple >> 8) & 0xFF));
        }
        if (padding < 1) {
            out.push_back(static_cast<char>(triple & 0xFF));
        }
    }

    return true;
}

std::string writeBinaryFile(const std::string& path, const std::string& base64) {
    std::string bytes;
    if (!decodeBase64(base64, bytes)) {
        return createJsonResponse(false, "", FSB_ERROR_INVALID_ARGUMENTS);
    }
    return writeBytes(path, bytes);
}

void registerBindings(webview::webview& w) {
    // Every binding goes through BindingGuard: an unexpected throw rejects the promise
    // { error } instead of killing the app (HOST.md#bindings). Expected failures stay
    // { success: false, error: code } results.

    // Show open file dialog
    // Args: [filterName, filterExtensions, folder, many]
    // Example: ["BinEye Files", "*.words.bineye;*.bineye"]
    // The open dialog's arguments
    auto openArgs = [](const std::string& args, std::string& filterName,
                       std::string& filterExtensions, std::string& folder, Pick& pick) {
        filterName = "All Files";
        filterExtensions = "*.*";
        if (args.empty() || args == "[]") return;
        json_object* jarr = json_tokener_parse(args.c_str());
        if (jarr && json_object_get_type(jarr) == json_type_array) {
            size_t len = json_object_array_length(jarr);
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
            // The folder to start in
            if (len > 2) {
                json_object* jfolder = json_object_array_get_idx(jarr, 2);
                if (json_object_get_type(jfolder) == json_type_string) {
                    folder = json_object_get_string(jfolder);
                }
            }
            if (len > 3 && json_object_get_boolean(json_object_array_get_idx(jarr, 3)))
                pick = Pick::files;
        }
        if (jarr) json_object_put(jarr);
    };
#ifdef _WIN32
    // Answered at the press of Open, from the dialog's own thread
    BindingGuard::bindGuardedAsync(
        w, "showOpenDialog", [openArgs](const std::string& args, BindingGuard::Done done) {
            std::string filterName, filterExtensions, folder;
            Pick pick = Pick::file;
            openArgs(args, filterName, filterExtensions, folder, pick);
            showOpenDialogAsync(filterName, filterExtensions, folder,
                                [done](const std::string& result) {
#ifdef BINEYE_HAS_ENGINE
                // A file the user picked may go to BitsMixer's engine (HOST.md, "Files")
                BitsMixerBindings::approvePickedFile(result);
#endif
                done(result);
            }, pick);
        });
#else
    BindingGuard::bindGuarded(w, "showOpenDialog",
                              [openArgs](const std::string& args) -> std::string {
                                  std::string filterName, filterExtensions, folder;
                                  Pick pick = Pick::file;
                                  openArgs(args, filterName, filterExtensions, folder, pick);
                                  std::string result =
                                      showOpenDialog(filterName, filterExtensions, folder, pick);
#ifdef BINEYE_HAS_ENGINE
                                  // A file the user picked may go to BitsMixer's engine (HOST.md,
                                  // "Files")
                                  BitsMixerBindings::approvePickedFile(result);
#endif
                                  return result;
                              });
#endif

    // The folder dialog: a folder agents may use (Settings, Agents). Args: [folder to start in]
    auto folderArgs = [](const std::string& args) {
        std::string folder;
        json_object* jarr = args.empty() ? nullptr : json_tokener_parse(args.c_str());
        if (jarr && json_object_get_type(jarr) == json_type_array &&
            json_object_array_length(jarr) > 0) {
            json_object* jfolder = json_object_array_get_idx(jarr, 0);
            if (json_object_get_type(jfolder) == json_type_string)
                folder = json_object_get_string(jfolder);
        }
        if (jarr) json_object_put(jarr);
        return folder;
    };
#ifdef _WIN32
    BindingGuard::bindGuardedAsync(
        w, "showFolderDialog", [folderArgs](const std::string& args, BindingGuard::Done done) {
            showOpenDialogAsync("", "", folderArgs(args), std::move(done), Pick::folder);
        });
#else
    BindingGuard::bindGuarded(w, "showFolderDialog",
                              [folderArgs](const std::string& args) -> std::string {
                                  return showOpenDialog("", "", folderArgs(args), Pick::folder);
                              });
#endif

    // Show save file dialog
    // Args: [suggestedName, filterName, filterExtensions, defaultExt]
    // Example: ["untitled.words.bineye", "BinEye Files", "*.words.bineye;*.bineye", "words.bineye"]
    BindingGuard::bindGuarded(w, "showSaveDialog", [](const std::string& args) -> std::string {
        std::string suggestedName;
        std::string filterName = "All Files";
        std::string filterExtensions = "*.*";
        std::string defaultExt;
        std::string folder;

        // Parse JSON args if provided
        if (!args.empty() && args != "[]") {
            json_object* jarr = json_tokener_parse(args.c_str());
            if (jarr && json_object_get_type(jarr) == json_type_array) {
                size_t len = json_object_array_length(jarr);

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

                // The folder to start in
                if (len > 4) {
                    json_object* jfolder = json_object_array_get_idx(jarr, 4);
                    if (json_object_get_type(jfolder) == json_type_string) {
                        folder = json_object_get_string(jfolder);
                    }
                }

                json_object_put(jarr);
            }
        }

        std::string result =
            showSaveDialog(suggestedName, filterName, filterExtensions, defaultExt, folder);
#ifdef BINEYE_HAS_ENGINE
        // A path the user chose to save to may hold a BitsMixer document
        BitsMixerBindings::approveSaveTarget(result);
#endif
        return result;
    });

#ifdef BINEYE_HAS_ENGINE
    BindingGuard::bindGuarded(w, "bmChooseSaveDestination", [](const std::string& args) {
        std::array<std::string, 4> fields;
        json_object* values = json_tokener_parse(args.c_str());
        bool valid = values && json_object_get_type(values) == json_type_array &&
                     json_object_array_length(values) == fields.size();
        for (size_t i = 0; valid && i < fields.size(); ++i) {
            auto* value = json_object_array_get_idx(values, i);
            valid = value && json_object_get_type(value) == json_type_string;
            if (valid) fields[i] = json_object_get_string(value);
        }
        if (values) json_object_put(values);
        if (!valid) return createJsonResponse(false, "", FSB_ERROR_INVALID_ARGUMENTS);
        const auto result = showSaveDialog(fields[3], "All Files", "*.*", "", "");
        try {
            if (!BitsMixerBindings::rememberSaveDestination(fields[0], fields[1], fields[2], result))
                return createJsonResponse(false, "", "The file could not be bound to this node.");
        } catch (const bineye::bitsmixer::links::SaveDestinationsReadError&) {
            return createJsonResponse(false, "", "save-destinations-unreadable");
        }
        return result;
    });
#endif

    // Read file
    BindingGuard::bindGuarded(w, "readFile", [](const std::string& args) -> std::string {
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
    BindingGuard::bindGuarded(w, "writeFile", [](const std::string& args) -> std::string {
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

    // Write a binary file
    // Args: [path, base64]
    BindingGuard::bindGuarded(w, "writeBinaryFile", [](const std::string& args) -> std::string {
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
        json_object* jbase64 = json_object_array_get_idx(jarr, 1);

        if (json_object_get_type(jpath) != json_type_string ||
            json_object_get_type(jbase64) != json_type_string) {
            json_object_put(jarr);
            return createJsonResponse(false, "", FSB_ERROR_INVALID_ARGUMENTS);
        }

        std::string path = json_object_get_string(jpath);
        std::string base64 = json_object_get_string(jbase64);
        json_object_put(jarr);

        return writeBinaryFile(path, base64);
    });
}

} // namespace FileSystemBindings
